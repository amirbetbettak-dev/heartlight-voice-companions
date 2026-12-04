import type { UIMessageChunk } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fallbackStream, type EngineAttempt } from "./ai-fallback.server";

const delta = (text: string): UIMessageChunk => ({ type: "text-delta", id: "text", delta: text });
function engine(label: string, chunks: UIMessageChunk[]): EngineAttempt {
  return { label, open: () => new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(chunk); c.close(); } }) };
}
async function collect(attempts: EngineAttempt[]) {
  const output: UIMessageChunk[] = [];
  const reader = fallbackStream(attempts, {
    firstOutputMs: 8000, firstTextMs: 20_000, idleMs: 25_000, allFailedMessage: "همه از کار افتادن",
  }).getReader();
  while (true) { const next = await reader.read(); if (next.done) break; output.push(next.value); }
  return output;
}
afterEach(() => vi.useRealTimers());
describe("chat engine recovery", () => {
  it("delivers a normal answer without calling a backup", async () => {
    const backup = vi.fn(() => new ReadableStream<UIMessageChunk>());
    expect(await collect([engine("primary", [delta("جواب دقیق")]), { label: "backup", open: backup }])).toEqual([delta("جواب دقیق")]);
    expect(backup).not.toHaveBeenCalled();
  });
  it("skips a silent engine after eight seconds and uses the backup", async () => {
    vi.useFakeTimers();
    const promise = collect([{ label: "silent", open: () => new ReadableStream() }, engine("backup", [delta("جواب پشتیبان")])]);
    await vi.advanceTimersByTimeAsync(8001);
    expect(await promise).toEqual([delta("جواب پشتیبان")]);
  });
  it("uses the backup when the primary throws", async () => {
    expect(await collect([{ label: "broken", open: () => { throw new Error("failed"); } }, engine("backup", [delta("جواب")])])).toEqual([delta("جواب")]);
  });
  it("uses the backup after an engine error frame", async () => {
    expect(await collect([engine("failed", [{ type: "error", errorText: "failure" }]), engine("backup", [delta("جواب")])])).toEqual([delta("جواب")]);
  });
  it("shows one explicit error, not a fabricated answer, when all engines fail", async () => {
    expect(await collect([engine("failed", [{ type: "error", errorText: "failure" }]), engine("empty", [])])).toEqual([{ type: "error", errorText: "همه از کار افتادن" }]);
  });
  it("ends without a false error or duplicate backup after text has arrived", async () => {
    const backup = vi.fn(() => new ReadableStream<UIMessageChunk>());
    expect(await collect([engine("primary", [delta("جواب دریافت شد"), { type: "error", errorText: "late failure" }]), { label: "backup", open: backup }])).toEqual([delta("جواب دریافت شد"), { type: "finish", finishReason: "stop" }]);
    expect(backup).not.toHaveBeenCalled();
  });
});