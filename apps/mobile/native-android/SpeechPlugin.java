package com.biomotor.sportsfitness;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Set;

// The voice and the listener of the phone for the platform pages (Android's web view has neither of its own).
// JavaScript: games/native-voice.js. Methods: voices, speak, stop, voiceSettings, listen, endListen, abortListen
// Events: ttsStart {id}, ttsEnd {id, ok}, sr {id, type: start | speech | speechend | partial | final | error | end, texts, error}
@CapacitorPlugin(name = "BmSpeech", permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) })
public class SpeechPlugin extends Plugin {

    private final Handler ui = new Handler(Looper.getMainLooper());
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean ttsFailed = false;
    private final ArrayList<Runnable> waiting = new ArrayList<>();
    private SpeechRecognizer sr;
    private int srId = -1;

    // ---- voice ----
    private void withTts(Runnable r) {
        ui.post(() -> {
            if (ttsReady || ttsFailed) { r.run(); return; }
            waiting.add(r);
            if (tts != null) return;
            tts = new TextToSpeech(getContext(), status -> ui.post(() -> {
                ttsReady = status == TextToSpeech.SUCCESS;
                ttsFailed = !ttsReady;
                if (ttsReady) {
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { ttsEvent("ttsStart", id, true); }
                        @Override public void onDone(String id) { ttsEvent("ttsEnd", id, true); }
                        @Override public void onError(String id) { ttsEvent("ttsEnd", id, false); }
                    });
                }
                ArrayList<Runnable> list = new ArrayList<>(waiting);
                waiting.clear();
                for (Runnable x : list) x.run();
            }));
        });
    }

    private void ttsEvent(String name, String id, boolean ok) {
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("ok", ok);
        notifyListeners(name, o);
    }

    @PluginMethod
    public void voices(PluginCall call) {
        withTts(() -> {
            JSArray list = new JSArray();
            try {
                if (ttsReady && tts.getVoices() != null) {
                    Voice def = tts.getDefaultVoice();
                    for (Voice v : tts.getVoices()) {
                        Set<String> f = v.getFeatures();
                        if (f != null && f.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                        JSObject o = new JSObject();
                        o.put("name", v.getName());
                        o.put("lang", v.getLocale().toLanguageTag());
                        o.put("quality", v.getQuality());
                        o.put("local", !v.isNetworkConnectionRequired());
                        o.put("def", def != null && def.getName().equals(v.getName()));
                        list.put(o);
                    }
                }
            } catch (Exception e) {
                // some phones have a broken voice list: speak() still works with the language alone
            }
            JSObject r = new JSObject();
            r.put("ok", ttsReady);
            r.put("voices", list);
            r.put("listen", SpeechRecognizer.isRecognitionAvailable(getContext()));
            call.resolve(r);
        });
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        String id = call.getString("id", "0");
        String lang = call.getString("lang", "en-IN");
        String name = call.getString("voice", "");
        float rate = call.getFloat("rate", 1f);
        withTts(() -> {
            boolean ok = false;
            try {
                if (ttsReady) {
                    int q = tts.setLanguage(Locale.forLanguageTag(lang));
                    boolean has = q != TextToSpeech.LANG_MISSING_DATA && q != TextToSpeech.LANG_NOT_SUPPORTED;
                    if (name != null && !name.isEmpty() && tts.getVoices() != null) {
                        for (Voice v : tts.getVoices()) {
                            if (v.getName().equals(name)) { has = tts.setVoice(v) == TextToSpeech.SUCCESS || has; break; }
                        }
                    }
                    tts.setSpeechRate(rate);
                    ok = has && tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS;
                }
            } catch (Exception e) {
                ok = false;
            }
            if (!ok) ttsEvent("ttsEnd", id, false);
            JSObject r = new JSObject();
            r.put("ok", ok);
            call.resolve(r);
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        ui.post(() -> {
            try { if (tts != null) tts.stop(); } catch (Exception e) { /* ignore */ }
            call.resolve();
        });
    }

    // the phone's own page where more voices (Marathi, Tamil, ...) can be added
    @PluginMethod
    public void voiceSettings(PluginCall call) {
        String[] actions = { "com.android.settings.TTS_SETTINGS", android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS };
        for (String a : actions) {
            try {
                Intent i = new Intent(a);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
                return;
            } catch (Exception e) {
                // try the next one
            }
        }
        call.reject("no settings page");
    }

    // ---- listener ----
    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micAnswer");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void micAnswer(PluginCall call) {
        if (call == null) return;
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else {
            int id = call.getInt("id", 0);
            srEvent(id, "error", null, "not-allowed");
            srEvent(id, "end", null, null);
            call.resolve();
        }
    }

    private void srEvent(int id, String type, ArrayList<String> texts, String error) {
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("type", type);
        if (texts != null) {
            JSArray a = new JSArray();
            for (String t : texts) a.put(t);
            o.put("texts", a);
        }
        if (error != null) o.put("error", error);
        notifyListeners("sr", o);
    }

    private void drop() {
        try { if (sr != null) sr.destroy(); } catch (Exception e) { /* ignore */ }
        sr = null;
    }

    private void begin(PluginCall call) {
        final int id = call.getInt("id", 0);
        final String lang = call.getString("lang", "en-IN");
        final int max = call.getInt("max", 8);
        ui.post(() -> {
            drop();
            srId = id;
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                srEvent(id, "error", null, "not-allowed");
                srEvent(id, "end", null, null);
                call.resolve();
                return;
            }
            try {
                sr = SpeechRecognizer.createSpeechRecognizer(getContext());
                sr.setRecognitionListener(new RecognitionListener() {
                    private boolean over = false;
                    private ArrayList<String> texts(Bundle b) { return b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); }
                    private void end() { if (over) return; over = true; srEvent(id, "end", null, null); if (srId == id) drop(); }
                    @Override public void onReadyForSpeech(Bundle b) { srEvent(id, "start", null, null); }
                    @Override public void onBeginningOfSpeech() { srEvent(id, "speech", null, null); }
                    @Override public void onRmsChanged(float v) { }
                    @Override public void onBufferReceived(byte[] b) { }
                    @Override public void onEndOfSpeech() { srEvent(id, "speechend", null, null); }
                    @Override public void onEvent(int t, Bundle b) { }
                    @Override public void onPartialResults(Bundle b) {
                        ArrayList<String> t = texts(b);
                        if (!over && t != null && !t.isEmpty() && !t.get(0).trim().isEmpty()) srEvent(id, "partial", t, null);
                    }
                    @Override public void onResults(Bundle b) {
                        ArrayList<String> t = texts(b);
                        if (!over && t != null && !t.isEmpty()) srEvent(id, "final", t, null);
                        end();
                    }
                    @Override public void onError(int e) {
                        if (over) return;
                        String s;
                        switch (e) {
                            case 9: s = "not-allowed"; break;               // ERROR_INSUFFICIENT_PERMISSIONS
                            case 12: case 13: s = "language-not-supported"; break;   // ERROR_LANGUAGE_NOT_SUPPORTED, ERROR_LANGUAGE_UNAVAILABLE
                            case 1: case 2: s = "network"; break;           // ERROR_NETWORK_TIMEOUT, ERROR_NETWORK
                            case 6: case 7: s = "no-speech"; break;         // ERROR_SPEECH_TIMEOUT, ERROR_NO_MATCH
                            default: s = "aborted";                          // busy, client, server: the page simply starts again
                        }
                        srEvent(id, "error", null, s);
                        end();
                    }
                });
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, max);
                i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
                sr.startListening(i);
            } catch (Exception e) {
                srEvent(id, "error", null, "aborted");
                srEvent(id, "end", null, null);
                drop();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void endListen(PluginCall call) {
        final int id = call.getInt("id", 0);
        ui.post(() -> {
            try { if (sr != null && srId == id) sr.stopListening(); } catch (Exception e) { /* ignore */ }
            call.resolve();
        });
    }

    @PluginMethod
    public void abortListen(PluginCall call) {
        final int id = call.getInt("id", 0);
        ui.post(() -> {
            if (sr != null && srId == id) {
                try { sr.cancel(); } catch (Exception e) { /* ignore */ }
                drop();
                srEvent(id, "end", null, null);
            }
            call.resolve();
        });
    }

    // leaving the app: be quiet and stop listening
    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        ui.post(() -> {
            try { if (tts != null) tts.stop(); } catch (Exception e) { /* ignore */ }
            if (sr != null) { int id = srId; try { sr.cancel(); } catch (Exception e) { /* ignore */ } drop(); srEvent(id, "end", null, null); }
        });
    }

    @Override
    protected void handleOnDestroy() {
        drop();
        try { if (tts != null) tts.shutdown(); } catch (Exception e) { /* ignore */ }
        tts = null;
        ttsReady = false;
        super.handleOnDestroy();
    }
}
