import { createFileRoute } from "@tanstack/react-router";

import { SttError, transcribePersian } from "@/lib/stt.server";
import { audioExtension } from "@/lib/stt-text";
import { bearerToken, getUserClient, UnauthorizedError } from "@/lib/supabase-user.server";

const MAX_BYTES = 6 * 1024 * 1024;

function jsonError(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

// Signed-in users only: turns one recorded voice turn (multipart field "audio") into Persian text.
async function handleStt(request: Request) {
  try {
    await getUserClient(bearerToken(request));
  } catch (error) {
    if (error instanceof UnauthorizedError) return jsonError(401, "لطفاً دوباره وارد شوید.");
    throw error;
  }
  const form = await request.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size < 500) return Response.json({ text: "" });
  if (audio.size > MAX_BYTES) return jsonError(413, "صدای ضبط‌شده خیلی طولانی است.");
  const type = audio.type || "audio/webm";
  const file = new File([await audio.arrayBuffer()], `speech.${audioExtension(type)}`, { type: type.split(";")[0] ?? type });
  try {
    const text = await transcribePersian(file, process.env);
    return Response.json({ text }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof SttError) return jsonError(error.status, error.message);
    console.error("STT route failed", error);
    return jsonError(502, "تبدیل صدا به متن ممکن نشد؛ دوباره بگو.");
  }
}

export const Route = createFileRoute("/api/stt")({
  server: { handlers: { POST: ({ request }) => handleStt(request) } },
});
