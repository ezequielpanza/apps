package com.chezteam.devicelink

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.AudioFocusRequest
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
    private data class Request(val commandId: String?, val text: String, val utteranceId: String,
        val expiresAt:Long=Long.MAX_VALUE,val callback:((String,String?)->Unit)?=null)
    data class VoiceChoice(val name: String, val languageTag: String, val label: String)
    data class VoiceCatalog(val languages: List<Pair<String, String>>, val selectedLanguageTag: String, val selectedVoiceName: String?, val rate: Float)
    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pending = ArrayDeque<Request>()
    private val active = ConcurrentHashMap<String, Request>()
    private val focus=ConcurrentHashMap<String,AudioFocusRequest>()
    private val timeouts=ConcurrentHashMap<String,Runnable>()
    private val startedIds=ConcurrentHashMap.newKeySet<String>()
    fun busy():Boolean = synchronized(lock) { pending.isNotEmpty() || active.isNotEmpty() }
    fun hasPendingLocal():Boolean = synchronized(lock) { pending.any { it.callback!=null } || active.values.any { it.callback!=null } }
    private fun stopActive(reason:String) {
        val requests=active.values.toList()
        active.clear();engine?.stop()
        requests.forEach { finish(it,"error",reason) }
    }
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

    /** Conditional announcements require an installed offline voice and never fall back to network synthesis. */
    fun speakLocal(context:Context,text:String,occurrenceId:String,expiresAt:Long,done:(String,String?)->Unit) {
        val request=Request(null,text,"local_$occurrenceId",expiresAt,done)
        when {
            System.currentTimeMillis()>expiresAt -> { app=context.applicationContext;finish(request,"expired","expired") }
            text.isBlank() || text.length>500 -> { app=context.applicationContext;finish(request,"error","invalid_text") }
            !LocationFeatures.enabled(context,"voice") -> { app=context.applicationContext;finish(request,"error","voice_disabled") }
            LocationFeatures.enabled(context,"voice_silent") -> { app=context.applicationContext;finish(request,"muted","voice_silent") }
            else -> enqueue(context,request)
        }
    }
    private fun offlineVoice(context:Context):Voice? {
        val tts=engine ?: return null
        val locale=savedLocale(context) ?: Locale.getDefault().toLanguageTag()
        val choices=(tts.voices ?: emptySet()).filter {
            !it.isNetworkConnectionRequired && !(it.features ?: emptySet()).contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
        }
        return choices.firstOrNull { it.name==savedVoice(context) && it.locale.toLanguageTag()==locale }
            ?: choices.firstOrNull { it.locale.toLanguageTag()==locale }
            ?: choices.firstOrNull { it.locale.language==Locale.forLanguageTag(locale).language }
    }
    private fun acquireFocus(context:Context,id:String):Boolean {
        val audio=context.getSystemService(AudioManager::class.java)
        val req=AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setOnAudioFocusChangeListener { change ->
                if(change==AudioManager.AUDIOFOCUS_LOSS || change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                    synchronized(lock) {
                        if(active.containsKey(id)) {
                            stopActive("audio_focus_lost")
                        }
                    }
                }
            }.build()
        if(runCatching { audio.requestAudioFocus(req) }.getOrDefault(AudioManager.AUDIOFOCUS_REQUEST_FAILED)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
        focus[id]=req;return true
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
            if(request.callback!=null) {
                val timeout=Runnable {
                    synchronized(lock) {
                        if(pending.remove(request)) finish(request,"expired","tts_initialization_timeout")
                        else if(active.containsKey(request.utteranceId) && request.utteranceId !in startedIds) {
                            active.remove(request.utteranceId)
                            stopActive("tts_interrupted")
                            finish(request,"expired","expired")
                        }
                    }
                }
                timeouts[request.utteranceId]=timeout
                mainHandler.postDelayed(timeout,(request.expiresAt-System.currentTimeMillis()).coerceAtLeast(1))
            }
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
                override fun onStart(utteranceId: String) {
                    val r=active[utteranceId] ?: return
                    if(r.callback!=null && System.currentTimeMillis()>r.expiresAt) {
                        active.remove(utteranceId)
                        stopActive("tts_interrupted");finish(r,"expired","expired")
                    } else { startedIds.add(utteranceId);finish(r,"started") }
                }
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
            if(request.callback!=null && context!=null) {
                if(System.currentTimeMillis()>request.expiresAt) { finish(request,"expired","expired");continue }
                if(!LocationFeatures.enabled(context,"voice") || LocationFeatures.enabled(context,"voice_silent")) {
                    finish(request,"muted","voice_disabled_or_silent");continue
                }
                val voice=offlineVoice(context)
                if(voice==null || engine?.setVoice(voice)!=TextToSpeech.SUCCESS) {
                    finish(request,"error","offline_voice_unavailable");continue
                }
                if(!acquireFocus(context,request.utteranceId)) { finish(request,"error","audio_focus_denied");continue }
            } else if(context!=null) applySettingsLocked()
            if (context != null && request.callback==null && NetworkGate.wifiOnly(context)) {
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
        if(phase!="started") {
            startedIds.remove(request.utteranceId)
            timeouts.remove(request.utteranceId)?.let { mainHandler.removeCallbacks(it) }
            focus.remove(request.utteranceId)?.let { runCatching { context.getSystemService(AudioManager::class.java).abandonAudioFocusRequest(it) } }
            request.callback?.let { runCatching { it(phase,reason) } }
        }
        request.commandId?.let { report(context, it, phase, Instant.now().toString(), reason) }
    }

    private fun report(context: Context, commandId: String, phase: String, at: String, reason: String? = null) {
        EventSender.queueResponse(context, commandId, JSONObject().put("phase", phase).put("at", at).apply { if (reason != null) put("reason", reason) })
    }

    fun shutdown() = synchronized(lock) {
        pending.clear(); active.clear();startedIds.clear()
        timeouts.values.forEach { mainHandler.removeCallbacks(it) };timeouts.clear()
        app?.getSystemService(AudioManager::class.java)?.let { audio -> focus.values.forEach { audio.abandonAudioFocusRequest(it) } };focus.clear()
        engine?.stop(); engine?.shutdown(); engine = null
        ready = false; failed = false
    }
}
