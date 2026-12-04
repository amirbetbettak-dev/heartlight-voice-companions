import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSpeechChat, VOICE_TIMINGS } from "./use-speech-chat";

const native = vi.hoisted(() => ({
  start: vi.fn(), stop: vi.fn(), checkPermissions: vi.fn(), requestPermissions: vi.fn(), isListening: vi.fn(),
  events: new Map<string, (data: { matches?: string[]; status?: string }) => void>(),
}));
vi.mock("@capacitor-community/speech-recognition", () => ({
  SpeechRecognition: {
    ...native,
    addListener: vi.fn(async (name: string, listener: (data: { matches?: string[]; status?: string }) => void) => {
      native.events.set(name, listener);
      return { remove: async () => { if (native.events.get(name) === listener) native.events.delete(name); } };
    }),
  },
}));

async function tick(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function emit(name: string, data: { matches?: string[]; status?: string }) {
  await act(async () => { native.events.get(name)?.(data); });
}
function mount(mode: "auto" | "ptt" = "auto") {
  const onUtterance = vi.fn();
  const onError = vi.fn();
  const onInterrupt = vi.fn();
  const hook = renderHook(() => useSpeechChat({
    personaId: "nazanin", gender: "female", tuning: { pitch: 1, rate: 1 }, mode,
    getToken: async () => "test-token", onUtterance, onError, onInterrupt, onNoVoice: vi.fn(),
  }));
  act(() => { hook.result.current.start(); });
  return { ...hook, onUtterance, onError, onInterrupt };
}

beforeEach(async () => {
  // Initialize Capacitor's browser runtime before installing the Android bridge double.
  await import("@capacitor/core");
  vi.useFakeTimers();
  vi.clearAllMocks();
  native.events.clear();
  native.checkPermissions.mockResolvedValue({ speechRecognition: "granted" });
  native.start.mockResolvedValue({});
  // Version 7.0.1's Android stop() never resolves. Emulate the shipped APK, not an ideal plugin.
  native.stop.mockImplementation(() => new Promise<void>(() => {}));
  native.isListening.mockResolvedValue({ listening: true });
  Object.defineProperty(window, "Capacitor", { configurable: true, writable: true, value: {
    isNativePlatform: () => true, isPluginAvailable: () => true,
  } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); delete (window as unknown as { Capacitor?: unknown }).Capacitor; });

describe("Android voice turns", () => {
  it("starts the next turn even when the installed plugin never resolves stop", async () => {
    const { result, onUtterance } = mount();
    await tick(50);
    expect(native.start).toHaveBeenCalledTimes(1);
    await emit("partialResults", { matches: ["امروز خیلی خسته‌ام"] });
    act(() => result.current.commitHeard());
    expect(onUtterance).toHaveBeenCalledWith("امروز خیلی خسته‌ام");
    act(() => result.current.replyFailed());
    await tick(1000);
    expect(native.start).toHaveBeenCalledTimes(2);
  });

  it("keeps live Android words and sends once after a natural pause", async () => {
    const { result, onUtterance } = mount();
    await tick();
    await emit("partialResults", { matches: ["امروز"] });
    await tick(900);
    expect(onUtterance).not.toHaveBeenCalled();
    await emit("partialResults", { matches: ["امروز حالم بهتره"] });
    expect(result.current.heard).toBe("امروز حالم بهتره");
    await tick(VOICE_TIMINGS.nativeSilenceMs);
    expect(onUtterance).toHaveBeenCalledExactlyOnceWith("امروز حالم بهتره");
    act(() => result.current.commitHeard());
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it("accepts final-only results returned by a native recognizer", async () => {
    native.start.mockResolvedValue({ matches: ["فقط متن نهایی"] });
    const { onUtterance } = mount();
    await tick();
    expect(onUtterance).toHaveBeenCalledExactlyOnceWith("فقط متن نهایی");
  });

  it("does not discard final words arriving after the Android stopped event", async () => {
    const { onUtterance } = mount();
    await tick();
    await emit("listeningState", { status: "stopped" });
    await tick(1200);
    await emit("partialResults", { matches: ["حرفم هنوز تموم نشده بود"] });
    await tick(VOICE_TIMINGS.nativeSilenceMs);
    expect(onUtterance).toHaveBeenCalledExactlyOnceWith("حرفم هنوز تموم نشده بود");
  });

  it("pauses after three empty rounds instead of an endless restart/beep loop", async () => {
    const { result, onUtterance } = mount();
    await tick(65_000);
    expect(result.current.status).toBe("paused");
    expect(native.start).toHaveBeenCalledTimes(3);
    expect(onUtterance).not.toHaveBeenCalled();
    act(() => result.current.tapToTalk());
    await tick(1000);
    expect(result.current.status).toBe("listening");
    expect(native.start).toHaveBeenCalledTimes(4);
  });

  it("returns to tap-to-talk on a native recognition network error", async () => {
    native.start.mockRejectedValue(new Error("network error"));
    const { result, onError } = mount();
    await tick();
    expect(result.current.status).toBe("paused");
    expect(onError).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(native.start).toHaveBeenCalledTimes(1);
  });

  it("stops cleanly when microphone permission is denied", async () => {
    native.checkPermissions.mockResolvedValue({ speechRecognition: "denied" });
    native.requestPermissions.mockResolvedValue({ speechRecognition: "denied" });
    const { result, onError } = mount();
    await tick();
    expect(result.current.status).toBe("idle");
    expect(native.start).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("recovers from a missing AI reply and ignores its stale late text", async () => {
    const { result } = mount();
    await tick();
    await emit("partialResults", { matches: ["یه سؤال دارم"] });
    act(() => result.current.commitHeard());
    await tick(VOICE_TIMINGS.thinkingWatchdogMs + 1500);
    expect(result.current.status).toBe("listening");
    act(() => result.current.feedReply("late-reply", "این جواب دیر رسید.", true));
    await tick();
    expect(result.current.status).toBe("listening");
  });

  it("runs ten consecutive voice turns without hanging on native stop or missing TTS", async () => {
    const { result, onUtterance } = mount();
    await tick();
    for (let i = 0; i < 10; i += 1) {
      await emit("partialResults", { matches: [`نوبت ${i}`] });
      act(() => result.current.commitHeard());
      expect(result.current.status).toBe("thinking");
      act(() => result.current.feedReply(`reply-${i}`, "کنارتم.", true));
      await tick(2000);
      expect(result.current.status).toBe("listening");
    }
    expect(onUtterance).toHaveBeenCalledTimes(10);
    expect(native.start).toHaveBeenCalledTimes(11);
  });

  it("interrupts playback and never speaks the rest of the old response", async () => {
    const { result, onInterrupt } = mount();
    await tick();
    await emit("partialResults", { matches: ["حرف بزن"] });
    act(() => result.current.commitHeard());
    act(() => result.current.feedReply("old", "این جمله اول بود.", false));
    await tick();
    expect(result.current.status).toBe("speaking");
    act(() => result.current.interrupt());
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    act(() => result.current.feedReply("old", "این جمله اول بود. ادامه قدیمی.", true));
    await tick(1500);
    expect(result.current.status).toBe("listening");
  });

  it("waits for a tap after a reply in push-to-talk mode", async () => {
    const { result } = mount("ptt");
    await tick();
    await emit("partialResults", { matches: ["بشنو"] });
    act(() => result.current.commitHeard());
    act(() => result.current.feedReply("reply", "کنارتم.", true));
    await tick(2000);
    expect(result.current.status).toBe("paused");
    expect(native.start).toHaveBeenCalledTimes(1);
    act(() => result.current.tapToTalk());
    await tick(1000);
    expect(native.start).toHaveBeenCalledTimes(2);
  });

  it("does not restart recognition after the user ends the conversation", async () => {
    const { result } = mount();
    await tick();
    act(() => result.current.stop());
    await tick(60_000);
    expect(result.current.status).toBe("idle");
    expect(native.start).toHaveBeenCalledTimes(1);
  });
});