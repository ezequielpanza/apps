package com.chezteam.devicelink

import android.content.Context
import android.net.TrafficStats
import android.os.Process
import java.time.LocalDate
import java.time.YearMonth

object ConnectionState {
    private fun prefs(c: Context) = c.getSharedPreferences("connection_state", Context.MODE_PRIVATE)
    fun enabled(c: Context) = prefs(c).getBoolean("enabled", true)
    fun setEnabled(c: Context, value: Boolean) { prefs(c).edit().putBoolean("enabled", value).apply() }
    fun interval(c: Context) = prefs(c).getLong("interval", 10L).let { if (it in listOf(5L,10L,30L,60L)) it else 10L }
    fun setInterval(c: Context, seconds: Long) { if (seconds in listOf(5L,10L,30L,60L)) prefs(c).edit().putLong("interval",seconds).apply() }
    fun status(c: Context, state: String) { prefs(c).edit().putString("status",state).apply() }
    fun status(c: Context) = prefs(c).getString("status", "Esperando conexión") ?: "Esperando conexión"
    // Android UID totals include network headers and all traffic attributed to this app.
    // The first sample establishes a baseline. After a reboot a decreasing counter starts a new baseline.
    @Synchronized fun sample(c: Context): String {
        val tx = TrafficStats.getUidTxBytes(Process.myUid())
        val rx = TrafficStats.getUidRxBytes(Process.myUid())
        if (tx < 0 || rx < 0) return "Android no ofrece el contador de red."
        val p = prefs(c)
        val day = LocalDate.now().toString()
        val month = YearMonth.now().toString()
        val oldTx = p.getLong("tx", -1)
        val oldRx = p.getLong("rx", -1)
        val dt = if (oldTx >= 0 && tx >= oldTx) tx-oldTx else 0L
        val dr = if (oldRx >= 0 && rx >= oldRx) rx-oldRx else 0L
        val sameDay = p.getString("day", "") == day
        val sameMonth = p.getString("month", "") == month
        val dayTx = (if (sameDay) p.getLong("dayTx",0) else 0L) + dt
        val dayRx = (if (sameDay) p.getLong("dayRx",0) else 0L) + dr
        val monthTx = (if (sameMonth) p.getLong("monthTx",0) else 0L) + dt
        val monthRx = (if (sameMonth) p.getLong("monthRx",0) else 0L) + dr
        p.edit().putLong("tx",tx).putLong("rx",rx).putString("day",day).putString("month",month)
            .putLong("dayTx",dayTx).putLong("dayRx",dayRx).putLong("monthTx",monthTx).putLong("monthRx",monthRx).apply()
        fun mb(n: Long) = String.format(java.util.Locale.getDefault(), "%.2f MB", n / 1_000_000.0)
        return "Hoy · Enviados ${mb(dayTx)} · Recibidos ${mb(dayRx)}\nMes · Enviados ${mb(monthTx)} · Recibidos ${mb(monthRx)}"
    }
}
