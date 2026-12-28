package com.chezteam.devicelink

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

object TransportSettings {
    private fun prefs(c: Context) = c.getSharedPreferences("transport_settings", Context.MODE_PRIVATE)
    /** Remove only obsolete transport settings and the alarm scheduled by older builds. */
    fun migrate(c: Context) {
        prefs(c).edit().remove("websocket").commit()
        c.getSharedPreferences("connection_state", Context.MODE_PRIVATE).edit().remove("interval").commit()
        val old = PendingIntent.getBroadcast(c, 1034,
            Intent().setClassName(c, "com.chezteam.devicelink.CommandPollReceiver"),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        if (old != null) {
            c.getSystemService(AlarmManager::class.java).cancel(old)
            old.cancel()
        }
    }
    fun pingSeconds(c: Context) = prefs(c).getLong("ping_seconds", 60).let { if (it in listOf(30L,60L,120L,300L,600L)) it else 60L }
    fun setPing(c: Context, value: Long) {
        if (value in listOf(30L,60L,120L,300L,600L)) prefs(c).edit().putLong("ping_seconds",value).apply()
    }
    // Four-byte text messages and WebSocket frame headers, excluding TLS and IP.
    fun estimatedKb(seconds: Long) = 16.0 * 86400.0 / seconds / 1000.0
}
