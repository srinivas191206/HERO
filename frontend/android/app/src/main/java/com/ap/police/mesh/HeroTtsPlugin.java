package com.ap.police.mesh;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.UUID;

/**
 * Native Android Text-to-Speech Capacitor plugin for offline multilingual voice output
 * supporting English (en-IN), Telugu (te-IN), and Hindi (hi-IN).
 * Requires zero internet when offline voice packs are installed in Android Speech Services.
 */
@CapacitorPlugin(name = "HeroTts")
public class HeroTtsPlugin extends Plugin implements TextToSpeech.OnInitListener {
    private TextToSpeech tts;
    private boolean initialized = false;

    @Override
    public void load() {
        super.load();
        if (getContext() != null) {
            tts = new TextToSpeech(getContext(), this);
        }
    }

    @Override
    public void onInit(int status) {
        initialized = (status == TextToSpeech.SUCCESS);
        if (initialized && tts != null) {
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) {
                    JSObject data = new JSObject();
                    data.put("speaking", true);
                    data.put("utteranceId", utteranceId);
                    notifyListeners("ttsState", data);
                }

                @Override
                public void onDone(String utteranceId) {
                    JSObject data = new JSObject();
                    data.put("speaking", false);
                    data.put("utteranceId", utteranceId);
                    notifyListeners("ttsState", data);
                }

                @Override
                public void onError(String utteranceId) {
                    JSObject data = new JSObject();
                    data.put("speaking", false);
                    data.put("utteranceId", utteranceId);
                    data.put("error", "tts_error");
                    notifyListeners("ttsState", data);
                }
            });
        }
    }

    private Locale resolveLocale(String langTag) {
        if (langTag == null) return new Locale("en", "IN");
        String normalized = langTag.trim().toLowerCase(Locale.ROOT);
        if (normalized.startsWith("te")) return new Locale("te", "IN");
        if (normalized.startsWith("hi")) return new Locale("hi", "IN");
        return new Locale("en", "IN");
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        String lang = call.getString("lang", "en-IN");
        double rate = call.getDouble("rate", 0.95);

        if (text == null || text.trim().isEmpty()) {
            call.reject("Text is required for speech output.");
            return;
        }
        if (!initialized || tts == null) {
            call.reject("Android TextToSpeech engine is not initialized yet.");
            return;
        }

        Locale locale = resolveLocale(lang);
        int availability = tts.isLanguageAvailable(locale);
        if (availability == TextToSpeech.LANG_MISSING_DATA || availability == TextToSpeech.LANG_NOT_SUPPORTED) {
            // Fall back to base language tag before failing
            Locale baseLocale = new Locale(locale.getLanguage());
            availability = tts.isLanguageAvailable(baseLocale);
            if (availability >= TextToSpeech.LANG_AVAILABLE) {
                locale = baseLocale;
            }
        }

        tts.setLanguage(locale);
        tts.setSpeechRate((float) Math.max(0.5, Math.min(2.0, rate)));
        String utteranceId = "hero_tts_" + UUID.randomUUID();
        int rc = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId);

        JSObject ret = new JSObject();
        ret.put("ok", rc == TextToSpeech.SUCCESS);
        ret.put("utteranceId", utteranceId);
        ret.put("locale", locale.toLanguageTag());
        ret.put("offlinePackReady", availability >= TextToSpeech.LANG_AVAILABLE);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) {
            tts.stop();
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAvailableLanguages(PluginCall call) {
        JSArray supported = new JSArray();
        String[] candidates = new String[] { "en-IN", "te-IN", "hi-IN" };
        JSObject details = new JSObject();
        for (String tag : candidates) {
            boolean ready = false;
            if (initialized && tts != null) {
                int av = tts.isLanguageAvailable(resolveLocale(tag));
                ready = av >= TextToSpeech.LANG_AVAILABLE;
            }
            details.put(tag, ready);
            if (ready) supported.put(tag);
        }
        JSObject ret = new JSObject();
        ret.put("initialized", initialized);
        ret.put("supported", supported);
        ret.put("details", details);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
        }
        super.handleOnDestroy();
    }
}
