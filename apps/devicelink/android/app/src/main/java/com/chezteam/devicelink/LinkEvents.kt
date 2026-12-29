package com.chezteam.devicelink

import android.content.Context
import android.location.Location
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import android.os.Handler
import android.os.Looper
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import java.util.UUID

/** Observe existing connectivity only. Does not acquire GPS or make network requests. */
object LinkEvents {
    private val main=Handler(Looper.getMainLooper())
    private val posted=AtomicBoolean(false)
    fun changed(c:Context) {
        val app=c.applicationContext
        if(enabled(app) && posted.compareAndSet(false,true)) main.post { posted.set(false);observe(app) }
    }
    private var latest:JSONObject?=null
    private var savedAt=0L
    private var observedOnline=false
    private var startup=0L
    private var recoveryMono=0L
    private var recoveryWall=0L
    private fun prefs(c:Context)=c.getSharedPreferences("link_events",Context.MODE_PRIVATE)
    fun enabled(c:Context)=TravelEvents.enabled(c,"connection_lost") || TravelEvents.enabled(c,"connection_restored")
    fun fix(c:Context,l:Location) {
        if(!enabled(c) || !l.hasAccuracy() || !l.accuracy.isFinite() || l.accuracy !in 0.01f..25f ||
            SystemClock.elapsedRealtimeNanos()-l.elapsedRealtimeNanos !in 0..5_000_000_000L) return
        // Keep only the most recent already-requested valid fix for an outage event.
        latest=JSONObject().put("latitude",l.latitude).put("longitude",l.longitude)
            .put("accuracyMeters",l.accuracy.toDouble()).put("measuredAt",l.time)
        val now=SystemClock.elapsedRealtime()
        if(savedAt==0L || now-savedAt>=30000) {
            savedAt=now;prefs(c).edit().putString("fix",latest.toString()).apply()
        }
    }
    fun network(c:Context):JSONObject {
        val cm=c.getSystemService(ConnectivityManager::class.java)
        val caps=runCatching {
            val selected=if(NetworkGate.wifiOnly(c)) NetworkGate.wifiSocketNetwork(c) else cm.activeNetwork
            selected?.let { cm.getNetworkCapabilities(it) }
        }.getOrNull()
        val all=runCatching { cm.allNetworks.mapNotNull { cm.getNetworkCapabilities(it) } }.getOrDefault(emptyList())
        val type=when {
            caps==null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "other"
        }
        val internet=caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)==true
        val validated=caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true
        val reason=when {
            !ConnectionState.enabled(c) -> "cloud_disabled"
            NetworkGate.wifiOnly(c) && !NetworkGate.wifiAvailable(c) && all.any { it.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) } -> "internet_unvalidated"
            NetworkGate.wifiOnly(c) && !NetworkGate.wifiAvailable(c) && all.isNotEmpty() -> "wifi_required"
            caps==null -> "no_network"
            NetworkGate.wifiOnly(c) && !NetworkGate.wifiAvailable(c) -> "wifi_required"
            !internet || !validated -> "internet_unvalidated"
            DeviceSocketTransport.status()!="Conectado" -> "wss_unavailable"
            else -> "connected"
        }
        return JSONObject().put("networkType",type).put("internet",internet).put("validated",validated)
            .put("wifiPresent",all.any { it.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) })
            .put("cellularPresent",all.any { it.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) })
            .put("wifiOnly",NetworkGate.wifiOnly(c)).put("cloudEnabled",ConnectionState.enabled(c))
            .put("channel",DeviceSocketTransport.status()).put("reason",reason)
    }
    /** Main looper only. Persist the episode before emitting; stable IDs survive a crash. */
    fun observe(c:Context,net:JSONObject?=null,now:Long=System.currentTimeMillis(),mono:Long=SystemClock.elapsedRealtime()) {
        val p=prefs(c)
        if(!enabled(c)) {
            if(p.all.isNotEmpty()) p.edit().clear().commit()
            observedOnline=false;startup=0;latest=null;recoveryMono=0
            return
        }
        val snapshot=net ?: network(c)
        if(startup==0L) startup=mono
        val online=snapshot.optString("reason")=="connected"
        if(online) observedOnline=true
        if(!online) recoveryMono=0
        // A process starting a socket is not itself an outage.
        if(!observedOnline && snapshot.optString("reason")=="wss_unavailable" && mono-startup<30000) return
        val episode=p.getString("episode",null)
        if(online && episode==null) { if(!p.getBoolean("seen",false)) p.edit().putBoolean("seen",true).commit();return }
        if(!online && episode==null) {
            if(!p.getBoolean("seen",false)) return
            val id=UUID.randomUUID().toString()
            p.edit().putString("episode",id).putLong("at",now).putLong("mono",mono)
                .putBoolean("notify_loss",TravelEvents.enabled(c,"connection_lost"))
                .putBoolean("notify_restored",TravelEvents.enabled(c,"connection_restored"))
                .putString("loss",snapshot.toString()).putString("fix_at_loss",latest?.toString() ?: p.getString("fix",null)).commit()
        }
        val id=p.getString("episode",null) ?: return
        val at=p.getLong("at",now)
        val loss=runCatching { JSONObject(p.getString("loss","{}") ?: "{}") }.getOrElse { JSONObject() }
        fun data(base:JSONObject,key:String):JSONObject {
            val rule=TravelEvents.rules(c).firstOrNull { it.optString("kind")==key }
            val fix=runCatching { JSONObject(p.getString("fix_at_loss","{}") ?: "{}") }.getOrNull()
            if((rule?.optBoolean("includeFix",true) ?: true) && fix!=null && fix.has("measuredAt"))
                base.put("lastFix",fix).put("lastFixAgeAtLossMs",(at-fix.optLong("measuredAt")).coerceAtLeast(0))
            return base
        }
        if(p.getBoolean("notify_loss",false))
            TravelEvents.emit(c,"connection_lost",id,at,data(JSONObject().put("phase","lost").put("network",loss),"connection_lost"),"link:$id:lost")
        if(!online) return
        if(recoveryMono==0L) { recoveryMono=mono;recoveryWall=now;return }
        if(mono-recoveryMono<5000) return
        val startMono=p.getLong("mono",-1)
        val monotonic=startMono>=0 && recoveryMono>=startMono && (recoveryMono-startMono)-(recoveryWall-at) in -60000..60000
        val duration=if(monotonic) recoveryMono-startMono else (recoveryWall-at).coerceAtLeast(0)
        val minimum=TravelEvents.rules(c).firstOrNull { it.optString("kind")=="connection_restored" }?.optLong("durationSeconds") ?: 0
        if(p.getBoolean("notify_restored",false) && duration>=minimum*1000) TravelEvents.emit(c,"connection_restored",id,recoveryWall,data(JSONObject().put("phase","restored")
            .put("network",snapshot).put("lostAt",at).put("durationMs",duration)
            .put("durationClock",if(monotonic) "monotonic" else "wall"),"connection_restored"),"link:$id:restored")
        p.edit().remove("episode").remove("at").remove("mono").remove("loss").remove("fix_at_loss").putBoolean("seen",true).commit()
        recoveryMono=0
    }
}
