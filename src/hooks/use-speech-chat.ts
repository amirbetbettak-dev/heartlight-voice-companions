import { useCallback, useEffect, useRef, useState } from "react";
import type { SpeechRecognitionPlugin } from "@capacitor-community/speech-recognition";

import { pickPersianVoice, takeSpeakable } from "@/lib/speech-text";
import { audioExtension, pickRecordingMime } from "@/lib/stt-text";
import { voiceLog } from "@/lib/voice-log";

/**
 * Free voice conversation (no paid live session):
 * - hearing (preferred): the app records the microphone itself (MediaRecorder), detects the end of the
 *   user's turn from loudness, and the server turns the recording into text (/api/stt). This never depends
 *   on the phone's Google speech service, which may be missing, blocked or lack offline Persian.
 * - hearing (fallback, when recording or server transcription is unavailable): the browser's
 *   SpeechRecognition, or Android's own recognizer inside the app (Capacitor plugin, live partial results);
 * - thinking: the normal text chat (/api/chat);
 * - speaking: natural Persian neural voices from /api/tts, sentence by sentence, prefetched while the
 *   previous sentence plays. Falls back to the device's Persian voice, then to captions only.
 * Every wait has a time limit, so the conversation always returns to listening (or to "tap to talk").
 */
export type SpeechStatus = "idle" | "listening" | "thinking" | "speaking" | "paused";
/** auto: listens again by itself after each reply. ptt: the user taps to talk each turn. */
export type ListenMode = "auto" | "ptt";

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult:
    ((event: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionCtor = new () => Recognition;
type ListenerHandle = { remove: () => Promise<void> };

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
};

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Inside the Android app: the native speech recognizer plugin is available. */
function nativeRecognitionAvailable() {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return Boolean(cap?.isNativePlatform?.() && cap.isPluginAvailable?.("SpeechRecognition"));
}

/** The app can record the microphone itself and send it to the server for transcription. */
function recorderSupported() {
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

/** Whether this device can run the free voice mode (call after hydration). */
export function browserSpeechSupported() {
  return recorderSupported() || nativeRecognitionAvailable() || recognitionCtor() !== null;
}

export type StartResult = "ok" | "denied" | "unsupported";

const MIC_DENIED_APP =
  "همدم اجازه‌ی میکروفون نداره. از تنظیمات گوشی ← برنامه‌ها ← همدم ← مجوزها، میکروفون رو روشن کن و دوباره بزن.";
const MIC_DENIED_WEB =
  "اجازه‌ی میکروفون داده نشد. روی علامت قفل کنار آدرس بزن، میکروفون رو «اجازه» کن و دوباره امتحان کن.";

/**
 * Ask for every permission voice needs before the conversation starts: Android's RECORD_AUDIO
 * (inside the app), then the browser/WebView microphone. Returns an open stream when possible.
 */
async function requestMicrophone(
  native: boolean,
): Promise<{ stream: MediaStream | null; error?: string; nativeGranted: boolean }> {
  let nativeGranted = false;
  if (native) {
    try {
      const { SpeechRecognition } = await import("@capacitor-community/speech-recognition");
      let permission = await SpeechRecognition.checkPermissions();
      if (permission.speechRecognition !== "granted")
        permission = await SpeechRecognition.requestPermissions();
      voiceLog("mic:permission", `android ${permission.speechRecognition}`);
      if (permission.speechRecognition !== "granted")
        return { stream: null, error: MIC_DENIED_APP, nativeGranted };
      nativeGranted = true;
    } catch (error) {
      voiceLog("mic:permission", `android check failed: ${String(error)}`);
    }
  }
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia)
    return { stream: null, nativeGranted };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48_000,
      },
    });
    voiceLog("mic:permission", "granted");
    return { stream, nativeGranted };
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? "";
    voiceLog("mic:permission", `denied: ${name} ${String(error)}`);
    // Inside the app the native permission is enough for the phone's recognizer.
    if (nativeGranted) return { stream: null, nativeGranted };
    if (name === "NotAllowedError" || name === "SecurityError")
      return { stream: null, error: native ? MIC_DENIED_APP : MIC_DENIED_WEB, nativeGranted };
    if (name === "NotFoundError")
      return {
        stream: null,
        error: "میکروفونی پیدا نشد. یه میکروفون وصل کن و دوباره بزن.",
        nativeGranted,
      };
    if (name === "NotReadableError")
      return {
        stream: null,
        error: "میکروفون دست یه برنامه‌ی دیگه‌ست؛ اون رو ببند و دوباره بزن.",
        nativeGranted,
      };
    return { stream: null, nativeGranted };
  }
}

const isAndroidBrowser = () =>
  typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

