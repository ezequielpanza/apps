package com.chezteam.devicelink

import android.content.Context

object TransportSettings {
    private fun prefs(c: Context) = c.getSharedPreferences("transport_settings", Context.MODE_PRIVATE)
    fun websocket(c: Context) = prefs(c).getBoolean("websocket", false)
    fun setWebsocket(c: Context, value: Boolean) = prefs(c).edit().putBoolean("websocket", value).commit()
    fun pingSeconds(c: Context) = prefs(c).getLong("ping_seconds", 60).let { if (it in listOf(30L,60L,120L,300L,600L)) it else 60L }
    fun setPing(c: Context, value: Long) {
        if (value in listOf(30L,60L,120L,300L,600L)) prefs(c).edit().putLong("ping_seconds",value).apply()
    }
    // Two unfragmented text frames: 4-byte ping + 6-byte masked header, 4-byte pong + 2-byte header.
    fun estimatedKb(seconds: Long) = 16.0 * 86400.0 / seconds / 1000.0
}
