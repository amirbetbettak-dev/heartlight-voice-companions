// Runs AI engines one after another until one actually starts answering.
// An engine that stays silent, errors or ends empty before its first words is dropped quietly
// and the next one is tried; once words have reached the user, that engine finishes the reply.
import type { UIMessageChunk } from "ai";

export type EngineAttempt = {
  label: string;
  open: (signal: AbortSignal) => ReadableStream<UIMessageChunk>;
};

export type FallbackOptions = {
  /** Max wait for any sign of life (thinking or words) from an engine. */
  firstOutputMs: number;
  /** Max wait for the first words, even when the engine is thinking. */
  firstTextMs: number;
  /** Max silence between chunks once words are flowing. */
  idleMs: number;
  /** Shown when every engine failed. */
  allFailedMessage: string;
  signal?: AbortSignal;
  onAttemptFailed?: (label: string, reason: string) => void;
  onAttemptStarted?: (label: string) => void;
};

const TIMEOUT = Symbol("timeout");

function readWithin<T>(reader: ReadableStreamDefaultReader<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMEOUT), Math.max(0, ms));
  });
  return Promise.race([reader.read(), timeout]).finally(() => clearTimeout(timer));
}

const isReasoning = (chunk: UIMessageChunk) => chunk.type.startsWith("reasoning");

export function fallbackStream(attempts: EngineAttempt[], options: FallbackOptions): ReadableStream<UIMessageChunk> {
  return new ReadableStream<UIMessageChunk>({
    async start(controller) {
      for (const attempt of attempts) {
        if (options.signal?.aborted) break;
        const abort = new AbortController();
        const onOuterAbort = () => abort.abort();
        options.signal?.addEventListener("abort", onOuterAbort);
        let reader: ReadableStreamDefaultReader<UIMessageChunk>;
        try {
          reader = attempt.open(abort.signal).getReader();
        } catch (error) {
          options.signal?.removeEventListener("abort", onOuterAbort);
          options.onAttemptFailed?.(attempt.label, `open: ${String(error)}`);
          continue;
        }
        const startedAt = Date.now();
        const buffered: UIMessageChunk[] = [];
        let alive = false;
        let committed = false;
        let failure: string | null = null;
        let finished = false;
        try {
          while (true) {
            const elapsed = Date.now() - startedAt;
            const wait = committed
              ? options.idleMs
              : Math.min(alive ? Infinity : options.firstOutputMs, options.firstTextMs) - elapsed;
            let result: ReadableStreamReadResult<UIMessageChunk> | typeof TIMEOUT;
            try {
              result = await readWithin(reader, wait);
            } catch (error) {
              result = { done: false, value: { type: "error", errorText: String(error) } };
            }
            if (result === TIMEOUT) {
              if (committed) {
                controller.enqueue({ type: "finish", finishReason: "stop" });
                finished = true;
              } else failure = alive ? "no words in time" : "silent";
              break;
            }
            if (result.done) {
              if (committed) finished = true;
              else failure = "empty reply";
              break;
            }
            const chunk = result.value;
            if (chunk.type === "error") {
              if (committed) {
                // Words already reached the user: end cleanly instead of showing an error.
                controller.enqueue({ type: "finish", finishReason: "stop" });
                finished = true;
              } else failure = chunk.errorText;
              break;
            }
            if (isReasoning(chunk)) {
              alive = true;
              continue;
            }
            if (chunk.type === "text-delta" && chunk.delta && !committed) {
              committed = true;
              options.onAttemptStarted?.(attempt.label);
              for (const early of buffered) controller.enqueue(early);
              buffered.length = 0;
            }
            if (committed) controller.enqueue(chunk);
            else buffered.push(chunk);
          }
        } finally {
          options.signal?.removeEventListener("abort", onOuterAbort);
          if (!finished) abort.abort();
          reader.cancel().catch(() => {});
        }
        if (finished) {
          controller.close();
          return;
        }
        options.onAttemptFailed?.(attempt.label, failure ?? "unknown");
      }
      if (!options.signal?.aborted) controller.enqueue({ type: "error", errorText: options.allFailedMessage });
      controller.close();
    },
  });
}
