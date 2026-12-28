package com.chezteam.devicelink

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject

/** Sessions are explicitly requested, bounded and stopped when communication is disabled. */
object LiveSession {
    private val handler = Handler(Looper.getMainLooper())
    @Volatile var active = false
        private set
    @Volatile private var sessionId = ""
    fun isCurrent(id: String) = active && sessionId == id
    private var expires = 0L
    private var interval = 1000L
    private var fields = emptySet<String>()
    private var app: Context? = null
    private val tick = object : Runnable {
        override fun run() {
            val c = app ?: return
            RemoteGpsConnection.check()
            if (!active) return
            if (!ConnectionState.enabled(c) || SystemClock.elapsedRealtime() >= expires) {
                stop(c)
                return
            }
            if (fields.any { field ->
                    when (field) {
                        "gps", "speed" -> !LocationFeatures.enabled(c, field) || !LocationFeatures.permission(c)
                        "battery" -> !LocationFeatures.enabled(c, field)
                        else -> true
                    }
                }) { stop(c); return }
            val data = JSONObject()
            val location = LocationFeatures.dashboardLocation()?.takeIf {
                SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos in
                    0L..(if ("speed" in fields) 5_000_000_000L else (interval + 5000) * 1_000_000)
            }
            if ("gps" in fields) {
                data.put("latitude", location?.latitude ?: JSONObject.NULL)
                data.put("longitude", location?.longitude ?: JSONObject.NULL)
                data.put("accuracyMeters", if (location?.hasAccuracy() == true) location.accuracy.toDouble() else JSONObject.NULL)
            }
            if ("speed" in fields) data.put("speedKmh", if (location?.hasSpeed() == true) location.speed * 3.6 else JSONObject.NULL)
            if ("battery" in fields) {
                val battery = c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
                val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
                data.put("batteryPercent", if (level >= 0 && scale > 0) level * 100 / scale else JSONObject.NULL)
            }
            EventSender.sendLiveSample(c, JSONObject().put("sessionId", sessionId).put("phase", "live")
                .put("measuredAt", java.time.Instant.now().toString()).put("data", data))
            handler.postDelayed(this, interval)
        }
    }
    @JvmOverloads fun start(c: Context, id: String, payload: JSONObject, ticket: Long = RemoteGpsConnection.ticket()) {
        val requested = payload.optJSONArray("fields")
        val selected = (0 until (requested?.length() ?: 0)).mapNotNull { requested?.optString(it) }.toSet()
        val permitted = selected.all { field ->
            when (field) {
                "gps" -> LocationFeatures.enabled(c, "gps") && LocationFeatures.permission(c)
                "speed" -> LocationFeatures.enabled(c, "speed") && LocationFeatures.permission(c)
                "battery" -> LocationFeatures.enabled(c, "battery")
                else -> false
            }
        }
        if (!ConnectionState.enabled(c) || !RemoteGpsConnection.allowed(ticket) || selected.isEmpty() || !permitted) {
            EventSender.queueResponse(c, id, JSONObject().put("phase", "error").put("error", "Campos no habilitados o sesión inválida"))
            return
        }
        if (active) stop(c)
        app = c.applicationContext
        sessionId = id
        fields = selected
        interval = payload.optLong("intervalSeconds", 10).coerceIn(1, 60) * 1000
        expires = SystemClock.elapsedRealtime() + payload.optLong("durationSeconds", 30).coerceIn(1, 3600) * 1000
        active = true
        LocationFeatures.setLiveLocation(c, "gps" in fields, "speed" in fields, interval)
        ConnectionState.status(c, "Conectado")
        handler.post(tick)
    }
    fun stop(c: Context) {
        if (!active) return
        active = false
        handler.removeCallbacks(tick)
        if (ConnectionState.enabled(c) && RemoteGpsConnection.canSendLive())
            EventSender.sendLiveSample(c, JSONObject().put("sessionId", sessionId).put("phase", "stopped"))
        else EventSender.queueResponse(c, sessionId, JSONObject().put("phase", "stopped"))
        LocationFeatures.setLiveLocation(c, false, false)
        ConnectionState.status(c, if (ConnectionState.enabled(c)) "Esperando conexión" else "Desconectado")
        app = null
        fields = emptySet()
    }
    /** Stop sampling now and persist an explicit result for delivery on reconnection. */
    fun abort(c: Context, reason: String) {
        if (!active) return
        val id = sessionId
        active = false
        handler.removeCallbacks(tick)
        LocationFeatures.setLiveLocation(c, false, false)
        app = null
        fields = emptySet()
        EventSender.queueResponse(c, id, JSONObject().put("phase", "error").put("error", reason))
    }
    fun cancel(c: Context) = stop(c)
}
