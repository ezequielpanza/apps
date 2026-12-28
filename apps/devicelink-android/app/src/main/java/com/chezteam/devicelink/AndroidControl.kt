package com.chezteam.devicelink

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.AlarmClock
import org.json.JSONObject
import java.lang.ref.WeakReference

object AndroidControl {
    data class Feature(val key: String, val title: String, val explanation: String)
    val features = listOf(
        Feature("apps", "Abrir aplicaciones", "Solo aplicaciones elegidas en la lista local."),
        Feature("alarm", "Alarmas", "Solicita una alarma a la aplicación de reloj de Android."),
        Feature("timer", "Temporizadores", "Solicita un temporizador a la aplicación de reloj de Android."),
        Feature("volume", "Volumen multimedia", "Ajusta el volumen multimedia dentro del rango del dispositivo."),
        Feature("state", "Estado del dispositivo", "Comparte batería, carga y estado de pantalla interactiva.")
    )
    private val handler = Handler(Looper.getMainLooper())
    private fun prefs(c: Context) = c.getSharedPreferences("android_control", Context.MODE_PRIVATE)
    fun enabled(c: Context, key: String) = prefs(c).getBoolean("enabled_$key", false)
    fun enable(c: Context, key: String, value: Boolean) {
        if (features.any { it.key == key }) prefs(c).edit().putBoolean("enabled_$key", value).commit()
    }
    fun allowed(c: Context): Set<String> = prefs(c).getStringSet("packages", emptySet())?.toSet() ?: emptySet()
    fun setAllowed(c: Context, packages: Set<String>) { prefs(c).edit().putStringSet("packages", packages.toSet()).commit() }
    fun launchable(c: Context): List<Pair<String, String>> {
        val pm = c.packageManager
        return pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }.sortedBy { it.second.lowercase() }
    }
    private var foreground = WeakReference<Activity>(null)
    private var clockCommand: String? = null
    fun resumed(activity: Activity) { foreground = WeakReference(activity) }
    fun paused(activity: Activity) { if (foreground.get() === activity) foreground.clear() }
    private val types = mapOf(
        "android_open_app" to "apps", "android_set_alarm" to "alarm", "android_set_timer" to "timer",
        "android_volume" to "volume",
        "android_state" to "state"
    )
    fun handles(type: String) = type in types
    private fun result(status: String, detail: String) = JSONObject().put("status", status).put("detail", detail)
        .put("phase", when (status) { "executed" -> "executed"; "request_sent", "unconfirmed" -> "unconfirmed"; else -> "error" })
    private fun unlocked(c: Context) = c.getSystemService(PowerManager::class.java).isInteractive &&
        !c.getSystemService(android.app.KeyguardManager::class.java).isKeyguardLocked
    fun execute(c: Context, id: String, type: String, payload: JSONObject) {
        val app = c.applicationContext
        fun reply(r: JSONObject) { EventSender.queueResponse(app, id, r) }
        handler.post {
            val key = types[type]
            if (key == null || !enabled(app, key)) {
                reply(result("blocked", "Función deshabilitada localmente")); return@post
            }
            try {
                when (type) {
                    "android_open_app" -> {
                        val pkg = payload.optString("packageName")
                        if (pkg !in allowed(app)) { reply(result("blocked", "Aplicación fuera de la lista permitida")); return@post }
                        val launch = app.packageManager.getLaunchIntentForPackage(pkg)
                        val activity = foreground.get()
                        if (launch == null) reply(result("not_supported", "Aplicación no disponible"))
                        else if (activity == null || !unlocked(app)) reply(result("blocked_android", "DeviceLink debe estar en primer plano y desbloqueado"))
                        else {
                            activity.startActivity(launch)
                            reply(result("request_sent", "Android recibió la solicitud de apertura. Visibilidad no verificada"))
                        }
                    }
                    "android_set_alarm", "android_set_timer" -> {
                        val activity = foreground.get()
                        if (activity !is MainActivity || !unlocked(app)) { reply(result("blocked_android", "Abrí la pantalla principal de DeviceLink con el teléfono desbloqueado")); return@post }
                        if (clockCommand != null) { reply(result("blocked", "Hay una solicitud de reloj pendiente")); return@post }
                        val label = payload.optString("label", "DeviceLink").take(80)
                        val intent = if (type == "android_set_alarm") {
                            val hour = payload.opt("hour") as? Number
                            val minute = payload.opt("minute") as? Number
                            if (hour == null || minute == null || hour.toDouble() != hour.toInt().toDouble() ||
                                minute.toDouble() != minute.toInt().toDouble() || hour.toInt() !in 0..23 || minute.toInt() !in 0..59) {
                                reply(result("invalid_parameters", "hour 0..23 y minute 0..59")); return@post
                            }
                            Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, hour.toInt())
                                .putExtra(AlarmClock.EXTRA_MINUTES, minute.toInt()).putExtra(AlarmClock.EXTRA_MESSAGE, label)
                        } else {
                            val seconds = payload.opt("seconds") as? Number
                            if (seconds == null || seconds.toDouble() != seconds.toInt().toDouble() || seconds.toInt() !in 1..86400) {
                                reply(result("invalid_parameters", "seconds 1..86400")); return@post
                            }
                            Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, seconds.toInt())
                                .putExtra(AlarmClock.EXTRA_MESSAGE, label)
                        }
                        intent.setPackage("com.sec.android.app.clockpackage")
                        if (intent.resolveActivity(app.packageManager) == null) reply(result("not_supported", "Reloj de Samsung no disponible para esta acción"))
                        else {
                            clockCommand = id
                            try { activity.startActivityForResult(intent, CLOCK_REQUEST) }
                            catch (e: Exception) { clockCommand = null; throw e }
                        }
                    }
                    "android_volume" -> {
                        val n = payload.opt("percent") as? Number
                        if (n == null || n.toDouble() != n.toInt().toDouble() || n.toInt() !in 0..100) {
                            reply(result("invalid_parameters", "percent 0..100")); return@post
                        }
                        val audio = app.getSystemService(AudioManager::class.java)
                        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                        val min = if (android.os.Build.VERSION.SDK_INT >= 28) audio.getStreamMinVolume(AudioManager.STREAM_MUSIC) else 0
                        val target = min + ((max - min) * n.toInt() / 100.0).let { kotlin.math.round(it).toInt() }
                        audio.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
                        val actual = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
                        reply(result(if (actual == target) "executed" else "blocked_android", "Volumen observado").put("level", actual).put("max", max).put("min", min))
                    }
                    "android_state" -> {
                        val battery = app.registerReceiver(null, android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                        reply(result("executed", "Estado leído")
                            .put("batteryLevel", battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1)
                            .put("batteryScale", battery?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1)
                            .put("plugged", battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0)
                            .put("interactive", app.getSystemService(PowerManager::class.java).isInteractive))
                    }
                    else -> reply(result("not_supported", "Comando no compatible"))
                }
            } catch (_: SecurityException) { reply(result("blocked_android", "Android denegó la operación")) }
            catch (_: android.content.ActivityNotFoundException) { reply(result("not_supported", "Aplicación de destino no disponible")) }
            catch (_: Exception) { reply(result("blocked_android", "Android no pudo completar la operación")) }
        }
    }
    private const val CLOCK_REQUEST = 864
    fun clockResult(c: Context, code: Int, resultCode: Int) {
        if (code != CLOCK_REQUEST) return
        val id = clockCommand ?: return
        clockCommand = null
        val r = if (resultCode == Activity.RESULT_OK) result("executed", "Reloj confirmó la creación")
            else result("unconfirmed", "El reloj no confirmó la creación")
        EventSender.queueResponse(c.applicationContext, id, r)
    }
}
