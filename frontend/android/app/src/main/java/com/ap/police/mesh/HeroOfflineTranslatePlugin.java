package com.ap.police.mesh;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.util.HashMap;
import java.util.Map;

/**
 * Native Android Google ML Kit on-device translation plugin (en <-> te <-> hi).
 * Language packs (~30 MB each) are downloaded once over Wi-Fi and then translate
 * arbitrary free-text messages 100% offline with zero cloud API calls.
 */
@CapacitorPlugin(name = "HeroOfflineTranslate")
public class HeroOfflineTranslatePlugin extends Plugin {
    private final Map<String, Translator> translatorCache = new HashMap<>();

    private String mapLangCode(String code) {
        if (code == null) return TranslateLanguage.ENGLISH;
        String lower = code.trim().toLowerCase();
        if (lower.startsWith("te")) return TranslateLanguage.TELUGU;
        if (lower.startsWith("hi")) return TranslateLanguage.HINDI;
        return TranslateLanguage.ENGLISH;
    }

    private Translator getOrCreateTranslator(String sourceCode, String targetCode) {
        String key = sourceCode + "->" + targetCode;
        Translator existing = translatorCache.get(key);
        if (existing != null) return existing;

        TranslatorOptions options = new TranslatorOptions.Builder()
            .setSourceLanguage(sourceCode)
            .setTargetLanguage(targetCode)
            .build();
        Translator created = Translation.getClient(options);
        translatorCache.put(key, created);
        return created;
    }

    @PluginMethod
    public void isModelDownloaded(PluginCall call) {
        String lang = mapLangCode(call.getString("lang", "te"));
        TranslateRemoteModel model = new TranslateRemoteModel.Builder(lang).build();
        RemoteModelManager.getInstance().isModelDownloaded(model)
            .addOnSuccessListener(downloaded -> {
                JSObject ret = new JSObject();
                ret.put("lang", lang);
                ret.put("downloaded", Boolean.TRUE.equals(downloaded));
                call.resolve(ret);
            })
            .addOnFailureListener(err -> call.reject("Failed to check ML Kit model: " + err.getMessage()));
    }

    @PluginMethod
    public void downloadModel(PluginCall call) {
        String lang = mapLangCode(call.getString("lang", "te"));
        TranslateRemoteModel model = new TranslateRemoteModel.Builder(lang).build();
        DownloadConditions conditions = new DownloadConditions.Builder().build();
        RemoteModelManager.getInstance().download(model, conditions)
            .addOnSuccessListener(unused -> {
                JSObject ret = new JSObject();
                ret.put("lang", lang);
                ret.put("downloaded", true);
                call.resolve(ret);
            })
            .addOnFailureListener(err -> call.reject("Failed to download offline model: " + err.getMessage()));
    }

    @PluginMethod
    public void translate(PluginCall call) {
        String text = call.getString("text", "");
        String source = mapLangCode(call.getString("sourceLang", "en"));
        String target = mapLangCode(call.getString("targetLang", "te"));

        if (text == null || text.trim().isEmpty()) {
            call.reject("Text is required for translation.");
            return;
        }
        if (source.equals(target)) {
            JSObject ret = new JSObject();
            ret.put("translatedText", text);
            ret.put("sourceLang", source);
            ret.put("targetLang", target);
            ret.put("engine", "passthrough");
            call.resolve(ret);
            return;
        }

        Translator translator = getOrCreateTranslator(source, target);
        DownloadConditions conditions = new DownloadConditions.Builder().build();
        translator.downloadModelIfNeeded(conditions)
            .addOnSuccessListener(unused -> translator.translate(text)
                .addOnSuccessListener(translated -> {
                    JSObject ret = new JSObject();
                    ret.put("translatedText", translated);
                    ret.put("sourceLang", source);
                    ret.put("targetLang", target);
                    ret.put("engine", "mlkit_on_device");
                    call.resolve(ret);
                })
                .addOnFailureListener(err -> call.reject("On-device translation failed: " + err.getMessage())))
            .addOnFailureListener(err -> call.reject("Offline language pack unavailable. Download once over Wi-Fi first: " + err.getMessage()));
    }

    @Override
    protected void handleOnDestroy() {
        for (Translator t : translatorCache.values()) {
            try {
                t.close();
            } catch (Exception ignored) {}
        }
        translatorCache.clear();
        super.handleOnDestroy();
    }
}
