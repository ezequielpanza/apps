package com.chezteam.devicelink

import android.content.Context
import android.location.Location
import android.os.SystemClock

/** Local opt-in only. Evidence is based on fresh measured speeds, never on silence. */
object TripAutomation {
    data class Config(val startKmh: Double=5.0, val startSeconds: Long=60,
                      val stopKmh: Double=1.0, val stopSeconds: Long=60) {
        fun valid() = startKmh in 2.0..150.0 && stopKmh in 0.1..100.0 &&
            stopKmh < startKmh && startSeconds in 10..600 && stopSeconds in 30..86400
    }
    @Volatile var locationForegroundAllowed=false
    private fun prefs(c: Context) = c.getSharedPreferences("trip_automation",Context.MODE_PRIVATE)
    fun armed(c: Context) = prefs(c).getBoolean("armed",false)
    private fun storedConfig(c: Context): Config = prefs(c).let {
        Config(it.getFloat("start_kmh",5f).toDouble(),it.getLong("start_seconds",60),
            it.getFloat("stop_kmh",1f).toDouble(),it.getLong("stop_seconds",60))
    }
    /**
     * In 0.3.31 an in-progress stop-mode trip kept a snapshot. Preserve its
     * thresholds on upgrade, and retain the previous defaults privately if different.
     * No trip, consent or deadline is changed by this migration.
     */
    fun config(c: Context): Config {
        val p=prefs(c)
        if(!p.getBoolean("defaults_v33",false)) {
            val open=RouteTracker.routes(c).any { it.state!="ended" }
            synchronized(this) {
                if(!p.getBoolean("defaults_v33",false)) {
                    val e=p.edit().putBoolean("defaults_v33",true)
                    if(open && !p.contains("start_seconds")) e.putLong("start_seconds",30)
                    if(open && !p.contains("stop_seconds")) e.putLong("stop_seconds",600)
                    e.commit()
                }
            }
        }
        if(!p.getBoolean("shared_stop_v32",false)) {
            val active=RouteTracker.routes(c).firstOrNull { it.state=="active" && it.endMode=="stop" }
                ?: RouteTracker.routes(c).firstOrNull { it.state=="paused" && it.endMode=="stop" }
            synchronized(this) {
            if(!p.getBoolean("shared_stop_v32",false)) {
            val old=storedConfig(c)
            val next=active?.let { old.copy(stopKmh=it.stopKmh,stopSeconds=it.stopSeconds) }
                ?.takeIf { it.valid() } ?: old
            val edit=p.edit().putBoolean("shared_stop_v32",true)
            if(next.stopKmh!=old.stopKmh || next.stopSeconds!=old.stopSeconds) {
                edit.putFloat("legacy_stop_kmh",old.stopKmh.toFloat()).putLong("legacy_stop_seconds",old.stopSeconds)
                edit.putFloat("stop_kmh",next.stopKmh.toFloat()).putLong("stop_seconds",next.stopSeconds)
            }
            edit.commit()
            }
            }
        }
        return storedConfig(c)
    }
    fun endMode(c: Context) = prefs(c).getString("end_mode","duration") ?: "duration"
    fun saveConfig(c: Context, v: Config) {
        require(v.valid())
        val old=config(c)
        prefs(c).edit().putFloat("start_kmh",v.startKmh.toFloat()).putLong("start_seconds",v.startSeconds)
            .putFloat("stop_kmh",v.stopKmh.toFloat()).putLong("stop_seconds",v.stopSeconds).commit()
        if(old!=storedConfig(c)) resetEvidence()
    }
    fun setEndMode(c: Context, mode: String) {
        require(mode in setOf("duration","manual","stop"))
        prefs(c).edit().putString("end_mode",mode).commit()
    }
    /** Called only after explicit confirmation in the local UI. Never exposed as an MCP write. */
    fun setArmedLocally(c: Context, on: Boolean) {
        require(!on || LocationFeatures.permission(c)) { "Concedé ubicación precisa primero" }
        prefs(c).edit().putBoolean("armed",on).putBoolean("suppressed",false).commit()
        resetEvidence()
        if(!on) RouteTracker.active(c)?.takeIf { it.autoStarted }?.let {
            RouteTracker.change(c,it.id,"paused",manual=false)
        }
        if(on) DeviceLinkService.start(c)
        LocationFeatures.refresh(c)
        if(!on && !ConnectionState.enabled(c) && !LocationFeatures.hasLocalDemand(c))
            c.stopService(android.content.Intent(c,DeviceLinkService::class.java))
    }
    fun reconcile(c: Context) {
        if(!armed(c)) RouteTracker.active(c)?.takeIf { it.autoStarted }?.let {
            RouteTracker.change(c,it.id,"paused",manual=false)
        }
    }
    fun suppressed(c: Context) = prefs(c).getBoolean("suppressed",false)
    private fun suppress(c: Context, on: Boolean) {
        prefs(c).edit().putBoolean("suppressed",on).commit()
        resetEvidence()
    }
    private var highSince=0L
    private val stopEvidence=StopEvidence()
    fun stopStatus() = stopEvidence.reason
    private var releaseSince=0L
    private var lastFix=0L
    private var burstUntil=0L
    private var nextProbe=0L
    fun resetEvidence() {
        highSince=0;releaseSince=0;lastFix=0;burstUntil=0;nextProbe=0;stopEvidence.reset()
    }
    /** Manual stop or pause prevents an immediate restart during the same motion. */
    fun manualInterruption(c: Context) {
        if(armed(c)) suppress(c,true)
    }
    fun needsService(c: Context) = armed(c) && LocationFeatures.permission(c)
    private fun paused(c: Context) = RouteTracker.routes(c).any { it.state=="paused" }
    fun interval(c: Context): Long {
        val r=RouteTracker.active(c)
        if(!LocationFeatures.permission(c) || !locationForegroundAllowed) return 0
        if(r!=null && r.endMode=="stop") return 5000
        if(!needsService(c) || r!=null || paused(c)) return 0
        val now=SystemClock.elapsedRealtime()
        if(now>=nextProbe) {
            burstUntil=now+20000
            nextProbe=now+60000
        }
        return if(now<burstUntil) 5000 else 0
    }
    fun status(c: Context): String = when {
        RouteTracker.active(c)!=null -> "Activo"
        paused(c) -> "Ruta pausada"
        !armed(c) -> "Apagado"
        !LocationFeatures.permission(c) -> "Armado · falta permiso de ubicación"
        !locationForegroundAllowed -> "Armado · abrir la app para habilitar ubicación"
        suppressed(c) -> "Armado · esperando fin del movimiento"
        else -> "Armado · esperando movimiento"
    }
    /** Called on the main looper. Android's elapsed realtime is monotonic within a boot. */
    fun accept(c: Context, l: Location) {
        if(!locationForegroundAllowed) return
        val now=SystemClock.elapsedRealtimeNanos()
        val t=l.elapsedRealtimeNanos
        val r=RouteTracker.active(c)
        val monitoring=(r?.endMode=="stop") || (needsService(c) && r==null && !paused(c))
        if(!monitoring) return
        // This branch receives every GPS callback, not only recorded route points.
        if(r!=null) {
            highSince=0;releaseSince=0
            if(r.endMode!="stop") { stopEvidence.reset();return }
            val stop=config(c)
            if(stopEvidence.accept(l,now,stop.stopKmh,stop.stopSeconds)) {
                RouteTracker.change(c,r.id,"ended",manual=false)
                resetEvidence()
            }
            return
        }
        if(t<=0 || t>now || now-t>5_000_000_000L || t<=lastFix ||
            !l.hasAccuracy() || !l.accuracy.isFinite() || l.accuracy<=0 || l.accuracy>25 ||
            !l.latitude.isFinite() || l.latitude !in -90.0..90.0 || !l.longitude.isFinite() ||
            l.longitude !in -180.0..180.0 || !l.hasSpeed() || !l.speed.isFinite() ||
            l.speed !in 0f..150f || !l.hasSpeedAccuracy() || !l.speedAccuracyMetersPerSecond.isFinite() ||
            l.speedAccuracyMetersPerSecond>1.5f) {
            highSince=0;releaseSince=0;return
        }
        if(lastFix!=0L && t-lastFix>20_000_000_000L) {
            highSince=0;releaseSince=0
        }
        lastFix=t
        val kmh=l.speed*3.6
        val cfg=config(c)
        if(suppressed(c)) {
            highSince=0
            if(kmh+l.speedAccuracyMetersPerSecond*3.6<cfg.startKmh*0.5) {
                if(releaseSince==0L) releaseSince=t
                if(t-releaseSince>=30_000_000_000L) suppress(c,false)
            } else releaseSince=0
            // Keep sampling until the stationary release is confirmed.
            burstUntil=SystemClock.elapsedRealtime()+20000
            return
        }
        releaseSince=0
        val lower=kmh-l.speedAccuracyMetersPerSecond*3.6
        if(lower>cfg.startKmh) {
            burstUntil=SystemClock.elapsedRealtime()+20000
            if(highSince==0L) highSince=t
            if(t-highSince>=cfg.startSeconds*1_000_000_000L) {
                val o=RouteTracker.options(c)
                runCatching { RouteTracker.start(c,o,Long.MAX_VALUE,endMode="stop",automatic=true) }
                resetEvidence()
            }
        } else if(kmh<cfg.startKmh*0.8) highSince=0
        else highSince=0 // uncertain speeds cannot establish sustained movement
    }
}

