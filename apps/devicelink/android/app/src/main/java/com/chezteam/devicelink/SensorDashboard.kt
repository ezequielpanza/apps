package com.chezteam.devicelink

import android.content.Intent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.IntentFilter
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.BatteryManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import android.widget.TextView
import android.widget.Toast
import java.util.Locale
import kotlin.math.sqrt

/** Local preview: sensors are registered only while the dashboard is visible. */
class SensorDashboard(private val activity: MainActivity) : SensorEventListener {
    init {
        activity.findViewById<android.view.View>(R.id.copy_sensor_data).setOnClickListener {
            render()
            val data = listOf(R.id.gps_data, R.id.speed_data, R.id.motion_data, R.id.compass_data, R.id.battery_data)
                .joinToString("\n") { activity.findViewById<TextView>(it).text.toString() }
            val stamp = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.getDefault()).format(java.util.Date())
            activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("DeviceLink", "Actualizado: $stamp\n$data"))
            Toast.makeText(activity, "Datos copiados", Toast.LENGTH_SHORT).show()
        }
    }
    private val manager = activity.getSystemService(SensorManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private val linear = manager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
    private val acceleration = linear ?: manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    private val rotation = manager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
    private val gravity = FloatArray(3)
    private var initialized = false
    private val samples = java.util.ArrayDeque<Pair<Long, Double>>()
    private var heading: Double? = null
    private var headingAt = 0L
    private var compassAccuracy = SensorManager.SENSOR_STATUS_UNRELIABLE
    private val tick = object : Runnable {
        override fun run() { LocationFeatures.refresh(activity); render(); handler.postDelayed(this, 5000L) }
    }
    fun start() {
        stop()
        if (LocationFeatures.enabled(activity, "motion")) acceleration?.let { manager.registerListener(this, it, SensorManager.SENSOR_DELAY_UI) }
        if (LocationFeatures.enabled(activity, "heading")) rotation?.let { manager.registerListener(this, it, SensorManager.SENSOR_DELAY_UI) }
        LocationFeatures.showDashboard(activity, true) { render() }
        handler.post(tick)
    }
    fun stop() {
        handler.removeCallbacks(tick)
        manager.unregisterListener(this)
        samples.clear(); initialized = false; heading = null
        LocationFeatures.showDashboard(activity, false)
    }
    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {
        if (sensor.type == Sensor.TYPE_ROTATION_VECTOR) compassAccuracy = accuracy
    }
    override fun onSensorChanged(event: SensorEvent) {
        val now = SystemClock.elapsedRealtime()
        if (event.sensor == acceleration) {
            if (linear == null && !initialized) {
                event.values.copyInto(gravity, endIndex = 3); initialized = true
                return
            }
            var squared = 0.0
            for (i in 0..2) {
                val value = if (linear != null) event.values[i] else {
                    gravity[i] = 0.8f * gravity[i] + 0.2f * event.values[i]
                    event.values[i] - gravity[i]
                }
                squared += value.toDouble() * value
            }
            samples.addLast(now to sqrt(squared)); trim(now)
        } else if (event.sensor == rotation) {
            compassAccuracy = event.accuracy
            val matrix = FloatArray(9); val adjusted = FloatArray(9); val angles = FloatArray(3)
            SensorManager.getRotationMatrixFromVector(matrix, event.values)
            @Suppress("DEPRECATION")
            val screenRotation = activity.windowManager.defaultDisplay.rotation
            val axes = when (screenRotation) {
                Surface.ROTATION_90 -> SensorManager.AXIS_Y to SensorManager.AXIS_MINUS_X
                Surface.ROTATION_180 -> SensorManager.AXIS_MINUS_X to SensorManager.AXIS_MINUS_Y
                Surface.ROTATION_270 -> SensorManager.AXIS_MINUS_Y to SensorManager.AXIS_X
                else -> SensorManager.AXIS_X to SensorManager.AXIS_Y
            }
            SensorManager.remapCoordinateSystem(matrix, axes.first, axes.second, adjusted)
            SensorManager.getOrientation(adjusted, angles)
            heading = (Math.toDegrees(angles[0].toDouble()) + 360.0) % 360.0
            headingAt = now
        }
    }
    private fun trim(now: Long) {
        while (samples.isNotEmpty() && now - samples.first.first > 5000L) samples.removeFirst()
    }
    private fun format(pattern: String, vararg values: Any) = String.format(Locale.getDefault(), pattern, *values)
    private fun show(id: Int, text: String) { activity.findViewById<TextView>(id).text = text }
    private fun render() {
        val now = SystemClock.elapsedRealtime(); trim(now)
        val permission = LocationFeatures.permission(activity)
        val location = if (permission) LocationFeatures.dashboardLocation() else null
        val age = location?.let { (SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos) / 1e9 }
        val fresh = age != null && age in 0.0..(LocationFeatures.gpsInterval(activity) + 5).toDouble()
        val gpsEnabled = LocationFeatures.enabled(activity, "gps")
        val speedEnabled = LocationFeatures.enabled(activity, "speed")
        show(R.id.gps_data, when {
            !gpsEnabled -> "GPS · Desactivado en Configuración"
            !permission -> "GPS · Falta permiso de ubicación precisa"
            location == null -> "GPS · Esperando señal"
            else -> format("GPS · %.6f, %.6f\n%s · Lectura hace %.0f s%s", location.latitude, location.longitude,
                if (location.hasAccuracy()) format("Precisión ±%.1f m", location.accuracy) else "Precisión desconocida",
                age ?: 0.0, if (fresh) "" else " · Antigua")
        })
        show(R.id.speed_data, when {
            !speedEnabled -> "Velocidad · Desactivada"
            !permission -> "Velocidad · Sin permiso"
            !fresh || location == null -> "Velocidad · Sin lectura reciente"
            !location.hasSpeed() -> "Velocidad · No disponible"
            else -> format("Velocidad · %.1f km/h", location.speed * 3.6)
        })
        show(R.id.motion_data, when {
            !LocationFeatures.enabled(activity, "motion") -> "Movimiento · Desactivado en Configuración"
            acceleration == null -> "Movimiento · Sensor no disponible"
            samples.isEmpty() -> "Movimiento · Esperando muestras"
            else -> format("Movimiento promedio · %.2f m/s²\nVentana hasta 5 s · %d muestras\nAceleración sin gravedad%s", samples.map { it.second }.average(), samples.size, if (linear == null) " (estimada)" else "")
        })
        val compass = heading
        show(R.id.compass_data, when {
            !LocationFeatures.enabled(activity, "heading") -> "Brújula · Desactivada en Configuración"
            rotation == null -> "Brújula · Sensor no disponible"
            compass == null || now - headingAt > 5000 -> "Brújula · Esperando muestras"
            else -> {
                val cardinal = arrayOf("N", "NE", "E", "SE", "S", "SO", "O", "NO")[((compass + 22.5) / 45).toInt() % 8]
                format("Brújula magnética · %.0f° %s%s", compass, cardinal, if (compassAccuracy <= SensorManager.SENSOR_STATUS_ACCURACY_LOW) " · Precisión baja" else "")
            }
        })
        if (!LocationFeatures.enabled(activity, "battery")) {
            show(R.id.battery_data, "Batería · Desactivada en Configuración")
        } else {
            val battery = activity.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
            val plugged = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
            show(R.id.battery_data, if (level >= 0 && scale > 0) "Batería · ${level * 100 / scale}%${if (plugged) " · Conectado a corriente" else ""}" else "Batería · No disponible")
        }
    }
}
