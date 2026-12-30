package com.chezteam.devicelink

import kotlin.math.*

/** Features computed from one 20 ms frame; samples never leave the recorder. */
object AcousticAnalysis {
    data class Frame(val dbfs:Double,val voiceLike:Boolean,val valid:Boolean)
    private val bands=doubleArrayOf(250.0,400.0,550.0,700.0,850.0,1000.0,1200.0,1450.0,1700.0,2000.0,2300.0,2700.0,3100.0,3500.0)
    private val coeff=bands.map { 2*cos(2*PI*it/16000) }
    private val window320=DoubleArray(320) { 0.5-0.5*cos(2*PI*it/319) }
    fun frame(samples:ShortArray,n:Int):Frame {
        if(n<160 || n>samples.size) return Frame(-120.0,false,false)
        var energy=0.0;var mean=0.0
        for(i in 0 until n) mean+=samples[i]/32768.0
        mean/=n
        for(i in 0 until n) { val x=samples[i]/32768.0-mean;energy+=x*x }
        if(energy<1e-12) return Frame(-120.0,false,false)
        val db=(20*log10(sqrt(energy/n))).coerceAtLeast(-120.0)
        // Hann-windowed band energy rejects narrow pure tones. Broadband noise may still resemble voice.
        val window=if(n==320) window320 else DoubleArray(n) { 0.5-0.5*cos(2*PI*it/(n-1)) }
        val powers=DoubleArray(coeff.size)
        for(b in coeff.indices) {
            var s1=0.0;var s2=0.0
            for(i in 0 until n) {
                val x=(samples[i]/32768.0-mean)*window[i]
                val s=x+coeff[b]*s1-s2;s2=s1;s1=s
            }
            powers[b]=(s1*s1+s2*s2-coeff[b]*s1*s2).coerceAtLeast(0.0)
        }
        val total=powers.sum()
        if(total<1e-12) return Frame(db,false,true)
        val peak=powers.maxOrNull()!!/total
        val effective=total*total/powers.sumOf { it*it }.coerceAtLeast(1e-20)
        var periodicity=0.0
        for(lag in 40..minOf(200,n/2) step 4) {
            var xy=0.0;var xx=0.0;var yy=0.0
            for(i in lag until n step 2) {
                val x=samples[i]/32768.0-mean;val y=samples[i-lag]/32768.0-mean
                xy+=x*y;xx+=x*x;yy+=y*y
            }
            if(xx*yy>1e-20) periodicity=maxOf(periodicity,xy/sqrt(xx*yy))
        }
        return Frame(db,peak<0.62 && effective>=2.0 && periodicity>=0.38,true)
    }
    /** Legacy level gate, used only for ambient thresholds. */
    class Gate {
        private var since=0L;private var last=0L;private var latched=false
        fun reset() { since=0;last=0;latched=false }
        fun update(kind:String,frame:Frame,now:Long,threshold:Double,hysteresis:Double,durationMs:Long):Boolean {
            if(!frame.valid || (last!=0L && (now<=last || now-last>1500))) { reset();return false }
            last=now
            val below=kind=="ambient_below"
            if(if(below) frame.dbfs>=threshold+hysteresis else frame.dbfs<=threshold-hysteresis) { latched=false;since=0 }
            val condition=if(below) frame.dbfs<=threshold else frame.dbfs>=threshold
            if(!condition) { since=0;return false }
            if(since==0L) since=now
            if(now-since<durationMs || latched) return false
            latched=true;return true
        }
    }
}
