package com.chezteam.devicelink

import android.content.Context
import android.content.Intent
import org.json.JSONObject

/** The allowlist is deliberately separate from Android permissions and device credentials. */
object RemoteSettings {
    const val VERSION=1
    private val flags=listOf("gps","speed","motion","heading","battery","voice","voice_silent",
        "continuous_gps","geofences","speed_alarms","recurring_timers","no_sleep")
    private val choices=mapOf(
        "ping_seconds" to listOf(30L,60L,120L,300L,600L),
        "gps_seconds" to listOf(5L,10L,30L,60L,120L),
        "gps_disconnect_seconds" to listOf(5L,15L,30L,60L,120L))
    private fun prefs(c: Context)=c.getSharedPreferences("remote_settings",Context.MODE_PRIVATE)
    fun allowed(c: Context)=prefs(c).getBoolean("enabled",false)
    fun setAllowed(c: Context,on: Boolean) { prefs(c).edit().putBoolean("enabled",on).commit() }
    fun snapshot(c: Context): JSONObject {
        val p=c.getSharedPreferences(EventSender.PREFS,Context.MODE_PRIVATE)
        val v=JSONObject().put("cloud",ConnectionState.enabled(c)).put("wifi_only",NetworkGate.wifiOnly(c))
            .put("notifications",AppNotifications.enabled(c)).put("ping_seconds",TransportSettings.pingSeconds(c))
            .put("gps_seconds",LocationFeatures.gpsInterval(c)).put("gps_disconnect_seconds",LocationFeatures.gpsDisconnectTimeout(c))
            .put("voice_rate",p.getFloat("voice_rate",1f).toDouble())
            .put("voice_language",p.getString("voice_locale",null) ?: JSONObject.NULL)
            .put("voice_name",p.getString("voice_name",null) ?: JSONObject.NULL)
            .put("route_options",RouteTracker.optionsJson(RouteTracker.options(c)))
            .put("route_duration_minutes",RouteTracker.durationMinutes(c))
            .put("route_end_mode",TripAutomation.endMode(c))
            .put("trip_start_kmh",TripAutomation.config(c).startKmh)
            .put("trip_start_seconds",TripAutomation.config(c).startSeconds)
            .put("trip_stop_kmh",TripAutomation.config(c).stopKmh)
            .put("trip_stop_seconds",TripAutomation.config(c).stopSeconds)
            .put("route_deadline",RouteTracker.deadline(c)?.let { java.time.Instant.ofEpochMilli(it).toString() } ?: "")
        flags.forEach { v.put(it,LocationFeatures.enabled(c,it)) }
        val controls=JSONObject()
        AndroidControl.features.forEach { controls.put(it.key,AndroidControl.enabled(c,it.key)) }
        return JSONObject().put("appVersion",runCatching { AppVersion.read(c) }.getOrElse { JSONObject().put("known",false) }).put("schemaVersion",VERSION).put("values",v).put("androidControlReadOnly",controls)
            .put("automaticArmedLocalOnly",TripAutomation.armed(c)).put("remoteControlEnabled",allowed(c)).put("systemLocationGranted",LocationFeatures.permission(c))
    }
    private fun integer(v: Any?): Long? = (v as? Number)?.let { n ->
        val d=n.toDouble(); if(d.isFinite() && d==n.toLong().toDouble()) n.toLong() else null
    }
    /** Validate the entire patch before mutating any setting. */
    fun validate(c: Context, patch: JSONObject) {
        require(patch.length() in 1..20) { "Cambios vacíos o excesivos" }
        for(k in patch.keys()) {
            val v=patch.opt(k)
            when {
                k in flags || k in setOf("cloud","wifi_only","notifications") -> require(v is Boolean) { "$k requiere booleano" }
                k in choices -> require(integer(v) in choices.getValue(k)) { "Intervalo inválido: $k" }
                k=="voice_rate" -> require(v is Number && v.toDouble() in 0.5..2.0 && kotlin.math.abs(v.toDouble()*10-kotlin.math.round(v.toDouble()*10))<0.000001) { "Velocidad inválida" }
                k=="voice_language" || k=="voice_name" -> require(v is String && v.length in 1..200) { "Voz inválida" }
                k=="route_options" -> RouteTracker.parseOptions(patch.getJSONObject(k))
                k=="route_end_mode" -> require(v is String && v in setOf("duration","manual","stop")) { "Modo inválido" }
                k in setOf("trip_start_kmh","trip_stop_kmh") -> require(v is Number && v.toDouble().isFinite()) { "Velocidad inválida" }
                k in setOf("trip_start_seconds","trip_stop_seconds") -> require(integer(v)!=null) { "Tiempo inválido" }
                k=="route_duration_minutes" -> require(integer(v) in 1L..10080L) { "Duración inválida" }
                k=="route_deadline" -> {
                    require(v is String && v.length<=40) { "Fecha inválida" }
                    if(v.isNotEmpty()) {
                        val end=java.time.Instant.parse(v).toEpochMilli()
                        require(end>System.currentTimeMillis() && end-System.currentTimeMillis()<=604800000L) { "Fecha fuera de rango" }
                    }
                }
                else -> error("Ajuste no permitido: $k")
            }
        }
        val old=TripAutomation.config(c)
        require(TripAutomation.Config(patch.optDouble("trip_start_kmh",old.startKmh),
            patch.optLong("trip_start_seconds",old.startSeconds),patch.optDouble("trip_stop_kmh",old.stopKmh),
            patch.optLong("trip_stop_seconds",old.stopSeconds)).valid()) { "Umbrales de viaje inválidos" }
        require(!(patch.has("route_duration_minutes") && patch.has("route_deadline"))) { "Elegí duración o fecha límite" }
        if(patch.has("voice_language") || patch.has("voice_name")) {
            val p=c.getSharedPreferences(EventSender.PREFS,Context.MODE_PRIVATE)
            val language=patch.optString("voice_language",p.getString("voice_locale","") ?: "")
            val name=patch.optString("voice_name",p.getString("voice_name","") ?: "")
            require(VoiceOutput.choicesForLanguage(language).any { it.name==name }) { "Voz no disponible. Abrí Voz y elegí una voz instalada" }
        }
    }
    /** Transport changes are applied only after the server durably receives the warning. */
    fun command(c: Context, id: String, type: String, payload: JSONObject) {
        if(!allowed(c)) {
            EventSender.queueResponse(c,id,JSONObject().put("phase","error").put("error","Control remoto de ajustes desactivado localmente"));return
        }
        if(type=="get_settings") { EventSender.queueResponse(c,id,snapshot(c));return }
        try {
            require(payload.optInt("schemaVersion",0)==VERSION) { "Versión de esquema no compatible" }
            val patch=payload.getJSONObject("values")
            validate(c,patch)
            val transport=patch.has("cloud") || patch.has("wifi_only")
            require(!transport || patch.length()==1) { "Cambios de transporte deben enviarse por separado" }
            val apply = {
                if(!allowed(c)) {
                    EventSender.queueResponse(c,id,JSONObject().put("phase","error").put("error","Consentimiento local revocado"))
                } else {
                    try {
                        if(patch.has("wifi_only")) {
                            DeviceSocketTransport.stop {
                                NetworkGate.setWifiOnly(c,patch.getBoolean("wifi_only")) {
                                    DeviceLinkService.start(c)
                                    EventSender.queueResponse(c,id,JSONObject().put("phase","applied").put("settings",snapshot(c)))
                                }
                            }
                        } else {
                            applyValues(c,patch)
                            c.getSharedPreferences(EventSender.PREFS,Context.MODE_PRIVATE).edit().commit()
                            EventSender.queueResponse(c,id,JSONObject().put("phase","applied").put("settings",snapshot(c)))
                        }
                    } catch(e:Exception) {
                        EventSender.queueResponse(c,id,JSONObject().put("phase","error").put("error",e.message ?: "No se pudo aplicar"))
                    }
                }
                Unit
            }
            if(transport) {
                val effect=if(patch.has("cloud")) "Cambiar Cloud puede cerrar la conexión" else "Cambiar Solo Wi-Fi reinicia la conexión y puede dejarla en espera"
                EventSender.respondThen(c,id,JSONObject().put("phase","accepted").put("effect",effect)) {
                    LocationFeatures.handler.post { apply() }
                }
            } else apply()
        } catch(e:Exception) {
            EventSender.queueResponse(c,id,JSONObject().put("phase","error").put("error",e.message ?: "Ajuste inválido"))
        }
    }
    private fun applyValues(c: Context, p: JSONObject) {
        for(k in p.keys()) {
            when(k) {
                in flags -> LocationFeatures.setEnabled(c,k,p.getBoolean(k))
                "notifications" -> AppNotifications.setEnabled(c,p.getBoolean(k))
                "ping_seconds" -> {TransportSettings.setPing(c,p.getLong(k));DeviceSocketTransport.pingChanged()}
                "gps_seconds" -> LocationFeatures.setGpsInterval(c,p.getLong(k))
                "gps_disconnect_seconds" -> LocationFeatures.setGpsDisconnectTimeout(c,p.getLong(k))
                "voice_rate" -> VoiceOutput.saveRate(c,p.getDouble(k).toFloat())
                "voice_language","voice_name" -> Unit
                "route_end_mode" -> TripAutomation.setEndMode(c,p.getString(k))
                "trip_start_kmh","trip_start_seconds","trip_stop_kmh","trip_stop_seconds" -> Unit
                "route_options" -> RouteTracker.saveOptions(c,RouteTracker.parseOptions(p.getJSONObject(k)))
                "route_duration_minutes" -> RouteTracker.saveDuration(c,p.getLong(k),null)
                "route_deadline" -> RouteTracker.saveDuration(c,RouteTracker.durationMinutes(c),
                    p.getString(k).takeIf { it.isNotEmpty() }?.let { java.time.Instant.parse(it).toEpochMilli() })
                "cloud" -> {
                    val on=p.getBoolean(k);ConnectionState.setEnabled(c,on)
                    if(on) DeviceLinkService.start(c) else {
                        RemoteGpsConnection.cloudDisabled(c);DeviceSocketTransport.stop()
                        if(!LocationFeatures.hasLocalDemand(c)) c.stopService(Intent(c,DeviceLinkService::class.java))
                    }
                }
                "wifi_only" -> {
                    DeviceSocketTransport.stop {
                        NetworkGate.setWifiOnly(c,p.getBoolean(k)) { DeviceLinkService.start(c) }
                    }
                }
            }
        }
        if(listOf("trip_start_kmh","trip_start_seconds","trip_stop_kmh","trip_stop_seconds").any { p.has(it) }) {
            val old=TripAutomation.config(c)
            TripAutomation.saveConfig(c,TripAutomation.Config(p.optDouble("trip_start_kmh",old.startKmh),
                p.optLong("trip_start_seconds",old.startSeconds),p.optDouble("trip_stop_kmh",old.stopKmh),
                p.optLong("trip_stop_seconds",old.stopSeconds)))
        }
        if(p.has("voice_language") || p.has("voice_name")) {
            val prefs=c.getSharedPreferences(EventSender.PREFS,Context.MODE_PRIVATE)
            VoiceOutput.saveSelection(c,p.optString("voice_language",prefs.getString("voice_locale","") ?: ""),
                p.optString("voice_name",prefs.getString("voice_name","") ?: ""))
        }
        if(!p.has("cloud") && !p.has("wifi_only") && (ConnectionState.enabled(c) || LocationFeatures.hasLocalDemand(c))) DeviceLinkService.start(c)
    }
}
