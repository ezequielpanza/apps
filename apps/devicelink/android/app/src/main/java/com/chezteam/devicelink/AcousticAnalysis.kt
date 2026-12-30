package com.chezteam.devicelink

import kotlin.math.*

/** Frame features only. No samples are persisted or exposed to callers. */
object AcousticAnalysis {
    data class Frame(val dbfs:Double,val voiceLike:Boolean,val valid:Boolean)
    fun frame(samples:ShortArray,n:Int):Frame {
        if(n<2 || n>samples.size) return Frame(-120.0,false,false)
        var energy=0.0;var diff=0.0;var crossings=0
        for(i in 0 until n) {
            val x=samples[i].toDouble()/32768.0
            energy+=x*x
            if(i>0) {
                val prev=samples[i-1].toDouble()/32768.0
                diff+=(x-prev)*(x-prev)
                if((x>=0)!=(prev>=0)) crossings++
            }
        }
        // Digital zero can mean Android silenced the client. Do not classify it as quiet.
        if(energy<=0) return Frame(-120.0,false,false)
        val db=20*log10(sqrt(energy/n)).coerceAtLeast(-120.0)
        val z=crossings.toDouble()/(n-1)
        val ratio=diff/energy
        // A conservative spectral proxy, not speech recognition or human presence detection.
        return Frame(db,z in 0.015..0.30 && ratio in 0.015..1.5,true)
    }
    class Gate {
        private var since=0L
        private var last=0L
        private var latched=false
        private var heard=false
        private var voiceSince=0L
        fun reset() { since=0;last=0;latched=false;heard=false;voiceSince=0 }
        fun update(kind:String,frame:Frame,now:Long,threshold:Double,hysteresis:Double,durationMs:Long):Boolean {
            if(!frame.valid || (last!=0L && (now<=last || now-last>1500))) { reset();return false }
            last=now
            val vocal=frame.voiceLike && frame.dbfs>=threshold
            val below=kind=="ambient_below"
            val voice=kind=="voice_started" || kind=="voice_ended"
            val condition=when(kind) {
                "ambient_above" -> frame.dbfs>=threshold
                "ambient_below" -> frame.dbfs<=threshold
                "voice_started" -> vocal
                "voice_ended" -> heard && !vocal && (!frame.voiceLike || frame.dbfs<threshold-hysteresis)
                else -> false
            }
            val release=when {
                below -> frame.dbfs>=threshold+hysteresis
                kind=="ambient_above" -> frame.dbfs<=threshold-hysteresis
                kind=="voice_started" -> !frame.voiceLike || frame.dbfs<threshold-hysteresis
                else -> vocal
            }
            if(release) { latched=false;since=0 }
            if(voice && vocal) {
                if(voiceSince==0L) voiceSince=now
                if(now-voiceSince>=300) heard=true
            } else voiceSince=0
            if(!condition) { since=0;return false }
            if(since==0L) since=now
            if(now-since<durationMs || latched) return false
            latched=true
            if(kind=="voice_ended") heard=false
            return true
        }
    }
}
