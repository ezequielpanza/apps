package com.chezteam.devicelink

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** All location callbacks and rule mutations are serialized on the main looper. */
object LocationFeatures {
    val handler = Handler(Looper.getMainLooper())
    private var app: Context? = null
    private var latest: Location? = null
    private var dashboardVisible = false
    private var serviceActive = false
    private var liveGps = false
    private var liveSpeed = false
    private var liveInterval = 10_000L
    private var locationChanged: (() -> Unit)? = null
    private data class Request(val type: String, val startedNs: Long, val deadlineNs: Long, val timeout: Runnable)
    private val requests = mutableMapOf<String, Request>()
    private val sampling: LocationSampling = LocationSampling(object : LocationSampling.Driver {
        override fun start(intervalMs: Long) {
            val c = app ?: throw IllegalStateException("Contexto no disponible")
            val manager = c.getSystemService(LocationManager::class.java)
            check(permission(c) && manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) { "GPS no disponible" }
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, intervalMs, 0f, listener, Looper.getMainLooper())
        }
        override fun stop() {
            try { app?.getSystemService(LocationManager::class.java)?.removeUpdates(listener) }
            catch (_: SecurityException) { }
        }
    })
    fun setLiveLocation(c: Context, gps: Boolean, speed: Boolean, intervalMs: Long = 10_000L) {
        liveGps = gps; liveSpeed = speed; liveInterval = intervalMs
        refresh(c)
    }
    fun showDashboard(c: Context, visible: Boolean, changed: (() -> Unit)? = null) {
        dashboardVisible = visible
        locationChanged = if (visible) changed else null
        refresh(c)
    }
    fun dashboardLocation(): Location? = latest?.let { Location(it) }
    fun serviceStarted(c: Context) { serviceActive = true; refresh(c) }
    fun serviceStopped(c: Context) {
        serviceActive = false
        liveGps = false; liveSpeed = false
        failRequests(c, "Servicio detenido")
        refresh(c)
    }
    fun gpsInterval(c: Context): Long = LocationSampling.normalSeconds(prefs(c).getLong("gps_interval", 30L)).toLong()
    fun gpsDisconnectTimeout(c: Context): Long = prefs(c).getLong("gps_disconnect_timeout", 30L)
        .let { if (it in listOf(5L, 15L, 30L, 60L, 120L)) it else 30L }
    fun setGpsDisconnectTimeout(c: Context, seconds: Long) {
        if (seconds !in listOf(5L, 15L, 30L, 60L, 120L)) return
        prefs(c).edit().putLong("gps_disconnect_timeout", seconds).apply()
        RemoteGpsConnection.settingsChanged(c)
    }
    fun hasLocalDemand(c: Context): Boolean {
        if (VoiceOutput.hasPendingLocal() || EventSender.hasLocalTimerDemand(c) || TravelEvents.needsService(c) || RouteTracker.hasDemand(c) || TripAutomation.needsService(c) || enabled(c, "continuous_gps")) return true
        val rs = rules(c)
        return (0 until rs.length()).any {
            val r = rs.getJSONObject(it)
            !r.optBoolean("done") && enabled(c, r.optString("kind"))
        }
    }
    fun cancelRemote(c: Context, reason: String) {
        if (requests.isNotEmpty()) failRequests(c, reason)
        refresh(c)
    }
    fun setGpsInterval(c: Context, seconds: Long) {
        prefs(c).edit().putLong("gps_interval", LocationSampling.normalSeconds(seconds).toLong()).apply()
        handler.post { refresh(c) }
    }
    private val dwell = mutableMapOf<String, Long>()
    private val lastSample = mutableMapOf<String, Long>()
    private fun prefs(c: Context) = c.getSharedPreferences(EventSender.PREFS, Context.MODE_PRIVATE)
    fun enabled(c: Context, key: String) = prefs(c).getBoolean("feature_$key", false)
    fun permission(c: Context) = ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    fun setEnabled(c: Context, key: String, value: Boolean) {
        prefs(c).edit().putBoolean("feature_$key", value).apply()
        handler.post { dwell.clear(); lastSample.clear(); refresh(c) }
    }
    private fun rules(c: Context) = JSONArray(prefs(c).getString("location_rules", "[]"))
    fun existingRules(c:Context):List<JSONObject> = rules(c).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
    fun updateExisting(c:Context,id:String,value:Double) {
        val all=rules(c);var found=false
        for(i in 0 until all.length()) all.getJSONObject(i).let { r ->
            if(r.optString("id")==id) {
                if(r.optString("kind")=="geofences") { require(value in 10.0..100000.0);r.put("radiusMeters",value) }
                else { require(value in 0.0..1000.0);r.put("thresholdKmh",value) }
                r.put("latched",false);found=true
            }
        }
        require(found);save(c,all);dwell.remove(id);lastSample.remove(id);refresh(c)
    }
    fun removeExisting(c:Context,id:String) {
        val kept=JSONArray()
        for(r in existingRules(c)) if(r.optString("id")!=id) kept.put(r) else {
            for(k in listOf("geofence_enter","geofence_exit","speed_alarm")) EventActions.remove(c,k,id)
        }
        save(c,kept);dwell.remove(id);lastSample.remove(id);refresh(c)
    }
    private fun save(c: Context, rules: JSONArray) { prefs(c).edit().putString("location_rules", rules.toString()).apply() }
    private fun failRequests(c: Context, message: String) {
        val pending = requests.toMap()
        requests.clear()
        for ((id, request) in pending) {
            handler.removeCallbacks(request.timeout)
            error(c, id, request.type, message)
        }
    }
    /** Called on the main looper. One subscription serves overlapping demands. */
    fun refresh(c: Context): Unit {
        app = c.applicationContext
        RemoteGpsConnection.check()
        val permitted = permission(c)
        if (!permitted) {
            if (requests.isNotEmpty()) failRequests(c, "Permiso de ubicación revocado")
            latest = null; dwell.clear(); lastSample.clear(); TripAutomation.resetEvidence()
        }
        for ((id, request) in requests.toMap()) {
            if (SystemClock.elapsedRealtimeNanos() >= request.deadlineNs) {
                requests.remove(id); handler.removeCallbacks(request.timeout)
                error(c, id, request.type, "Sin lectura GPS nueva dentro del plazo")
            } else if (!enabled(c, if (request.type == "get_speed") "speed" else "gps")) {
                requests.remove(id); handler.removeCallbacks(request.timeout)
                error(c, id, request.type, "Función desactivada")
            }
        }
        val rs = rules(c)
        fun activeRule(kind: String) = serviceActive && enabled(c, kind) && (0 until rs.length()).any {
            val r = rs.getJSONObject(it)
            !r.optBoolean("done") && r.optString("kind") == kind
        }
        val desired = LocationSampling.plan(permitted, dashboardVisible,
            enabled(c, "gps") || enabled(c, "speed"),
            serviceActive && enabled(c, "continuous_gps"),
            activeRule("geofences"), activeRule("speed_alarms"),
            serviceActive && liveGps && enabled(c, "gps"), serviceActive && liveSpeed && enabled(c, "speed"), liveInterval,
            serviceActive && requests.isNotEmpty(), gpsInterval(c) * 1000)
        val routeInterval = if (serviceActive) RouteTracker.interval(c) else 0L
        val autoInterval = if (serviceActive) TripAutomation.interval(c) else 0L
        val tripInterval = listOf(routeInterval,autoInterval).filter { it>0 }.minOrNull() ?: 0L
        val travelInterval=if(serviceActive && TravelEvents.fastGps(c)) 1000L else if(serviceActive && TravelEvents.needsGps(c)) 5000L else 0L
        val combined = listOf(desired,tripInterval,travelInterval).filter { it>0 }.minOrNull() ?: 0L
        val provider = runCatching {
            c.getSystemService(LocationManager::class.java).isProviderEnabled(LocationManager.GPS_PROVIDER)
        }.getOrDefault(false)
        val foreground=TripAutomation.locationForegroundAllowed
        val available=provider && (foreground || dashboardVisible || !serviceActive)
        val details=GpsHealth.describe(c,foreground,provider)
        val effective=if(available) combined else 0L
        val wants=combined>0 || RouteTracker.hasDemand(c) || TripAutomation.needsService(c)
        GpsHealth.blocked(c,when {
            wants && !permitted -> "Falta permiso de ubicación"
            wants && !provider -> "Proveedor GPS desactivado"
            wants && !available -> "Servicio de ubicación no autorizado en segundo plano"
            else -> null
        },details)
        GpsHealth.requested(c,effective,details)
        if (!available && requests.isNotEmpty()) failRequests(c, "GPS desactivado")
        try {
            if(effective>0 && sampling.interval()==effective && GpsHealth.shouldRestart(c,effective,details)) sampling.reconcile(0)
            sampling.reconcile(effective)
        }
        catch (e: RuntimeException) {
            latest = null
            GpsHealth.record(c,"Error al solicitar GPS",JSONObject(details.toString()).put("error",e.javaClass.simpleName))
            if (requests.isNotEmpty()) failRequests(c, "GPS no disponible o permiso revocado")
            if (combined != 0L) AppLog.append(c, "GPS no disponible: ${e.javaClass.simpleName}")
        }
        if (sampling.interval() == 0L) latest = null
    }
    private val listener: LocationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            val c = app ?: return
            RemoteGpsConnection.check()
            if (sampling.interval() == 0L || !permission(c)) { refresh(c); return }
            val now = SystemClock.elapsedRealtimeNanos()
            if (location.elapsedRealtimeNanos<=0 || location.elapsedRealtimeNanos > now || now - location.elapsedRealtimeNanos > 5_000_000_000L) {
                GpsHealth.rejected(c,"edad o reloj inválido",location);return
            }
            if(!location.latitude.isFinite() || location.latitude !in -90.0..90.0 ||
                !location.longitude.isFinite() || location.longitude !in -180.0..180.0 ||
                location.time<=0 || location.time>System.currentTimeMillis()+1000) {
                GpsHealth.rejected(c,"coordenadas o fecha inválidas",location);return
            }
            if(location.hasAccuracy() && location.accuracy.isFinite() && location.accuracy in 0.01f..50f)
                GpsHealth.fix(c,location)
            else GpsHealth.rejected(c,"precisión ausente o mayor a 50 m",location)
            LinkEvents.fix(c,location)
            latest = Location(location)
            if (serviceActive) {
                TravelEvents.location(c,location)
                RouteTracker.accept(c, location)
                TripAutomation.accept(c, location)
            }
            locationChanged?.invoke()
            for ((id, request) in requests.toMap()) {
                if (now >= request.deadlineNs) {
                    requests.remove(id); handler.removeCallbacks(request.timeout)
                    error(c, id, request.type, "Sin lectura GPS nueva dentro del plazo")
                } else if (!enabled(c, if (request.type == "get_speed") "speed" else "gps")) {
                    requests.remove(id); handler.removeCallbacks(request.timeout)
                    error(c, id, request.type, "Función desactivada")
                } else if ((request.type != "get_speed" || location.hasSpeed()) &&
                    LocationSampling.freshForRequest(location.elapsedRealtimeNanos, request.startedNs, now)) {
                    requests.remove(id); handler.removeCallbacks(request.timeout)
                    result(c, id, request.type, location)
                }
            }
            if (serviceActive && (enabled(c, "geofences") || enabled(c, "speed_alarms"))) evaluate(c, location)
            refresh(c)
        }
        @Suppress("DEPRECATION")
        override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) { }
        override fun onProviderDisabled(provider: String) {
            val c = app ?: return
            latest = null; dwell.clear(); lastSample.clear(); TripAutomation.resetEvidence()
            failRequests(c, "GPS desactivado")
            try { sampling.reconcile(0) } catch (_: RuntimeException) {}
        }
        override fun onProviderEnabled(provider: String) { app?.let { refresh(it) } }
    }
    private fun data(l: Location, cached: Boolean = false) = JSONObject().put("latitude", l.latitude).put("longitude", l.longitude)
        .put("accuracyMeters", if (l.hasAccuracy()) l.accuracy.toDouble() else JSONObject.NULL)
        .put("speedKmh", if (l.hasSpeed()) l.speed * 3.6 else JSONObject.NULL)
        .put("speedAccuracyKmh", if (l.hasSpeedAccuracy()) l.speedAccuracyMetersPerSecond * 3.6 else JSONObject.NULL)
        .put("measuredAt", java.time.Instant.ofEpochMilli(l.time).toString())
        .put("ageSeconds", (SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos) / 1e9)
        .put("provider", l.provider).put("cached", cached)
    private fun result(c: Context, id: String, type: String, l: Location, cached: Boolean = false) {
        val response = data(l, cached)
        if (type == "get_speed") {
            response.remove("latitude"); response.remove("longitude")
        } else {
            response.remove("speedKmh"); response.remove("speedAccuracyKmh")
        }
        AppLog.append(c, if (type == "get_speed") "Lectura de velocidad preparada" else "Lectura GPS preparada")
        EventSender.queueResponse(c, id, response)
    }
    private fun error(c: Context, id: String, type: String, message: String) {
        AppLog.append(c, "$type: $message")
        EventSender.queueResponse(c, id, JSONObject().put("phase", "error").put("error", message))
    }
    @JvmOverloads fun command(c: Context, id: String, type: String, payload: JSONObject, ticket: Long = RemoteGpsConnection.ticket()) = handler.post {
        try {
            when (type) {
                "get_location", "get_speed" -> {
                    check(RemoteGpsConnection.allowed(ticket)) { "Conexión WSS sin plazo GPS disponible" }
                    val key = if (type == "get_speed") "speed" else "gps"
                    check(enabled(c, key)) { "Función desactivada en Configuración" }
                    check(permission(c)) { "Falta permiso de ubicación precisa" }
                    check(serviceActive) { "Servicio de recepción detenido" }
                    val timeoutMs = payload.optLong("timeoutSeconds", 30).coerceIn(5, 120) * 1000
                    val timeout = Runnable {
                        val pending = requests.remove(id)
                        if (pending != null) {
                            error(c, id, type, "Sin lectura GPS nueva dentro del plazo")
                            refresh(c)
                        }
                    }
                    requests.remove(id)?.let { handler.removeCallbacks(it.timeout) }
                    val started = SystemClock.elapsedRealtimeNanos()
                    requests[id] = Request(type, started, started + timeoutMs * 1_000_000, timeout)
                    handler.postDelayed(timeout, timeoutMs)
                    AppLog.append(c, "Solicitando lectura GPS nueva")
                    refresh(c)
                }
                "set_geofence", "set_speed_alarm" -> {
                    val kind = if (type == "set_geofence") "geofences" else "speed_alarms"
                    val rule = JSONObject(payload.toString()).put("id", id).put("kind", kind).put("done", false).put("latched", false)
                    val duration = payload.optLong("durationSeconds", 0)
                    require(duration in 0..86400) { "Duración inválida" }
                    if (type == "set_geofence") {
                        require(payload.has("latitude") && payload.has("longitude") && payload.has("radiusMeters")) { "Faltan coordenadas o radio" }
                        require(payload.getDouble("latitude") in -90.0..90.0 && payload.getDouble("longitude") in -180.0..180.0) { "Coordenadas inválidas" }
                        require(payload.getDouble("radiusMeters") in 10.0..100000.0) { "Radio inválido" }
                        val transition = payload.optString("transition", "enter")
                        require(transition in listOf("enter", "exit")) { "transition debe ser enter o exit" }
                        rule.put("transition", transition).put("exitArmed", false)
                    } else {
                        require(payload.optString("comparison") in listOf("above", "below")) { "comparison debe ser above o below" }
                        require(payload.has("thresholdKmh") && payload.getDouble("thresholdKmh") in 0.0..1000.0) { "Umbral inválido" }
                    }
                    val rs = rules(c)
                    require(rs.length() < 100) { "Límite de 100 reglas; eliminá una regla" }
                    rs.put(rule); save(c, rs); refresh(c)
                    val message = "Regla guardada: $id (${if (enabled(c, kind)) "activa" else "suspendida en Configuración"})"
                    AppLog.append(c, message)
                    EventSender.queueEvent(c, id, "rule_created", message)
                }
                "list_location_rules" -> EventSender.queueEvent(c, id, "location_rules", rules(c).toString())
                "remove_location_rule" -> {
                    val target = payload.getString("ruleId")
                    removeExisting(c,target)
                    EventSender.queueEvent(c, id, "rule_removed", "Regla eliminada: $target")
                }
            }
        } catch (e: Exception) { error(c, id, type, e.message ?: "Solicitud inválida") }
    }
    private fun evaluate(c: Context, l: Location) {
        val rs = rules(c); val before = rs.toString(); val now = SystemClock.elapsedRealtime()
        if (SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos > 10_000_000_000L) return
        for (i in 0 until rs.length()) {
            val r = rs.getJSONObject(i); val id = r.getString("id"); val kind = r.getString("kind")
            if (r.optBoolean("done") || !enabled(c, kind)) { dwell.remove(id); lastSample.remove(id); continue }
            var valid = true; var condition = false; var rearm = false
            if (kind == "geofences") {
                val distance = FloatArray(1)
                Location.distanceBetween(l.latitude, l.longitude, r.getDouble("latitude"), r.getDouble("longitude"), distance)
                val radius = r.getDouble("radiusMeters")
                val boundary = GeofenceCondition.evaluate(distance[0].toDouble(), radius,
                    if (l.hasAccuracy()) l.accuracy.toDouble() else Double.NaN,
                    r.optString("transition", "enter") == "exit", r.optBoolean("exitArmed"))
                valid = boundary.valid; condition = boundary.condition; rearm = boundary.rearm
                r.put("exitArmed", boundary.armed)
            } else {
                valid = l.hasSpeed() && l.hasAccuracy() && l.accuracy <= 50 && (!l.hasSpeedAccuracy() || l.speedAccuracyMetersPerSecond <= 3)
                val speed = l.speed * 3.6; val threshold = r.getDouble("thresholdKmh")
                val above = r.getString("comparison") == "above"
                condition = if (above) speed > threshold else speed < threshold
                rearm = if (above) speed <= threshold - 2 else speed >= threshold + 2
            }
            if (!valid) { dwell.remove(id); lastSample.remove(id); continue }
            if (r.optBoolean("latched")) { if (rearm) r.put("latched", false); continue }
            val previous = lastSample.put(id, now)
            if (!condition || (previous != null && now - previous > (if (kind == "geofences") maxOf(10000L, gpsInterval(c) * 2000) else 10000L))) dwell.remove(id)
            if (!condition) continue
            val since = dwell.getOrPut(id) { now }
            if (now - since < r.optLong("durationSeconds", 0) * 1000) continue
            val text = "${r.optString("text", "Alarma de DeviceLink")}: ${data(l).put("ruleId", id).put("rule", r)}"
            r.put("latched", true).put("done", r.optBoolean("oneShot", true)); dwell.remove(id)
            AppLog.append(c, text)
            val exit = kind == "geofences" && r.optString("transition", "enter") == "exit"
            AppNotifications.show(c, id, if (exit) "Salida de ubicación" else if (kind == "geofences") "Llegada a ubicación" else "Alarma de velocidad", r.optString("text", "Regla cumplida"))
            val travelKind=if(exit) "geofence_exit" else if(kind=="geofences") "geofence_enter" else "speed_alarm"
            if(TravelEvents.cloudEnabled(c,travelKind) || EventActions.configured(c,travelKind,id))
                TravelEvents.emit(c,travelKind,id,l.time,data(l).put("ruleId",id),"$id:${l.elapsedRealtimeNanos}")
            else EventSender.queueEvent(c, id, if (exit) "geofence_exit" else if (kind == "geofences") "geofence" else "speed_alarm", text, UUID.randomUUID().toString())
        }
        if (rs.toString() != before) save(c, rs)
    }
}
