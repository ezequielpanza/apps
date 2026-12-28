package com.chezteam.devicelink

import android.content.Context
import org.json.JSONArray

/** Claim before side effects. Retain IDs across reconnects and process restarts. */
object CommandLedger {
    @Synchronized fun claim(c: Context, id: String): Boolean {
        if (id.length !in 1..256) return false
        val p = c.getSharedPreferences("command_ledger", Context.MODE_PRIVATE)
        val old = JSONArray(p.getString("ids", "[]"))
        val ids = (0 until old.length()).map { old.getString(it) }
        if (id in ids) return false
        val updated = JSONArray()
        (ids + id).takeLast(2048).forEach { updated.put(it) }
        return p.edit().putString("ids", updated.toString()).commit()
    }
}
