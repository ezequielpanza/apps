package com.chezteam.devicelink

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import org.json.JSONObject
import java.time.Instant
import java.util.ArrayDeque
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Text-to-speech is deliberately output-only: it never opens or requests the microphone. */
object VoiceOutput : TextToSpeech.OnInitListener {
    private data class Request(val commandId: String?, val text: String, val utteranceId: String)
    data class VoiceChoice(val name: String, val languageTag: String, val label: String)
    data class VoiceCatalog(val languages: List<Pair<String, String>>, val selectedLanguageTag: String, val selectedVoiceName: String?, val rate: Float)
    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pending = ArrayDeque<Request>()
    private val active = ConcurrentHashMap<String, Request>()
    private val catalogCallbacks = mutableListOf<(VoiceCatalog) -> Unit>()
    private var app: Context? = null
    private var engine: TextToSpeech? = null
    private var ready = false
    private var failed = false

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(EventSender.PREFS, Context.MODE_PRIVATE)
    private fun storedRate(context: Context) = prefs(context).getFloat("voice_rate", 1.0f).coerceIn(0.5f, 2.0f)
    private fun savedLocale(context: Context) = prefs(context).getString("voice_locale", null)
    private fun savedVoice(context: Context) = prefs(context).getString("voice_name", null)

    fun loadCatalog(context: Context, callback: (VoiceCatalog) -> Unit) {
        synchronized(lock) {
            app = context.applicationContext
            if (engine == null) engine = TextToSpeech(app, this)
            if (ready) {
                val catalog = catalogLocked()
                mainHandler.post { callback(catalog) }
            } else if (failed) {
                mainHandler.post { callback(VoiceCatalog(emptyList(), "", null, storedRate(context))) }
            } else catalogCallbacks.add(callback)
        }
    }

    fun choicesForLanguage(languageTag: String): List<VoiceChoice> = synchronized(lock) {
        (engine?.voices ?: emptySet()).filter { it.locale.toLanguageTag() == languageTag }
            .sortedBy { it.name }.map { voice -> VoiceChoice(voice.name, languageTag, voice.name) }
    }

    fun saveSelection(context: Context, languageTag: String, voiceName: String?) {
        prefs(context).edit().putString("voice_locale", languageTag).apply {
            if (voiceName == null) remove("voice_name") else putString("voice_name", voiceName)
        }.apply()
        synchronized(lock) { if (ready) applySettingsLocked() }
    }

    fun saveRate(context: Context, rate: Float) {
        prefs(context).edit().putFloat("voice_rate", rate.coerceIn(0.5f, 2.0f)).apply()
        synchronized(lock) { engine?.setSpeechRate(storedRate(context)) }
    }

    fun speakRemote(context: Context, commandId: String, text: String) {
        val now = Instant.now().toString()
        AppLog.append(context, "Voz: comando recibido")
        report(context, commandId, "received", now)
        when {
            !LocationFeatures.enabled(context, "voice") -> {
                AppLog.append(context, "Voz: audio no reproducido (desactivado)")
                report(context, commandId, "not_played", Instant.now().toString(), "voice_disabled")
            }
            LocationFeatures.enabled(context, "voice_silent") -> {
                AppLog.append(context, "Voz: audio silenciado")
                report(context, commandId, "muted", Instant.now().toString())
            }
            else -> enqueue(context, Request(commandId, text, "tts_${UUID.randomUUID()}"))
        }
    }

    fun speakLocal(context: Context, text: String): String = when {
        !LocationFeatures.enabled(context, "voice") -> "Activá “Leer frases recibidas” para probar la voz"
        LocationFeatures.enabled(context, "voice_silent") -> "La voz está silenciada"
        else -> {
            enqueue(context, Request(null, text, "tts_${UUID.randomUUID()}"))
            "Prueba enviada al sintetizador"
        }
    }

    private fun enqueue(context: Context, request: Request) {
        synchronized(lock) {
            app = context.applicationContext
            if (engine == null) engine = TextToSpeech(app, this)
            if (failed) {
                finish(request, "error", "tts_initialization_failed")
                return
            }
            pending.addLast(request)
            if (ready) drainLocked()
        }
    }

