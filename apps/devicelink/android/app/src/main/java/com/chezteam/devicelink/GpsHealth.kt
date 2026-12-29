package com.chezteam.devicelink

import android.content.Context
import android.location.Location
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject

/** Local, bounded diagnostics. No location coordinates are written to this log. */
object GpsHealth {
    private var started=0L
    private var lastFix=0L
    private var lastRestart=0L
    private var retries=0
    private var missing=false
    private var lastLog=0L
    private var blockedReason=""
    private fun prefs(c:Context)=c.getSharedPreferences("gps_health",Context.MODE_PRIVATE)
    @Synchronized fun record(c:Context,reason:String,extra:JSONObject=JSONObject()) {
        val p=prefs(c)
        val old=runCatching { JSONArray(p.getString("log","[]")) }.getOrElse { JSONArray() }
        val next=JSONArray()
        for(i in maxOf(0,old.length()-159) until old.length()) next.put(old.get(i))
        next.put(JSONObject().put("at",System.currentTimeMillis()).put("reason",reason).put("details",extra))
        p.edit().putString("log",next.toString()).putString("state",reason).commit()
    }
    fun summary(c:Context):JSONObject {
        val p=prefs(c)
        return JSONObject().put("state",p.getString("state","Sin diagnóstico"))
            .put("lastFixAt",p.getLong("fix_at",0)).put("log",JSONArray(p.getString("log","[]")))
    }
    fun describe(c:Context,foreground:Boolean,provider:Boolean)=JSONObject()
        .put("permission",LocationFeatures.permission(c)).put("foregroundLocationAllowed",foreground)
        .put("providerEnabled",provider)
    fun blocked(c:Context,reason:String?,details:JSONObject) {
        if(reason!=null && reason!=blockedReason) record(c,reason,details)
        blockedReason=reason ?: ""
    }
    fun display(c:Context):String {
        val p=prefs(c)
        val state=p.getString("state","Sin diagnóstico") ?: "Sin diagnóstico"
        val at=p.getLong("fix_at",0)
        val age=if(at>0) ((System.currentTimeMillis()-at).coerceAtLeast(0)/1000).toString()+" s" else "sin fix"
        return "$state · Último fix $age"
    }
    fun requested(c:Context,interval:Long,details:JSONObject) {
        if(interval<=0) {
            if(started!=0L) record(c,"Solicitud GPS finalizada",details)
            started=0;missing=false;retries=0;lastRestart=0
        } else if(started==0L) {
            started=SystemClock.elapsedRealtime();lastFix=0;lastRestart=0;retries=0;missing=false
            record(c,"Solicitud GPS iniciada",details.put("intervalMs",interval))
        }
    }
    fun rejected(c:Context,reason:String,l:Location) {
        val now=SystemClock.elapsedRealtime()
        if(now-lastLog<10000 && lastLog!=0L) return
        lastLog=now
        record(c,"Fix rechazado",JSONObject().put("reason",reason)
            .put("ageMs",(SystemClock.elapsedRealtimeNanos()-l.elapsedRealtimeNanos)/1_000_000)
            .put("accuracy",if(l.hasAccuracy() && l.accuracy.isFinite()) l.accuracy.toDouble() else JSONObject.NULL)
            .put("provider",l.provider ?: "unknown"))
    }
    fun fix(c:Context,l:Location) {
        val now=SystemClock.elapsedRealtime()
        lastFix=now;retries=0;lastRestart=0
        if(missing || now-lastLog>=30000) {
            prefs(c).edit().putLong("fix_at",l.time).apply()
            record(c,if(missing) "GPS recuperado" else "Fix válido",JSONObject()
                .put("measuredAt",l.time).put("ageMs",(SystemClock.elapsedRealtimeNanos()-l.elapsedRealtimeNanos)/1_000_000)
                .put("accuracy",if(l.hasAccuracy()) l.accuracy.toDouble() else JSONObject.NULL))
            lastLog=now
        }
        missing=false
    }
    /** Only called while an actual subscription is requested. */
    fun shouldRestart(c:Context,interval:Long,details:JSONObject):Boolean {
        if(started==0L || interval<=0) return false
        val now=SystemClock.elapsedRealtime()
        val age=now-(if(lastFix>0) lastFix else started)
        val limit=maxOf(60000L,interval*3)
        if(age<limit) return false
        if(!missing) { missing=true;record(c,"Sin fix GPS",details.put("elapsedMs",age)) }
        val backoff=minOf(300000L,30000L shl minOf(retries,3))
        if(lastRestart!=0L && now-lastRestart<backoff) return false
        lastRestart=now;retries=(retries+1).coerceAtMost(4)
        record(c,"Reintento de proveedor GPS",details.put("attempt",retries))
        return true
    }
}
