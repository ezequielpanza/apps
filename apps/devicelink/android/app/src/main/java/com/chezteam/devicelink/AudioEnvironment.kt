package com.chezteam.devicelink

import android.content.Context
import android.media.AudioManager
import org.json.JSONArray
import org.json.JSONObject

/** Public stream APIs only. Observe at the existing five-second service cadence. */
object AudioEnvironment {
    private val streams=linkedMapOf("volume_media" to AudioManager.STREAM_MUSIC,
        "volume_ring" to AudioManager.STREAM_RING,"volume_call" to AudioManager.STREAM_VOICE_CALL,
        "volume_alarm" to AudioManager.STREAM_ALARM)
    val volumeKeys=streams.keys
    val acousticKeys=setOf("ambient_above","ambient_below","voice_started","voice_ended")
    val keys=volumeKeys+acousticKeys
    private val previous=mutableMapOf<String,String>()
    fun levels(c:Context):JSONObject {
        val am=c.getSystemService(AudioManager::class.java)
        return JSONObject().apply {
            for((key,stream) in streams) {
                val value=runCatching {
                    val min=if(android.os.Build.VERSION.SDK_INT>=28) am.getStreamMinVolume(stream) else 0
                    val max=am.getStreamMaxVolume(stream)
                    val level=am.getStreamVolume(stream)
                    JSONObject().put("available",true).put("level",level).put("min",min).put("max",max)
                        .put("muted",am.isStreamMute(stream))
                        .put("percent",if(max>min) (100.0*(level-min)/(max-min)).coerceIn(0.0,100.0) else JSONObject.NULL)
                }.getOrElse { JSONObject().put("available",false) }
                put(key,value)
            }
        }
    }
    fun status(c:Context)=JSONObject().put("streams",levels(c)).put("capture",AcousticSessionService.state)
        .put("microphone",AcousticInput.status(c)).put("voiceDiagnostics",VoiceActivity.diagnostic(c))
        .put("phraseRecognitionSupported",false).put("conversationSupported",false)
    fun observeVolumes(c:Context) {
        val active=volumeKeys.filter { TravelEvents.enabled(c,it) }
        if(active.isEmpty()) { previous.clear();return }
        val levels=levels(c)
        for(key in volumeKeys) {
            if(!TravelEvents.enabled(c,key)) { previous.remove(key);continue }
            val v=levels.getJSONObject(key)
            if(!v.optBoolean("available")) { previous.remove(key);continue }
            val signature="${v.optInt("level")}:${v.optBoolean("muted")}"
            val old=previous.put(key,signature) ?: continue
            if(old!=signature) {
                val oldMute=old.substringAfter(":").toBoolean()
                val detail=if(oldMute!=v.optBoolean("muted")) if(v.optBoolean("muted")) "mute" else "unmute" else "level"
                DeviceSignals.recordTransition(c,key,detail,System.currentTimeMillis(),
                    JSONObject().put("stream",key).put("previous",old).put("volume",v))
            }
        }
    }
    fun stop() { previous.clear() }
}