export const VOICE_TIMINGS = {
  /** Silence after a final phrase before the turn is sent (short breaths never cut the user off). */
  endOfSpeechMs: 1300,
  /** Silence after an unfinished phrase before the turn is sent. */
  endOfSpeechInterimMs: 1700,
  /** Android: silence after the last live words before the turn is sent. */
  nativeSilenceMs: 1500,
  /** Android: wait for the final words after the recognizer reports it stopped. */
  nativeFinalGraceMs: 2500,
  /** Older APK plugins never resolve stop(); allow the UI thread to release the mic, then continue. */
  nativeStopGraceMs: 400,
  /** Android: how often to check whether the recognizer is still running (its errors are silent). */
  nativePollMs: 1500,
  /** No sign of life from the recognizer for this long: restart it quietly. */
  listenWatchdogMs: 15_000,
  /** No reply progress for this long: give up and listen again. */
  thinkingWatchdogMs: 45_000,
  /** No playback progress for this long: give up and listen again. */
  speakingWatchdogMs: 30_000,
  /** A sentence's voice that takes longer than this is skipped to the device voice/captions. */
  audioFetchMs: 8_000,
  /** Extra time after a sentence's length before playback is considered finished anyway. */
  speakSlackMs: 2_500,
  /** Empty listening rounds in a row before pausing (stops any beep/restart loop). */
  maxEmptySessions: 3,
  /** Microphone loudness that counts as the user talking over the companion. */
  bargeInLevel: 0.12,
  bargeInFrames: 5,
  bargeInGraceMs: 450,
  /** Recording: how often loudness is checked. */
  recorderTickMs: 60,
  /** Recording: this much loud audio counts as the user starting to talk. */
  recorderSpeechMs: 180,
  /** Recording: allow a real breath between clauses; only a settled pause ends the user's full turn. */
  recorderSilenceMs: 1600,
  /** Recording: one turn never runs longer than this. */
  recorderMaxMs: 45_000,
  /** Recording: no talking for this long starts a fresh, empty recording (no sound, no OS restart). */
  recorderIdleMs: 20_000,
  /** Recording: fresh empty recordings in a row before pausing to save battery. */
  recorderMaxIdleRounds: 4,
  /** Recording: wait at most this long for the recorder to hand over its audio. */
  recorderStopGraceMs: 1500,
};

type Options = {
  personaId: string;
  gender: "female" | "male";
  tuning: { pitch: number; rate: number };
  mode: ListenMode;
  getToken: () => Promise<string>;
  /** The user finished a sentence: send it to the chat. */
  onUtterance: (text: string) => void;
  onError: (message: string) => void;
  /** Shown once when no voice can be played (replies then appear as captions only). */
  onNoVoice: () => void;
  /** Explicit interruption cancels the old chat so it cannot collide with the next utterance. */
  onInterrupt?: () => void;
};

type QueueItem = { text: string; audio: Promise<AudioBuffer | null> };

function rms(node: AnalyserNode, buf: Uint8Array<ArrayBuffer>) {
  node.getByteTimeDomainData(buf);
  let sum = 0;
  for (const value of buf) {
    const c = (value - 128) / 128;
    sum += c * c;
  }
  return Math.sqrt(sum / buf.length);
}

