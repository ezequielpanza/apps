package com.chezteam.devicelink

import android.content.Context
import kotlin.math.*

/** Estimated acoustic activity only. No speech recognition or stored samples. */
object VoiceActivity {
    data class Timing(val onsetMs:Long=250,val offsetMs:Long=800,val gapMs:Long=120)
    private fun prefs(c:Context)=c.getSharedPreferences("acoustic_local",Context.MODE_PRIVATE)
    fun timing(c:Context)=Timing(prefs(c).getLong("on",250),prefs(c).getLong("off",800))
    fun saveTiming(c:Context,on:Long,off:Long) {
        require(on in 100..2000 && off in 300..5000)
        prefs(c).edit().putLong("on",on).putLong("off",off).commit()
    }
    enum class Edge { START, END }
    class Detector(private val timing:Timing) {
        private var last:Long?=null
        private var first:Long?=null
        private var vocalAt:Long?=null
        private var quietAt:Long?=null
        var speaking=false;private set
        fun reset() { last=null;first=null;vocalAt=null;quietAt=null;speaking=false }
        fun update(frame:AcousticAnalysis.Frame,now:Long,threshold:Double,hysteresis:Double):Edge? {
            if(!frame.valid || (last!=null && (now<=last!! || now-last!!>150))) { reset();if(!frame.valid)return null }
            last=now
            val strong=frame.voiceLike && frame.dbfs>=threshold
            val continuing=frame.voiceLike && frame.dbfs>=threshold-hysteresis
            if(!speaking) {
                if(strong) {
                    if(first==null) first=now
                    vocalAt=now
                    if(now-first!!>=timing.onsetMs) {
                        speaking=true;quietAt=null;first=null;return Edge.START
                    }
                } else if(vocalAt==null || now-vocalAt!!>timing.gapMs) { first=null;vocalAt=null }
            } else {
                if(continuing) quietAt=null
                else {
                    if(quietAt==null) quietAt=now
                    if(now-quietAt!!>=timing.offsetMs) {
                        speaking=false;quietAt=null;first=null;vocalAt=null;return Edge.END
                    }
                }
            }
            return null
        }
    }
    fun measured(c:Context,edge:Edge,at:Long,db:Double) {
        val k=if(edge==Edge.START) "start" else "end"
        prefs(c).edit().putLong(k+"_at",at).putString(k+"_db",String.format(java.util.Locale.US,"%.1f",db)).apply()
    }
    fun ack(c:Context,kind:String,at:Long) {
        val k=if(kind=="voice_started") "start" else if(kind=="voice_ended") "end" else return
        prefs(c).edit().putLong(k+"_ack",at).apply()
    }
    fun diagnostic(c:Context):org.json.JSONObject {
        val p=prefs(c)
        return org.json.JSONObject().apply {
            for(k in listOf("start","end")) put(k,org.json.JSONObject().put("measuredAt",p.getLong(k+"_at",0))
                .put("dbfs",p.getString(k+"_db",null) ?: org.json.JSONObject.NULL)
                .put("cloudAckAt",p.getLong(k+"_ack",0)))
            put("pending",TravelEvents.pending(c));put("state",AcousticInput.state)
            put("dbfs",AcousticInput.dbfs?.let { it as Any } ?: org.json.JSONObject.NULL)
        }
    }
}
