package com.chezteam.devicelink

import android.location.Location

/**
 * Independent of route recording and transport. Only measured, fresh GPS fixes
 * can advance the clock. Reported speed uncertainty and position uncertainty
 * bound the evidence; a missing fix never proves a stop.
 */
internal class StopEvidence {
    private var firstNs = 0L
    private var lastNs = 0L
    private var anchor: Location? = null
    var reason = "Esperando lectura válida"
        private set

    fun reset(message: String = "Esperando lectura válida") {
        firstNs = 0; lastNs = 0; anchor = null; reason = message
    }

    fun accept(l: Location, nowNs: Long, thresholdKmh: Double, seconds: Long): Boolean {
        val t = l.elapsedRealtimeNanos
        if (t <= 0 || t > nowNs || nowNs - t > 5_000_000_000L) {
            reset("Lectura antigua o sin tiempo válido"); return false
        }
        if (t <= lastNs) return false // duplicate or out-of-order fix
        if (lastNs != 0L && t - lastNs > 20_000_000_000L) reset("Se perdió continuidad GPS")
        if (!l.hasAccuracy() || !l.accuracy.isFinite() || l.accuracy !in 0.01f..25f ||
            !l.latitude.isFinite() || l.latitude !in -90.0..90.0 ||
            !l.longitude.isFinite() || l.longitude !in -180.0..180.0 ||
            !l.hasSpeed() || !l.speed.isFinite() || l.speed !in 0f..150f ||
            !l.hasSpeedAccuracy() || !l.speedAccuracyMetersPerSecond.isFinite() ||
            l.speedAccuracyMetersPerSecond !in 0f..maxOf(1f, (thresholdKmh / 3.6).toFloat().coerceAtMost(1.5f))) {
            reset("Velocidad o precisión insuficiente"); return false
        }
        if (l.speed * 3.6 >= thresholdKmh) {
            reset("Movimiento detectado"); return false
        }
        val a = anchor
        if (a != null) {
            val d = FloatArray(1)
            Location.distanceBetween(a.latitude, a.longitude, l.latitude, l.longitude, d)
            val allowance = a.accuracy + l.accuracy + thresholdKmh / 3.6 * ((t - firstNs) / 1e9)
            if (!d[0].isFinite() || d[0] > allowance) {
                reset("Desplazamiento detectado")
            }
        }
        if (firstNs == 0L) { firstNs = t; anchor = Location(l) }
        lastNs = t
        val elapsed = (t - firstNs) / 1_000_000_000L
        reason = "Detención · ${elapsed.coerceAtMost(seconds)} / $seconds s"
        return t - firstNs >= seconds * 1_000_000_000L
    }
}