export function useSpeechChat(options: Options) {
  const [status, setStatusState] = useState<SpeechStatus>("idle");
  const [heard, setHeardState] = useState("");
  const heardRef = useRef("");
  const [playingAudio, setPlayingAudio] = useState(false);
  const statusRef = useRef<SpeechStatus>("idle");
  const latest = useRef(options);
  latest.current = options;

  const active = useRef(false);
  const session = useRef(0);
  const emptySessions = useRef(0);
  const lastActivity = useRef(0);
  const thinkingSince = useRef(0);
  const recognition = useRef<Recognition | null>(null);
  const nativeListening = useRef(false);
  const nativePlugin = useRef<SpeechRecognitionPlugin | null>(null);
  const nativeHandles = useRef<ListenerHandle[]>([]);
  const nativeStopping = useRef<Promise<void>>(Promise.resolve());
  const nativePermissionOk = useRef(false);
  const endTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pollTimer = useRef<ReturnType<typeof setInterval>>(undefined);
  const watchdog = useRef<ReturnType<typeof setInterval>>(undefined);
  const micStream = useRef<MediaStream | null>(null);
  const micAnalyser = useRef<AnalyserNode | null>(null);
  const micBuffer = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const vadInterval = useRef<ReturnType<typeof setInterval>>(undefined);
  const vadWaiting = useRef(false);
  const bargeInterval = useRef<ReturnType<typeof setInterval>>(undefined);
  const bargeStream = useRef<MediaStream | null>(null);

  const audioContext = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const levelBuffer = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const queue = useRef<QueueItem[]>([]);
  const busy = useRef(false);
  const currentSource = useRef<AudioBufferSourceNode | null>(null);
  const silentTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const generation = useRef(0);
  const reply = useRef<{ id: string; offset: number; done: boolean } | null>(null);
  const noVoiceNoticed = useRef(false);
  const ignoredReply = useRef<string | null>(null);
  const awaitingReply = useRef(false);
  /** recorder: our own recording + server transcription. recognizer: the device's speech service. */
  const engine = useRef<"recorder" | "recognizer">("recognizer");
  const recorder = useRef<MediaRecorder | null>(null);
  const noiseFloor = useRef(0.01);
  const userTalkingRef = useRef(false);
  const [userTalking, setUserTalkingState] = useState(false);
  const setUserTalking = useCallback((next: boolean) => {
    if (userTalkingRef.current === next) return;
    userTalkingRef.current = next;
    setUserTalkingState(next);
  }, []);

  const setStatus = useCallback((next: SpeechStatus) => {
    if (statusRef.current !== next) voiceLog(`status:${next}`);
    statusRef.current = next;
    setStatusState(next);
  }, []);
  const setHeard = useCallback((text: string) => {
    heardRef.current = text;
    setHeardState(text);
  }, []);
  const touch = () => {
    lastActivity.current = Date.now();
  };

  // ---------- Hearing ----------
  const stopVad = useCallback(() => {
    clearInterval(vadInterval.current);
    vadInterval.current = undefined;
    vadWaiting.current = false;
  }, []);

  /** End the current listening round (any recognizer), without changing the status. */
  const endHearing = useCallback(() => {
    clearTimeout(endTimer.current);
    clearTimeout(retryTimer.current);
    clearInterval(pollTimer.current);
    stopVad();
    session.current += 1;
    setUserTalking(false);
    const media = recorder.current;
    recorder.current = null;
    if (media) {
      media.ondataavailable = null;
      media.onstop = null;
      try {
        if (media.state !== "inactive") media.stop();
      } catch {
        // Already stopped.
      }
    }
    const rec = recognition.current;
    recognition.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onstart = null;
      rec.onspeechstart = null;
      try {
        rec.abort();
      } catch {
        // Already stopped.
      }
    }
    const handles = nativeHandles.current;
    nativeHandles.current = [];
    for (const handle of handles) void handle.remove().catch(() => {});
    if (nativeListening.current) {
      nativeListening.current = false;
      nativeStopping.current = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, VOICE_TIMINGS.nativeStopGraceMs);
        void (nativePlugin.current?.stop() ?? Promise.resolve())
          .catch(() => {})
          .finally(() => {
            clearTimeout(timer);
            resolve();
          });
      });
    }
  }, [setUserTalking, stopVad]);

  const closeMicStream = useCallback(() => {
    stopVad();
    micAnalyser.current = null;
    micBuffer.current = null;
    const stream = micStream.current;
    micStream.current = null;
    if (stream) for (const track of stream.getTracks()) track.stop();
  }, [stopVad]);

  // ---------- Talking over the companion ----------
  const stopBargeIn = useCallback(() => {
    clearInterval(bargeInterval.current);
    bargeInterval.current = undefined;
    const stream = bargeStream.current;
    bargeStream.current = null;
    if (stream) for (const track of stream.getTracks()) track.stop();
  }, []);

  // ---------- Speaking ----------
  const stopSpeaking = useCallback(() => {
    generation.current += 1;
    queue.current = [];
    busy.current = false;
    clearTimeout(silentTimer.current);
    stopBargeIn();
    const source = currentSource.current;
    currentSource.current = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Not started.
      }
    }
    setPlayingAudio(false);
    if (typeof window !== "undefined" && "speechSynthesis" in window)
      window.speechSynthesis.cancel();
  }, [stopBargeIn]);

  const stop = useCallback(() => {
    if (active.current) voiceLog("stop");
    active.current = false;
    awaitingReply.current = false;
    reply.current = null;
    clearInterval(watchdog.current);
    endHearing();
    closeMicStream();
    stopSpeaking();
    setHeard("");
    setStatus("idle");
  }, [closeMicStream, endHearing, setHeard, setStatus, stopSpeaking]);

  const pause = useCallback(
    (reason: string) => {
      if (!active.current) return;
      endHearing();
      voiceLog("listen:paused", reason);
      setStatus("paused");
    },
    [endHearing, setStatus],
  );

  /** Hand the user's words to the chat. */
  const deliver = useCallback(
    (text: string) => {
      awaitingReply.current = true;
      emptySessions.current = 0;
      thinkingSince.current = Date.now();
      setStatus("thinking");
      voiceLog("send", text);
      latest.current.onUtterance(text);
    },
    [setStatus],
  );

  const finishHeard = useCallback(
    (text: string) => {
      if (!active.current || statusRef.current !== "listening" || !text.trim()) return;
      endHearing();
      deliver(text);
    },
    [deliver, endHearing],
  );

  const listenRef = useRef<(manual?: boolean) => void>(() => {});

  /** Wait on the open browser microphone until the user actually speaks, then listen again (no restart loop). */
  const waitForVoiceActivity = useCallback(() => {
    stopVad();
    const node = micAnalyser.current;
    const buf = micBuffer.current;
    if (!node || !buf) return false;
    const mySession = session.current;
    const startedAt = Date.now();
    vadWaiting.current = true;
    let hotFrames = 0;
    vadInterval.current = setInterval(() => {
      if (!active.current || session.current !== mySession) return stopVad();
      if (Date.now() - startedAt > 30_000) {
        stopVad();
        pauseRef.current("long silence");
        return;
      }
      hotFrames = rms(node, buf) > 0.02 ? hotFrames + 1 : 0;
      if (hotFrames >= 2) {
        stopVad();
        voiceLog("vad:voice");
        listenRef.current(true);
      }
    }, 80);
    return true;
  }, [stopVad]);
  const pauseRef = useRef(pause);
  pauseRef.current = pause;

  /** A listening round ended without words. Quietly try again, but never loop forever. */
  const sessionEmpty = useCallback(
    (reason: string) => {
      if (!active.current) return;
      endHearing();
      if (latest.current.mode === "ptt") {
        pause(`no words (${reason})`);
        return;
      }
      if (!nativeRecognitionAvailable() && waitForVoiceActivity()) {
        voiceLog("listen:waiting-for-voice", reason);
        return;
      }
      emptySessions.current += 1;
      voiceLog("listen:empty", `${reason} #${emptySessions.current}`);
      if (emptySessions.current >= VOICE_TIMINGS.maxEmptySessions) {
        pause("too many silent rounds");
        return;
      }
      const mySession = session.current;
      retryTimer.current = setTimeout(() => {
        if (active.current && session.current === mySession) listenRef.current(true);
      }, 250 * emptySessions.current);
    },
    [endHearing, pause, waitForVoiceActivity],
  );

  const recognitionFailed = useCallback(
    (message: string, fatal: boolean) => {
      voiceLog("error:recognition", message);
      if (fatal) {
        latest.current.onError(message);
        stop();
      } else {
        latest.current.onError(message);
        pause("recognition error");
      }
    },
    [pause, stop],
  );

  const listenNative = useCallback(
    async (mySession: number) => {
      const current = () => active.current && session.current === mySession;
      try {
        const { SpeechRecognition } = await import("@capacitor-community/speech-recognition");
        nativePlugin.current = SpeechRecognition;
        if (!nativePermissionOk.current) {
          let permission = await SpeechRecognition.checkPermissions();
          if (permission.speechRecognition !== "granted")
            permission = await SpeechRecognition.requestPermissions();
          voiceLog("mic:permission", permission.speechRecognition);
          if (permission.speechRecognition !== "granted") {
            recognitionFailed(
              "اجازه‌ی میکروفون داده نشده. از تنظیمات گوشی به همدم اجازه‌ی میکروفون بده.",
              true,
            );
            return;
          }
          nativePermissionOk.current = true;
        }
        await nativeStopping.current;
        if (!current()) return;
        let text = "";
        let done = false;
        const finish = (why: string) => {
          if (done || !current()) return;
          done = true;
          if (text.trim()) finishHeard(text.trim());
          else sessionEmpty(why);
        };
        const partial = await SpeechRecognition.addListener("partialResults", (data) => {
          if (!current()) return;
          const words = data.matches?.[0]?.trim();
          if (!words) return;
          touch();
          if (words !== text) voiceLog("heard", words);
          text = words;
          setHeard(words);
          clearTimeout(endTimer.current);
          endTimer.current = setTimeout(() => finish("silence"), VOICE_TIMINGS.nativeSilenceMs);
        });
        const state = await SpeechRecognition.addListener("listeningState", (data) => {
          if (!current()) return;
          touch();
          voiceLog(`recognizer:${data.status}`);
          if (data.status === "stopped") {
            clearTimeout(endTimer.current);
            endTimer.current = setTimeout(
              () => finish("recognizer stopped"),
              text.trim() ? VOICE_TIMINGS.nativeSilenceMs : VOICE_TIMINGS.nativeFinalGraceMs,
            );
          }
        });
        nativeHandles.current.push(partial, state);
        if (!current()) {
          void partial.remove();
          void state.remove();
          return;
        }
        nativeListening.current = true;
        touch();
        const result = await SpeechRecognition.start({
          language: "fa-IR",
          maxResults: 1,
          partialResults: true,
          popup: false,
        });
        if (!current()) return;
        // Some recognizers return only final words from start(), even with partialResults enabled.
        const finalWords = result.matches?.[0]?.trim();
        if (finalWords) {
          text = finalWords;
          setHeard(finalWords);
          finish("final result");
          return;
        }
        voiceLog("recognizer:start", "native live");
        // With live results the recognizer's own errors never reach the app: check that it still runs.
        let checking = false;
        pollTimer.current = setInterval(() => {
          if (!current()) return clearInterval(pollTimer.current);
          if (checking) return;
          checking = true;
          void SpeechRecognition.isListening()
            .then(({ listening }) => {
              if (!listening && current() && !done) {
                clearInterval(pollTimer.current);
                clearTimeout(endTimer.current);
                endTimer.current = setTimeout(
                  () => finish("recognizer ended"),
                  VOICE_TIMINGS.nativeFinalGraceMs,
                );
              }
            })
            .catch(() => {})
            .finally(() => {
              checking = false;
            });
        }, VOICE_TIMINGS.nativePollMs);
      } catch (error) {
        nativeListening.current = false;
        if (!current()) return;
        const message = error instanceof Error ? error.message : String(error);
        voiceLog("error:native", message);
        if (/permission/i.test(message)) {
          recognitionFailed(
            "اجازه‌ی میکروفون داده نشده. از تنظیمات گوشی به همدم اجازه‌ی میکروفون بده.",
            true,
          );
        } else if (/not available|unavailable/i.test(message)) {
          recognitionFailed(
            "تشخیص گفتار روی این گوشی فعال نیست. برنامه‌ی Google را نصب یا به‌روز کن.",
            true,
          );
        } else if (/network/i.test(message)) {
          recognitionFailed(
            "تشخیص گفتار به اینترنت نیاز دارد؛ اتصالت را بررسی کن و دوباره بزن.",
            false,
          );
        } else {
          sessionEmpty(`native error: ${message}`);
        }
      }
    },
    [finishHeard, recognitionFailed, sessionEmpty, setHeard],
  );

  const listenWeb = useCallback(
    (mySession: number) => {
      const Ctor = recognitionCtor();
      if (!Ctor) return;
      const rec = new Ctor();
      rec.lang = "fa-IR";
      // Continuous keeps one microphone session open on desktop instead of restarting every few seconds.
      // Android Chrome repeats words in continuous mode, so it uses single-utterance sessions.
      rec.continuous = !isAndroidBrowser();
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      let finals = "";
      let interim = "";
      const words = () => `${finals} ${interim}`.replace(/\s+/g, " ").trim();
      const finish = () => {
        if (recognition.current !== rec || session.current !== mySession) return;
        const text = words();
        if (text) finishHeard(text);
      };
      rec.onstart = () => {
        touch();
        voiceLog("recognizer:start", "web");
      };
      rec.onspeechstart = () => touch();
      rec.onresult = (event) => {
        touch();
        finals = "";
        interim = "";
        for (let index = 0; index < event.results.length; index += 1) {
          const result = event.results[index];
          if (!result) continue;
          if (result.isFinal) finals += ` ${result[0].transcript}`;
          else interim += ` ${result[0].transcript}`;
        }
        const text = words();
        if (text !== heardRef.current) voiceLog("heard", text);
        setHeard(text);
        // Our own end-of-speech detection: send soon after the user pauses instead of waiting for the browser.
        clearTimeout(endTimer.current);
        endTimer.current = setTimeout(
          finish,
          interim.trim() ? VOICE_TIMINGS.endOfSpeechInterimMs : VOICE_TIMINGS.endOfSpeechMs,
        );
      };
      rec.onerror = (event) => {
        if (recognition.current !== rec) return;
        if (event.error === "no-speech" || event.error === "aborted") {
          voiceLog("recognizer:error", event.error);
          return; // onend follows.
        }
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          recognitionFailed(
            "اجازه‌ی میکروفون داده نشده. از تنظیمات مرورگر اجازه بده و دوباره امتحان کن.",
            true,
          );
        } else if (event.error === "language-not-supported") {
          recognitionFailed(
            "این مرورگر تشخیص گفتار فارسی ندارد. با Chrome امتحان کن، یا بنویس.",
            true,
          );
        } else if (event.error === "network") {
          recognitionFailed(
            "تشخیص گفتار به اینترنت نیاز دارد؛ اتصالت را بررسی کن و دوباره بزن.",
            false,
          );
        } else if (event.error === "audio-capture") {
          recognitionFailed("میکروفون پیدا نشد یا برنامه‌ی دیگری از آن استفاده می‌کند.", false);
        } else {
          voiceLog("recognizer:error", event.error);
        }
      };
      rec.onend = () => {
        if (recognition.current !== rec) return;
        voiceLog("recognizer:end");
        if (words()) finish();
        else sessionEmpty("silence");
      };
      recognition.current = rec;
      touch();
      try {
        rec.start();
      } catch (error) {
        voiceLog("error:recognizer-start", String(error));
        sessionEmpty("start failed");
      }
    },
    [finishHeard, recognitionFailed, sessionEmpty, setHeard],
  );

  // ---------- Hearing by recording (server transcription) ----------
  const listenRecorderRef = useRef<(mySession: number) => void>(() => {});
  const idleRounds = useRef(0);

  /** Server transcription is unavailable: continue this conversation with the device's recognizer. */
  const switchToRecognizer = useCallback((why: string) => {
    voiceLog("engine:recognizer", why);
    engine.current = "recognizer";
    if (nativeRecognitionAvailable()) {
      // The native recognizer needs the microphone to itself.
      const stream = micStream.current;
      micStream.current = null;
      micAnalyser.current = null;
      micBuffer.current = null;
      if (stream) for (const track of stream.getTracks()) track.stop();
    }
  }, []);

  const transcribe = useCallback(
    async (blob: Blob, mySession: number) => {
      const current = () =>
        active.current && session.current === mySession && statusRef.current === "thinking";
      voiceLog("stt:send", `${Math.round(blob.size / 1024)} KB`);
      let text = "";
      try {
        const form = new FormData();
        form.append("audio", blob, `speech.${audioExtension(blob.type)}`);
        const response = await fetch("/api/stt", {
          method: "POST",
          headers: { Authorization: `Bearer ${await latest.current.getToken()}` },
          body: form,
        });
        const data = (await response.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!current()) return;
        if (!response.ok) {
          voiceLog("error:stt", `HTTP ${response.status} ${data.error ?? ""}`);
          if (response.status === 503 && (nativeRecognitionAvailable() || recognitionCtor())) {
            switchToRecognizer("server transcription unavailable");
          } else {
            latest.current.onError(data.error ?? "صدات به متن تبدیل نشد؛ دوباره بگو.");
          }
          listenRef.current(true);
          return;
        }
        text = (data.text ?? "").trim();
      } catch (error) {
        if (!current()) return;
        voiceLog("error:stt", String(error));
        latest.current.onError("اینترنت قطع شد یا ضعیفه؛ دوباره بگو.");
        listenRef.current(true);
        return;
      }
      if (!text) {
        voiceLog("stt:empty");
        listenRef.current(true);
        return;
      }
      voiceLog("heard", text);
      setHeard(text);
      deliver(text);
    },
    [deliver, setHeard, switchToRecognizer],
  );

  /** Stop the current recording and send it for transcription. */
  const finishRecording = useCallback(
    (why: string) => {
      const media = recorder.current;
      if (!active.current || statusRef.current !== "listening" || !media) return;
      recorder.current = null; // keep it alive through endHearing so its audio can be collected
      const chunks = recordedChunks.current;
      endHearing();
      const mySession = session.current;
      idleRounds.current = 0;
      thinkingSince.current = Date.now();
      setStatus("thinking");
      voiceLog("listen:end", why);
      let sent = false;
      const send = () => {
        if (sent) return;
        sent = true;
        clearTimeout(grace);
        media.ondataavailable = null;
        media.onstop = null;
        void transcribe(new Blob(chunks, { type: media.mimeType || "audio/webm" }), mySession);
      };
      const grace = setTimeout(send, VOICE_TIMINGS.recorderStopGraceMs);
      media.onstop = send;
      try {
        if (media.state === "inactive") send();
        else media.stop();
      } catch {
        send();
      }
    },
    [endHearing, setStatus, transcribe],
  );
  const recordedChunks = useRef<Blob[]>([]);

  const listenRecorder = useCallback(
    (mySession: number) => {
      const stream = micStream.current;
      const node = micAnalyser.current;
      const buf = micBuffer.current;
      if (
        !stream ||
        !node ||
        !buf ||
        !stream.getAudioTracks().some((track) => track.readyState === "live")
      ) {
        switchToRecognizer("microphone stream unavailable");
        listenRef.current(true);
        return;
      }
      let media: MediaRecorder;
      try {
        const mimeType = pickRecordingMime(
          (mime) => MediaRecorder.isTypeSupported?.(mime) ?? false,
        );
        media = new MediaRecorder(
          stream,
          mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined,
        );
      } catch (error) {
        voiceLog("error:recorder", String(error));
        switchToRecognizer("recorder unavailable");
        listenRef.current(true);
        return;
      }
      const chunks: Blob[] = [];
      recordedChunks.current = chunks;
      media.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.current = media;
      try {
        media.start(250);
      } catch (error) {
        recorder.current = null;
        voiceLog("error:recorder", String(error));
        switchToRecognizer("recorder failed to start");
        listenRef.current(true);
        return;
      }
      voiceLog("recorder:start", media.mimeType || "default");
      const startedAt = Date.now();
      let loudMs = 0;
      let quietMs = 0;
      let spoke = false;
      vadInterval.current = setInterval(() => {
        if (!active.current || session.current !== mySession || recorder.current !== media) return;
        touch();
        const level = rms(node, buf);
        // Adaptive noise gate: ignore the room's steady hum and require sustained speech before starting a turn.
        const threshold = Math.max(0.024, noiseFloor.current * 3.5);
        if (level > threshold) {
          loudMs += VOICE_TIMINGS.recorderTickMs;
          quietMs = 0;
          if (!spoke && loudMs >= VOICE_TIMINGS.recorderSpeechMs) {
            spoke = true;
            voiceLog("vad:speech");
            setUserTalking(true);
            if (statusRef.current === "listening") emptySessions.current = 0;
          }
        } else {
          quietMs += VOICE_TIMINGS.recorderTickMs;
          if (!spoke) {
            loudMs = Math.max(0, loudMs - VOICE_TIMINGS.recorderTickMs);
            // Learn the room's background noise while the user is quiet.
            noiseFloor.current = Math.min(0.08, noiseFloor.current * 0.96 + level * 0.04);
          }
        }
        const elapsed = Date.now() - startedAt;
        if (spoke && quietMs >= VOICE_TIMINGS.recorderSilenceMs) finishRecording("silence");
        else if (spoke && elapsed >= VOICE_TIMINGS.recorderMaxMs) finishRecording("max length");
        else if (!spoke && elapsed >= VOICE_TIMINGS.recorderIdleMs) {
          idleRounds.current += 1;
          voiceLog("listen:idle", `#${idleRounds.current}`);
          if (
            latest.current.mode === "ptt" ||
            idleRounds.current >= VOICE_TIMINGS.recorderMaxIdleRounds
          ) {
            idleRounds.current = 0;
            pauseRef.current("long silence");
          } else listenRef.current(true);
        }
      }, VOICE_TIMINGS.recorderTickMs);
    },
    [finishRecording, setUserTalking, switchToRecognizer],
  );
  listenRecorderRef.current = listenRecorder;

  /** Start a listening round. Without `manual`, push-to-talk mode waits for a tap instead. */
  const listen = useCallback(
    (manual = false) => {
      if (!active.current) return;
      endHearing();
      stopBargeIn();
      setHeard("");
      if (!manual && latest.current.mode === "ptt") {
        pause("push to talk");
        return;
      }
      setStatus("listening");
      touch();
      const mySession = session.current;
      if (engine.current === "recorder") listenRecorderRef.current(mySession);
      else if (nativeRecognitionAvailable()) void listenNative(mySession);
      else listenWeb(mySession);
    },
    [endHearing, listenNative, listenWeb, pause, setHeard, setStatus, stopBargeIn],
  );
  listenRef.current = listen;

  const fetchAudio = useCallback((text: string): Promise<AudioBuffer | null> => {
    const ctx = audioContext.current;
    if (!ctx) return Promise.resolve(null);
    const controller = new AbortController();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        controller.abort();
        voiceLog("error:tts", "timed out");
        resolve(null);
      }, VOICE_TIMINGS.audioFetchMs);
      void (async () => {
        try {
          const response = await fetch("/api/tts", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              Authorization: `Bearer ${await latest.current.getToken()}`,
            },
            body: JSON.stringify({ text, personaId: latest.current.personaId }),
            signal: controller.signal,
          });
          if (!response.ok) {
            voiceLog("error:tts", `HTTP ${response.status}`);
            resolve(null);
            return;
          }
          resolve(await ctx.decodeAudioData(await response.arrayBuffer()));
        } catch (error) {
          voiceLog("error:tts", controller.signal.aborted ? "timed out" : String(error));
          resolve(null);
        } finally {
          clearTimeout(timer);
        }
      })();
    });
  }, []);

  const interruptRef = useRef<(why: string) => void>(() => {});

  /** While the companion talks, listen on the microphone; a sustained voice cuts it off. */
  const startBargeIn = useCallback(() => {
    if (bargeInterval.current) return;
    const begin = (node: AnalyserNode, buf: Uint8Array<ArrayBuffer>) => {
      const gen = generation.current;
      const startedAt = Date.now();
      let hot = 0;
      bargeInterval.current = setInterval(() => {
        if (!active.current || gen !== generation.current || statusRef.current !== "speaking")
          return;
        if (Date.now() - startedAt < VOICE_TIMINGS.bargeInGraceMs) return;
        hot = rms(node, buf) > VOICE_TIMINGS.bargeInLevel ? hot + 1 : 0;
        if (hot >= VOICE_TIMINGS.bargeInFrames) interruptRef.current("user talked over");
      }, 70);
    };
    if (micAnalyser.current && micBuffer.current) {
      begin(micAnalyser.current, micBuffer.current);
      return;
    }
    // Android app: the native recognizer is off while the companion talks, so borrow the mic briefly.
    if (
      !nativeRecognitionAvailable() ||
      !navigator.mediaDevices?.getUserMedia ||
      !audioContext.current
    )
      return;
    const gen = generation.current;
    bargeInterval.current = setInterval(() => {}, 1000);
    void navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .then((stream) => {
        const ctx = audioContext.current;
        if (
          !active.current ||
          gen !== generation.current ||
          statusRef.current !== "speaking" ||
          !ctx
        ) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        clearInterval(bargeInterval.current);
        bargeInterval.current = undefined;
        bargeStream.current = stream;
        const node = ctx.createAnalyser();
        node.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(node);
        begin(node, new Uint8Array(new ArrayBuffer(256)));
      })
      .catch((error) => voiceLog("barge-in:unavailable", String(error)));
  }, []);

  const pump = useCallback(async () => {
    if (!active.current || busy.current) return;
    const item = queue.current.shift();
    if (!item) {
      if (reply.current?.done) {
        reply.current = null;
        voiceLog("speak:done");
        listen();
      }
      return;
    }
    busy.current = true;
    const gen = generation.current;
    let advanced = false;
    const next = () => {
      if (gen !== generation.current || advanced) return;
      advanced = true;
      clearTimeout(silentTimer.current);
      busy.current = false;
      currentSource.current = null;
      setPlayingAudio(false);
      touch();
      void pumpRef.current();
    };
    const buffer = await item.audio;
    if (gen !== generation.current || !active.current) return;
    touch();
    setStatus("speaking");
    startBargeIn();

    const ctx = audioContext.current;
    if (buffer && ctx && analyser.current) {
      if (ctx.state === "suspended") await ctx.resume().catch(() => {});
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyser.current);
      source.onended = next;
      currentSource.current = source;
      setPlayingAudio(true);
      voiceLog("speak:play", item.text.slice(0, 60));
      source.start();
      silentTimer.current = setTimeout(next, buffer.duration * 1000 + VOICE_TIMINGS.speakSlackMs);
      return;
    }

    // The natural voice failed: use the device's Persian voice if it has one, otherwise captions only.
    const synth =
      typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
    const voice = synth ? pickPersianVoice(synth.getVoices(), latest.current.gender) : null;
    if (synth && voice) {
      voiceLog("speak:device-voice");
      const utterance = new SpeechSynthesisUtterance(item.text);
      utterance.lang = voice.lang;
      utterance.voice = voice;
      utterance.pitch = latest.current.tuning.pitch;
      utterance.rate = latest.current.tuning.rate;
      utterance.onend = next;
      utterance.onerror = next;
      synth.speak(utterance);
      silentTimer.current = setTimeout(next, item.text.length * 120 + VOICE_TIMINGS.speakSlackMs);
      return;
    }
    if (!noVoiceNoticed.current) {
      noVoiceNoticed.current = true;
      voiceLog("speak:captions-only");
      latest.current.onNoVoice();
    }
    silentTimer.current = setTimeout(next, Math.max(1200, item.text.length * 65));
  }, [listen, setStatus, startBargeIn]);
  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  /** Feed the streaming assistant reply; each complete sentence starts loading its voice right away. */
  const feedReply = useCallback(
    (id: string, text: string, done: boolean) => {
      if (!active.current || !awaitingReply.current || ignoredReply.current === id) return;
      if (reply.current?.id !== id) {
        reply.current = { id, offset: 0, done: false };
        voiceLog("reply:first-words");
      }
      thinkingSince.current = Date.now();
      touch();
      const state = reply.current;
      const { speak, consumed } = takeSpeakable(text.slice(state.offset), done);
      state.offset += consumed;
      state.done = done;
      if (done) voiceLog("reply:complete", `${text.length} chars`);
      if (speak) {
        // Prefetch separate sentences: play the first without waiting for a multi-sentence audio file.
        for (const sentence of speak.match(/[^.!?؟…\n]+[.!?؟…]*\s*/g) ?? [speak]) {
          if (sentence.trim())
            queue.current.push({ text: sentence.trim(), audio: fetchAudio(sentence.trim()) });
        }
      }
      void pump();
    },
    [fetchAudio, pump],
  );

  /** The chat failed before any reply: go back to listening. */
  const replyFailed = useCallback(
    (why = "no reply") => {
      if (!active.current) return;
      voiceLog("reply:failed", why);
      awaitingReply.current = false;
      ignoredReply.current = reply.current?.id ?? null;
      stopSpeaking();
      reply.current = null;
      listen();
    },
    [listen, stopSpeaking],
  );

  /** Cut the companion off and listen to the user right away. */
  const interrupt = useCallback(
    (why = "button") => {
      if (!active.current) return;
      voiceLog("interrupt", why);
      awaitingReply.current = false;
      latest.current.onInterrupt?.();
      stopSpeaking();
      // The rest of the interrupted reply is not spoken, even if it is still streaming in.
      ignoredReply.current = reply.current?.id ?? null;
      reply.current = null;
      emptySessions.current = 0;
      listen(true);
    },
    [listen, stopSpeaking],
  );
  interruptRef.current = interrupt;

  /** Push-to-talk / resume button: start listening now (cuts the companion off if it is talking). */
  const tapToTalk = useCallback(() => {
    if (!active.current) return;
    emptySessions.current = 0;
    if (statusRef.current === "speaking") interrupt("tap");
    else listen(true);
  }, [interrupt, listen]);

  /** Send whatever was heard immediately without waiting for the silence timer. */
  const commitHeard = useCallback(() => {
    if (!active.current) return;
    if (engine.current === "recorder") {
      voiceLog("send:button", "recording");
      finishRecording("button");
      return;
    }
    const text = heardRef.current.trim();
    voiceLog("send:button", text ? "" : "nothing heard yet");
    if (text) finishHeard(text);
  }, [finishHeard, finishRecording]);

  /** Every wait has a ceiling: a stuck recognizer, reply or playback returns to listening. */
  const checkStuck = useCallback(() => {
    if (!active.current) return;
    const now = Date.now();
    const state = statusRef.current;
    if (
      state === "listening" &&
      !vadWaiting.current &&
      now - lastActivity.current > VOICE_TIMINGS.listenWatchdogMs
    ) {
      voiceLog("watchdog", "recognizer silent — restarting");
      if (heardRef.current.trim()) finishHeard(heardRef.current.trim());
      else sessionEmpty("watchdog");
    } else if (
      state === "thinking" &&
      now - thinkingSince.current > VOICE_TIMINGS.thinkingWatchdogMs
    ) {
      voiceLog("watchdog", "no reply — listening again");
      latest.current.onError("جواب نرسید؛ دوباره بگو.");
      replyFailed("watchdog");
    } else if (
      state === "speaking" &&
      now - lastActivity.current > VOICE_TIMINGS.speakingWatchdogMs
    ) {
      voiceLog("watchdog", "playback stuck — listening again");
      stopSpeaking();
      reply.current = null;
      listen();
    }
  }, [finishHeard, listen, replyFailed, sessionEmpty, stopSpeaking]);
  const checkStuckRef = useRef(checkStuck);
  checkStuckRef.current = checkStuck;

  const attachMic = useCallback((stream: MediaStream) => {
    micStream.current = stream;
    const ctx = audioContext.current;
    if (!ctx) return false;
    const node = ctx.createAnalyser();
    node.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(node);
    micAnalyser.current = node;
    micBuffer.current = new Uint8Array(new ArrayBuffer(256));
    return true;
  }, []);

  /** Start the conversation: ask for the microphone first, then listen. */
  const start = useCallback(async (): Promise<StartResult> => {
    if (!browserSpeechSupported()) return "unsupported";
    const native = nativeRecognitionAvailable();
    active.current = true;
    emptySessions.current = 0;
    idleRounds.current = 0;
    noVoiceNoticed.current = false;
    ignoredReply.current = null;
    // Create and unlock audio playback inside the tap (required on iOS and in the Android app).
    try {
      if (!audioContext.current) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctor();
        const node = ctx.createAnalyser();
        node.fftSize = 512;
        node.smoothingTimeConstant = 0.5;
        node.connect(ctx.destination);
        audioContext.current = ctx;
        analyser.current = node;
        levelBuffer.current = new Uint8Array(new ArrayBuffer(512));
      }
      const ctx = audioContext.current;
      void ctx.resume().catch(() => {});
      const blip = ctx.createBufferSource();
      blip.buffer = ctx.createBuffer(1, 1, 22050);
      blip.connect(ctx.destination);
      blip.start();
    } catch {
      voiceLog("audio:unavailable");
    }
    if ("speechSynthesis" in window) window.speechSynthesis.getVoices();
    setStatus("thinking");

    const mic = micStream.current
      ? { stream: micStream.current, nativeGranted: true }
      : await requestMicrophone(native);
    if (!active.current) {
      if (mic.stream && mic.stream !== micStream.current)
        for (const track of mic.stream.getTracks()) track.stop();
      return "ok";
    }
    if ("error" in mic && mic.error) {
      latest.current.onError(mic.error);
      stop();
      return "denied";
    }
    const stream = mic.stream;
    if (stream && stream !== micStream.current && recorderSupported() && attachMic(stream)) {
      engine.current = "recorder";
    } else if (
      stream &&
      micStream.current === stream &&
      micAnalyser.current &&
      recorderSupported()
    ) {
      engine.current = "recorder";
    } else {
      engine.current = "recognizer";
      if (stream && stream !== micStream.current) {
        // The Android recognizer needs the microphone to itself; the browser keeps it for voice detection.
        if (native) for (const track of stream.getTracks()) track.stop();
        else attachMic(stream);
      }
      if (!native && !recognitionCtor()) {
        latest.current.onError(
          "این مرورگر حالت صوتی رو پشتیبانی نمی‌کنه. با Chrome امتحان کن، یا بنویس.",
        );
        stop();
        return "unsupported";
      }
    }
    voiceLog(
      "start",
      `${native ? "android app" : "browser"} · ${engine.current === "recorder" ? "recording + server" : "device recognizer"} · ${latest.current.mode === "ptt" ? "push to talk" : "auto"}`,
    );
    clearInterval(watchdog.current);
    watchdog.current = setInterval(() => checkStuckRef.current(), 1000);
    listen(true);
    return "ok";
  }, [attachMic, listen, setStatus, stop]);

  /** Loudness (0..1) of the voice being played, for the robot's mouth. */
  const speakerLevel = useCallback(() => {
    const node = analyser.current;
    const buffer = levelBuffer.current;
    if (!node || !buffer || !currentSource.current) return 0;
    return Math.min(1, rms(node, buffer) * 4.5);
  }, []);

  useEffect(
    () => () => {
      stop();
      void audioContext.current?.close().catch(() => {});
      audioContext.current = null;
    },
    [stop],
  );

  return {
    status,
    heard,
    active: status !== "idle",
    userTalking,
    playingAudio,
    start,
    stop,
    commitHeard,
    tapToTalk,
    feedReply,
    replyFailed,
    interrupt,
    speakerLevel,
  };
}
