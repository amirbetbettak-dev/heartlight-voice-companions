import { createFileRoute } from "@tanstack/react-router";
import { createUIMessageStreamResponse, streamText, type UIMessageChunk } from "ai";
import { z } from "zod";

import { AiConfigError, chatModel, describeAiError, type ChatProviderConfig } from "@/lib/ai-provider.server";
import { fallbackStream } from "@/lib/ai-fallback.server";
import {
  ConversationNotFoundError,
  loadCompanionContext,
  providerChain,
  textInstructions,
  toModelMessages,
} from "@/lib/companion.server";
import { conversationGuidance, stripLeadingGreeting } from "@/lib/reply-guidance";
import { bearerToken, getUserClient, UnauthorizedError } from "@/lib/supabase-user.server";

const bodySchema = z.object({
  text: z.string().trim().min(1).max(4000),
  conversationId: z.string().uuid(),
  source: z.enum(["text", "voice"]).optional(),
  userVocab: z.array(z.string().max(40)).max(12).optional(),
});

const ALL_FAILED = "الان هیچ‌کدوم از سرویس‌های هوش مصنوعی جواب ندادن. چند لحظه دیگه دوباره بگو.";

/** An engine that has not started answering in this time is skipped for the next one. */
const ENGINE_FIRST_OUTPUT_MS = 8_000;
const ENGINE_FIRST_TEXT_MS = 20_000;
const ENGINE_IDLE_MS = 25_000;

function jsonError(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

/** Mid-conversation, remove a leading hello from the reply before it reaches the user. */
function greetingFilter(): TransformStream<UIMessageChunk, UIMessageChunk> {
  let decided = false;
  let held = "";
  let heldId = "";
  const release = (controller: TransformStreamDefaultController<UIMessageChunk>) => {
    decided = true;
    const text = stripLeadingGreeting(held);
    if (text) controller.enqueue({ type: "text-delta", id: heldId, delta: text });
    held = "";
  };
  return new TransformStream({
    transform(chunk, controller) {
      if (!decided && chunk.type === "text-delta") {
        held += chunk.delta;
        heldId = chunk.id;
        if (held.length >= 40 || /[.!؟?…]/.test(held.slice(12))) release(controller);
        return;
      }
      if (!decided && held && (chunk.type === "text-end" || chunk.type === "finish")) release(controller);
      controller.enqueue(chunk);
    },
    flush(controller) {
      if (!decided && held) release(controller);
    },
  });
}

async function handleChat(request: Request) {
  let auth;
  try {
    auth = await getUserClient(bearerToken(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) return jsonError(401, "لطفاً دوباره وارد شوید.");
    throw error;
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "پیام نامعتبر است.");
  const { supabase, userId } = auth;
  const { conversationId } = parsed.data;
  const source = parsed.data.source ?? "text";

  // Resolve the AI engines before saving anything, so a missing key fails fast with a clear message.
  let chain: ChatProviderConfig[];
  try {
    chain = providerChain();
  } catch (error) {
    if (error instanceof AiConfigError) return jsonError(503, error.message);
    throw error;
  }

  let context;
  try {
    context = await loadCompanionContext(supabase, userId, conversationId);
  } catch (error) {
    if (error instanceof ConversationNotFoundError) return jsonError(404, "این گفت‌وگو پیدا نشد.");
    throw error;
  }
  const persona = context.persona;
  const userInsert = await supabase.from("messages").insert({
    user_id: userId,
    conversation_id: conversationId,
    role: "user",
    content: parsed.data.text,
    persona_id: persona.id,
    source,
  });
  if (userInsert.error) {
    console.error("Saving user message failed", userInsert.error);
    return jsonError(500, "ذخیره‌ی پیام ممکن نشد. دوباره تلاش کنید.");
  }

  const vocabHint =
    parsed.data.userVocab && parsed.data.userVocab.length > 0
      ? `\n\nتکیه‌کلام‌ها و واژه‌های خود کاربر (وقتی طبیعی بود یکی‌دوتا از این‌ها را در لحنت بیاور): ${parsed.data.userVocab.join("، ")}`
      : "";
  const instructions = `${textInstructions(persona, context.memory, source)}\n\n${conversationGuidance(context.history)}${vocabHint}`;
  const messages = [...toModelMessages(context.history), { role: "user" as const, content: parsed.data.text }];

  const attempts = chain.map((provider) => ({
    label: `${provider.kind}:${provider.model}`,
    open: (signal: AbortSignal) => {
      const { model, providerOptions } = chatModel(provider);
      return streamText({ model, instructions, messages, abortSignal: signal, maxRetries: 0, providerOptions }).toUIMessageStream({
        sendReasoning: true,
        onError: (error) => {
          console.error("Chat engine failed", provider.kind, provider.model, error);
          return describeAiError(error, provider.kind);
        },
      });
    },
  }));

  let replyText = "";
  let saved = false;
  const saveReply = async () => {
    const text = replyText.trim();
    if (saved || !text) return;
    saved = true;
    const insert = await supabase.from("messages").insert({
      user_id: userId,
      conversation_id: conversationId,
      role: "assistant",
      content: text,
      persona_id: persona.id,
      source,
    });
    if (insert.error) console.error("Saving assistant message failed", insert.error);
  };

  let stream = fallbackStream(attempts, {
    firstOutputMs: ENGINE_FIRST_OUTPUT_MS,
    firstTextMs: ENGINE_FIRST_TEXT_MS,
    idleMs: ENGINE_IDLE_MS,
    allFailedMessage: ALL_FAILED,
    signal: request.signal,
    onAttemptFailed: (label, reason) => console.warn("Engine skipped", label, reason),
  });
  if (context.history.length > 0) stream = stream.pipeThrough(greetingFilter());
  const safeStream = stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        if (chunk.type === "text-delta") replyText += chunk.delta;
        controller.enqueue(chunk);
      },
      async flush() {
        await saveReply();
      },
    }),
  );
  return createUIMessageStreamResponse({ stream: safeStream });
}

export const Route = createFileRoute("/api/chat")({
  server: { handlers: { POST: ({ request }) => handleChat(request) } },
});
