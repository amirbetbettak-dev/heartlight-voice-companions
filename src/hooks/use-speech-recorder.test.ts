import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSpeechChat, VOICE_TIMINGS } from "./use-speech-chat";

let audioLevel = 0;

class FakeAnalyser {
  fftSize = 256;
  smoothingTimeConstant = 0.5;
  connect() {}
  getByteTimeDomainData(buffer: Uint8Array) {
    buffer.fill(audioLevel > 0 ? 200 : 128);
  }
}

class FakeAudioContext {
  state = "running";
  destination = {};
  createAnalyser() {
    return new FakeAnalyser();
  }
  createMediaStreamSource() {
    return { connect: vi.fn() };
  }
  createBufferSource() {
    return { buffer: null, onended: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  }
  createBuffer() {
    return { duration: 0 };
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
}

class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported() {
    return true;
  }
  state = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "audio/webm";
    FakeRecorder.instances.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(["recorded voice"], { type: this.mimeType }) });
      this.onstop?.();
    });
  }
}

const track = { readyState: "live", stop: vi.fn() };
const stream = {
  getAudioTracks: () => [track],
  getTracks: () => [track],
} as unknown as MediaStream;

function mount() {
  const onUtterance = vi.fn();
  const onError = vi.fn();
  const hook = renderHook(() =>
    useSpeechChat({
      personaId: "nazanin",
      gender: "female",
      tuning: { pitch: 1.12, rate: 1.06 },
      mode: "auto",
      getToken: async () => "test-token",
      onUtterance,
      onError,
      onNoVoice: vi.fn(),
    }),
  );
  act(() => {
    void hook.result.current.start();
  });
  return { ...hook, onUtterance, onError };
}

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function speakThenPause(ms = VOICE_TIMINGS.recorderSilenceMs) {
  audioLevel = 0.5;
  await tick(VOICE_TIMINGS.recorderSpeechMs + VOICE_TIMINGS.recorderTickMs);
  audioLevel = 0;
  await tick(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  audioLevel = 0;
  FakeRecorder.instances = [];
  track.readyState = "live";
  Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeAudioContext });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => stream) },
  });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/stt") return Response.json({ text: "این حرف کامل من بود" });
      return Response.json({ error: "voice unavailable" }, { status: 502 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as unknown as { AudioContext?: unknown }).AudioContext;
  delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
});

describe("recorded microphone + server STT", () => {
  it("keeps short pauses in the same utterance and sends only after settled silence", async () => {
    const { result, onUtterance, onError } = mount();
    await tick(50);
    expect(result.current.status).toBe("listening");
    expect(FakeRecorder.instances).toHaveLength(1);

    audioLevel = 0.5;
    await tick(VOICE_TIMINGS.recorderSpeechMs + VOICE_TIMINGS.recorderTickMs);
    audioLevel = 0;
    await tick(VOICE_TIMINGS.recorderSilenceMs - 200);
    expect(onUtterance).not.toHaveBeenCalled();

    audioLevel = 0.5;
    await tick(VOICE_TIMINGS.recorderSpeechMs);
    audioLevel = 0;
    await tick(VOICE_TIMINGS.recorderSilenceMs + 100);
    expect(onUtterance).toHaveBeenCalledExactlyOnceWith("این حرف کامل من بود");
    expect(onError).not.toHaveBeenCalled();
  });

  it("does not treat a short noise spike as speech", async () => {
    const { onUtterance } = mount();
    await tick(50);
    audioLevel = 0.5;
    await tick(VOICE_TIMINGS.recorderTickMs);
    audioLevel = 0;
    await tick(VOICE_TIMINGS.recorderSilenceMs + 500);
    expect(onUtterance).not.toHaveBeenCalled();
    expect(FakeRecorder.instances[0]?.state).toBe("recording");
  });

  it("returns to a fresh recording after a transcription network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    const { result, onError } = mount();
    await tick(50);
    await speakThenPause();
    expect(result.current.status).toBe("listening");
    expect(onError).toHaveBeenCalledWith("اینترنت قطع شد یا ضعیفه؛ دوباره بگو.");
    expect(FakeRecorder.instances).toHaveLength(2);
  });

  it("completes ten recorded chat/voice turns without getting stuck listening", async () => {
    const { result, onUtterance } = mount();
    await tick(50);
    for (let turn = 0; turn < 10; turn += 1) {
      await speakThenPause();
      expect(result.current.status).toBe("thinking");
      act(() => result.current.feedReply(`recorded-${turn}`, "کنارتم.", true));
      await tick(2500);
      expect(result.current.status).toBe("listening");
    }
    expect(onUtterance).toHaveBeenCalledTimes(10);
    expect(FakeRecorder.instances).toHaveLength(11);
  });
});
