package software.lull.sail;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.view.WindowManager;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Hears one press of the button and reads an answer out. Speech becomes text on this phone, with
 * the recognizer Android runs on the device. Where there is none, the sound goes to the user's own
 * PC. It never goes to a recognizer in the cloud.
 */
@CapacitorPlugin(name = "SailVoice", permissions = @Permission(alias = "mic", strings = Manifest.permission.RECORD_AUDIO))
public class VoicePlugin extends Plugin {

    private Recorder recorder;
    private Listening listening;
    /** The on-device recognizer failed on this phone, so the PC writes down the rest. */
    private boolean recognizerFails;
    private TextToSpeech tts;
    private PluginCall speaking;

    @PluginMethod
    public void microphone(PluginCall call) {
        call.resolve(new JSObject().put("state", getPermissionState("mic").toString()));
    }

    @PluginMethod
    public void askMicrophone(PluginCall call) {
        requestPermissionForAlias("mic", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        microphone(call);
    }

    /** Where the user turns the microphone back on. Android does not ask again after two refusals. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Uri app = Uri.fromParts("package", getContext().getPackageName(), null);
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app));
        call.resolve();
    }

    /** Opens the microphone. Answers where the words will be written down: "phone" or "pc". */
    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("mic") != PermissionState.GRANTED) {
            call.reject("Sail may not use the microphone.", "no_microphone");
            return;
        }
        String lang = call.getString("lang", "en-US");
        getBridge().executeOnMainThread(() -> {
            letGo();
            hushNow();
            whenOnDevice(lang, (recognizer) -> {
                try {
                    if (recognizer != null) listening = new Listening(recognizer, lang);
                    else recorder = new Recorder();
                    call.resolve(new JSObject().put("by", recognizer != null ? "phone" : "pc"));
                } catch (RuntimeException e) {
                    call.reject("The microphone did not open.", "microphone_failed");
                }
            });
        });
    }

    /** Closes the microphone. Answers with the text, or with the sound for the PC. */
    @PluginMethod
    public void stop(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (recorder != null) {
                Recorder was = recorder;
                recorder = null;
                new Thread(() ->
                    call.resolve(new JSObject().put("audio", Base64.encodeToString(was.stop(), Base64.NO_WRAP)))
                ).start();
            } else if (listening != null) listening.finish(call);
            else call.resolve(new JSObject().put("text", ""));
        });
    }

    /** Closes the microphone and drops what it heard. */
    @PluginMethod
    public void drop(PluginCall call) {
        getBridge().executeOnMainThread(this::letGo);
        call.resolve();
    }

    /** The microphone is never open while the app is not on screen. */
    @Override
    protected void handleOnPause() {
        letGo();
        hushNow();
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
    }

    private void letGo() {
        if (recorder != null) recorder.stop();
        recorder = null;
        if (listening != null) listening.drop();
        listening = null;
    }

    // ---- the recognizer on this phone ----

    private interface Found {
        void recognizer(SpeechRecognizer onDevice);
    }

    private void whenOnDevice(String lang, Found found) {
        if (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            recognizerFails ||
            !SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext())
        ) {
            found.recognizer(null);
            return;
        }
        checkLanguage(lang, found);
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private void checkLanguage(String lang, Found found) {
        SpeechRecognizer recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext());
        Intent intent = intent(lang);
        recognizer.checkRecognitionSupport(
            intent,
            getContext().getMainExecutor(),
            new RecognitionSupportCallback() {
                @Override
                public void onSupportResult(RecognitionSupport support) {
                    boolean installed = has(support.getInstalledOnDeviceLanguages(), lang);
                    if (!installed && has(support.getSupportedOnDeviceLanguages(), lang)) recognizer.triggerModelDownload(intent);
                    // Listening goes on with this one: destroying it closes the service under the next.
                    if (!installed) recognizer.destroy();
                    found.recognizer(installed ? recognizer : null);
                }

                @Override
                public void onError(int error) {
                    recognizer.destroy();
                    recognizerFails = true;
                    found.recognizer(null);
                }
            }
        );
    }

    private static boolean has(List<String> tags, String lang) {
        String wanted = Locale.forLanguageTag(lang).getLanguage();
        for (String tag : tags) if (Locale.forLanguageTag(tag).getLanguage().equals(wanted)) return true;
        return false;
    }

    private static Intent intent(String lang) {
        return new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
    }

    /** One press. The recognizer ends at a silence, so it starts again until the button is up. */
    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private final class Listening implements RecognitionListener {

        private final SpeechRecognizer recognizer;
        private final Intent intent;
        private final List<String> said = new ArrayList<>();
        private String partial = "";
        private PluginCall waiting;

        Listening(SpeechRecognizer recognizer, String lang) {
            this.recognizer = recognizer;
            intent = intent(lang);
            recognizer.setRecognitionListener(this);
            recognizer.startListening(intent);
        }

        void finish(PluginCall call) {
            waiting = call;
            recognizer.stopListening();
        }

        void drop() {
            recognizer.cancel();
            recognizer.destroy();
            if (waiting != null) waiting.resolve(new JSObject().put("text", ""));
        }

        private String text() {
            List<String> all = new ArrayList<>(said);
            if (!partial.isEmpty()) all.add(partial);
            return String.join(" ", all);
        }

        /** The last result can come empty after words that were heard, so those stay. */
        private void next() {
            if (!partial.isEmpty()) said.add(partial);
            partial = "";
            if (waiting == null) {
                recognizer.startListening(intent);
                return;
            }
            waiting.resolve(new JSObject().put("text", text()));
            recognizer.destroy();
            if (listening == this) listening = null;
        }

        private static String best(Bundle results) {
            List<String> found = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            return found == null || found.isEmpty() ? "" : found.get(0).trim();
        }

        @Override
        public void onPartialResults(Bundle results) {
            String words = best(results);
            if (words.isEmpty()) return;
            partial = words;
            notifyListeners("heard", new JSObject().put("text", text()));
        }

        @Override
        public void onResults(Bundle results) {
            String words = best(results);
            if (!words.isEmpty()) partial = words;
            next();
        }

        @Override
        public void onError(int error) {
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                next();
                return;
            }
            recognizerFails = true;
            recognizer.destroy();
            if (listening == this) listening = null;
            if (waiting != null) waiting.reject("Say that again.", "recognizer_failed");
            else notifyListeners("failed", new JSObject());
        }

        @Override
        public void onReadyForSpeech(Bundle params) {}

        @Override
        public void onBeginningOfSpeech() {}

        @Override
        public void onRmsChanged(float db) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {}

        @Override
        public void onEvent(int type, Bundle params) {}
    }

    // ---- the phone's own voice ----

    /** Answers when it is done or stopped. */
    @PluginMethod
    public void speak(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            hushNow();
            speaking = call;
            if (tts != null) say(call);
            else tts = new TextToSpeech(getContext(), (status) ->
                getBridge().executeOnMainThread(() -> {
                    if (status != TextToSpeech.SUCCESS) {
                        tts = null;
                        end("This phone has no voice.");
                    } else if (speaking == call) say(call);
                })
            );
        });
    }

    @PluginMethod
    public void hush(PluginCall call) {
        getBridge().executeOnMainThread(this::hushNow);
        call.resolve();
    }

    /** Keeps the screen on while the app shows, for a workout. */
    @PluginMethod
    public void awake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on"));
        getBridge().executeOnMainThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    private void say(PluginCall call) {
        Locale lang = Locale.forLanguageTag(call.getString("lang", "en-US"));
        Voice voice = voiceFor(lang);
        if (voice == null) {
            // Makes the engine fetch that voice, for the next answer.
            tts.setLanguage(lang);
            end("This phone has no voice for that language.");
            return;
        }
        tts.setVoice(voice);
        tts.setOnUtteranceProgressListener(
            new UtteranceProgressListener() {
                @Override
                public void onStart(String id) {}

                @Override
                public void onDone(String id) {
                    getBridge().executeOnMainThread(() -> {
                        if (speaking == call) end(null);
                    });
                }

                @Override
                public void onError(String id) {
                    onDone(id);
                }
            }
        );
        String text = call.getString("text", "");
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString()) != TextToSpeech.SUCCESS) {
            end("The phone's voice did not start.");
        }
    }

    /** A voice on the phone itself. The others send the answer to a server. */
    private Voice voiceFor(Locale lang) {
        Voice best = null;
        for (Voice v : tts.getVoices() == null ? new java.util.HashSet<Voice>() : tts.getVoices()) {
            if (v.isNetworkConnectionRequired() || v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
            if (!v.getLocale().getLanguage().equals(lang.getLanguage())) continue;
            boolean closer = best == null || score(v, lang) > score(best, lang);
            if (closer) best = v;
        }
        return best;
    }

    private static int score(Voice v, Locale lang) {
        return v.getQuality() + (v.getLocale().getCountry().equals(lang.getCountry()) ? 1000 : 0);
    }

    private void hushNow() {
        if (tts != null) tts.stop();
        end(null);
    }

    private void end(String problem) {
        PluginCall was = speaking;
        speaking = null;
        if (was == null) return;
        if (problem == null) was.resolve();
        else was.reject(problem, "no_voice");
    }
}
