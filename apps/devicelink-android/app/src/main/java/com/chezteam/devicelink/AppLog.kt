package com.chezteam.devicelink

import android.content.Context
import android.content.SharedPreferences

object AppLog {
    private const val PREFS = "devicelink_log"
    private const val KEY = "lines"
    private const val MAX_LINES = 100

    @Synchronized
    fun append(context: Context, line: String) {
        val lines = read(context).toMutableList()
        lines += line
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY, lines.takeLast(MAX_LINES).joinToString("\n")).apply()
    }

    fun read(context: Context): List<String> = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        .getString(KEY, "")!!.lineSequence().filter { it.isNotBlank() }.toList()

    fun observe(context: Context, listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .registerOnSharedPreferenceChangeListener(listener)
    }

    fun stopObserving(context: Context, listener: SharedPreferences.OnSharedPreferenceChangeListener) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .unregisterOnSharedPreferenceChangeListener(listener)
    }
}