    override fun onInit(status: Int) {
        synchronized(lock) {
            ready = status == TextToSpeech.SUCCESS
            failed = !ready
            if (!ready) {
                while (pending.isNotEmpty()) finish(pending.removeFirst(), "error", "tts_initialization_failed")
                return
            }
            engine?.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).build())
            applySettingsLocked()
            engine?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String) { active[utteranceId]?.let { finish(it, "started") } }
                override fun onDone(utteranceId: String) { active.remove(utteranceId)?.let { finish(it, "played") } }
                @Deprecated("Deprecated in Java") override fun onError(utteranceId: String) { active.remove(utteranceId)?.let { finish(it, "error", "tts_error") } }
                override fun onError(utteranceId: String, errorCode: Int) { active.remove(utteranceId)?.let { finish(it, "error", "tts_error_$errorCode") } }
            })
            drainLocked()
            val catalog = catalogLocked()
            val callbacks = catalogCallbacks.toList()
            catalogCallbacks.clear()
            mainHandler.post { callbacks.forEach { it(catalog) } }
        }
    }

    private fun applySettingsLocked() {
        val context = app ?: return
        val tts = engine ?: return
        val localeTag = savedLocale(context)
        val requestedName = savedVoice(context)
        val usable = (tts.voices ?: emptySet()).filter { !NetworkGate.wifiOnly(context) || !it.isNetworkConnectionRequired }
        val selected = usable.firstOrNull { it.name == requestedName && (localeTag == null || it.locale.toLanguageTag() == localeTag) }
            ?: usable.firstOrNull { localeTag != null && it.locale.toLanguageTag() == localeTag }
            ?: if (NetworkGate.wifiOnly(context)) usable.firstOrNull { it.locale.language == Locale.getDefault().language } ?: usable.firstOrNull() else null
        if (selected != null) tts.voice = selected
        else if (tts.setLanguage(Locale.getDefault()) in setOf(TextToSpeech.LANG_MISSING_DATA, TextToSpeech.LANG_NOT_SUPPORTED)) tts.setLanguage(Locale.US)
        tts.setSpeechRate(storedRate(context))
    }

    private fun catalogLocked(): VoiceCatalog {
        val context = app ?: return VoiceCatalog(emptyList(), "", null, 1.0f)
        val default = engine?.defaultVoice
        val selectedLanguage = savedLocale(context) ?: default?.locale?.toLanguageTag().orEmpty()
        val selectedVoice = savedVoice(context) ?: default?.name
        val languages = (engine?.voices ?: emptySet()).map { it.locale }.distinctBy { it.toLanguageTag() }
            .sortedBy { it.getDisplayName(Locale.getDefault()) }
            .map { it.toLanguageTag() to it.getDisplayName(Locale.getDefault()) }
        return VoiceCatalog(languages, selectedLanguage, selectedVoice, storedRate(context))
    }

    private fun drainLocked() {
        while (pending.isNotEmpty()) {
            val request = pending.removeFirst()
            val context = app
            if (context != null && NetworkGate.wifiOnly(context)) {
                applySettingsLocked()
                if (engine?.voice?.isNetworkConnectionRequired != false) {
                    finish(request, "error", "offline_voice_unavailable")
                    continue
                }
            }
            active[request.utteranceId] = request
            val result = engine?.speak(request.text, TextToSpeech.QUEUE_ADD, Bundle(), request.utteranceId) ?: TextToSpeech.ERROR
            if (result == TextToSpeech.ERROR) {
                active.remove(request.utteranceId)
                finish(request, "error", "tts_queue_error")
            }
        }
    }

    private fun finish(request: Request, phase: String, reason: String? = null) {
        val context = app ?: return
        when (phase) {
            "started" -> AppLog.append(context, "Voz: audio iniciado")
            "played" -> AppLog.append(context, "Voz: audio reproducido")
            "error" -> AppLog.append(context, "Voz: no se pudo reproducir")
        }
        request.commandId?.let { report(context, it, phase, Instant.now().toString(), reason) }
    }

    private fun report(context: Context, commandId: String, phase: String, at: String, reason: String? = null) {
        EventSender.queueResponse(context, commandId, JSONObject().put("phase", phase).put("at", at).apply { if (reason != null) put("reason", reason) })
    }

    fun shutdown() = synchronized(lock) {
        pending.clear(); active.clear()
        engine?.stop(); engine?.shutdown(); engine = null
        ready = false; failed = false
    }
}
