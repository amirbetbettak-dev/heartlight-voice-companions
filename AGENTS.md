<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules
- Android recognition stop is bounded in the browser and patched idempotently during APK preparation; upstream 7.x never resolves stop(), otherwise deadlocking every subsequent voice turn.
- Voice recovery and interruption invalidate pending spoken replies; sentence audio is prefetched separately so stale replies cannot play over the next turn and the first sentence starts sooner.
- TTS uses fetch WebSocket upgrade in Workers and dynamically loaded ws only outside Workers; preview-native WebSocket does not reliably send the required headers.
- Voice mode first uses free speech (`src/hooks/use-speech-chat.ts`): hearing via browser SpeechRecognition with our own end-of-speech timer, or Android's native recognizer (`@capacitor-community/speech-recognition`) inside the APK; replies go through `/api/chat` with `source: "voice"` and are spoken sentence by sentence through `/api/tts` (Edge neural fa-IR voices, `src/lib/edge-tts.server.ts`, signed by `edge-tts-token.ts`), falling back to the device voice then captions. The paid live call is only used where neither recognizer exists — keeps voice free of gateway credits.
- Live voice calls go through `src/lib/live-relay.server.ts` (dispatched from `src/server.ts`, dev via `live-vite-plugin.ts`); the relay verifies the user token from `app.start` before opening a paid session and saves transcripts on close — keeps calls restricted and transcripts server-owned.
- Each persona has its own conversations (`conversations`, `messages.conversation_id`); `/talk?c=<id>` is the active conversation, and text chat (`/api/chat`) and voice both take that id and load history from the database, never trusting client history or a client-sent persona.
- Persona prompts, catchphrases, sample chats, voices and openings live only in `src/lib/personas.ts` (the shared Tehrani dictionary and banned wording live in `companion.server.ts`); each opening variant must stay under 480 UTF-8 bytes (relay append limit).
- Long-term memory is one AI-maintained summary per user (`user_memory`), refreshed by `refreshMemory` using `updated_at` as the message watermark.
- PWA is manifest-only (no service worker) — installability without stale-cache risk.
- Sign-in methods in the UI: anonymous guest (primary, one tap) and phone SMS code; Google is not offered because its sign-in opens an outside page that can be blocked inside the app; any `authenticated` user (including guests) can use the app, so RLS must scope by `auth.uid()` rather than by sign-in method.
- Tokens derived from `--glow` are re-declared under `[data-persona]` in styles.css, because custom properties resolve `var()` where they are declared.
- Text chat and memory pick their AI service in `src/lib/ai-provider.server.ts`: configured Groq precedes OpenRouter, Gemini, OpenAI and Lovable AI to start replies sooner; chat and STT share `resolveGroqKey` for `GROQ_API_KEY` / `GROQ_APIKEY` cleaning. OpenRouter accepts `OPENROUTER_API_KEY`/`OPENROUTER_KEY`/`OPENROUTER_`/`OPENROUTER`; `AI_MODEL` overrides the first configured custom engine only. Keys stay server-side; paid live voice stays on Lovable AI. Only Lovable AI responses go through the run-id header wrapper; other services never return that header, so wrapping them hangs the reply. OpenRouter requests carry a `models` fallback list (max 3) of free models vetted for clean Persian, because free models are often rate-limited. `/api/chat` drops stream errors that arrive after reply text, so a finished reply never shows an error.
- The Android APK is a Capacitor shell whose WebView loads the published URL (`capacitor.config.ts` `server.url`), because chat, voice and sign-in need the app's server; `android/` is generated in GitHub Actions (`.github/workflows/android-apk.yml`), not committed, and `scripts/prepare-android.sh` applies `android-overrides/` (icon, splash, mic permission, recognizer query). Every build signs with the committed `android-overrides/debug.keystore` so new APKs install over old ones.
