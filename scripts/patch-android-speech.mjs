import { readFileSync, writeFileSync } from "node:fs";

const path = "node_modules/@capacitor-community/speech-recognition/android/src/main/java/com/getcapacitor/community/speechrecognition/SpeechRecognition.java";
let source = readFileSync(path, "utf8");
const old = `public void stop(final PluginCall call) {
        try {
            stopListening();
        } catch (Exception ex) {
            call.reject(ex.getLocalizedMessage());
        }
    }`;
const fixed = `public void stop(final PluginCall call) {
        // Hamdam: resolve on the UI thread after the queued stop, not before it.
        bridge.getWebView().post(() -> {
            try {
                stopListening();
                bridge.getWebView().post(() -> call.resolve());
            } catch (Exception ex) {
                call.reject(ex.getLocalizedMessage());
            }
        });
    }`;
if (!source.includes("// Hamdam: resolve on the UI thread")) {
  if (!source.includes(old)) throw new Error("Speech recognizer changed: review the stop() compatibility patch before building.");
  source = source.replace(old, fixed);
  writeFileSync(path, source);
}
console.log("Android speech stop() compatibility patch ready.");