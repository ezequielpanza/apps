package com.chezteam.devicelink

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object RecurringTimers {
    private fun prefs(c: Context) = c.getSharedPreferences(EventSender.PREFS, Context.MODE_PRIVATE)
    private fun read(c: Context) = JSONArray(prefs(c).getString("recurring_rules", "[]"))
    private fun save(c: Context, rules: JSONArray) { prefs(c).edit().putString("recurring_rules", rules.toString()).apply() }
    fun command(c: Context, id: String, type: String, payload: JSONObject) {
        try {
            val rules = read(c)
            when (type) {
                "set_recurring_timer" -> {
                    val seconds = payload.getLong("intervalSeconds")
                    require(seconds in 1..604800) { "Intervalo entre 1 y 604800 segundos" }
                    require(rules.length() < 50) { "Límite de 50 timers" }
                    rules.put(JSONObject().put("id", id).put("intervalSeconds", seconds)
                        .put("text", payload.optString("text", "Monitoreo recurrente").take(3500))
                        .put("nextAt", System.currentTimeMillis() + seconds * 1000).put("paused", false))
                    save(c, rules)
                    EventSender.queueEvent(c, id, "rule_created", "Timer recurrente guardado: $id, cada $seconds segundos (${if (LocationFeatures.enabled(c, "recurring_timers")) "activo" else "suspendido en Configuración"})")
                }
                "list_recurring_timers" -> EventSender.queueEvent(c, id, "recurring_timers", rules.toString())
                "remove_recurring_timer" -> {
                    val kept = JSONArray(); val target = payload.getString("ruleId")
                    for (i in 0 until rules.length()) if (rules.getJSONObject(i).getString("id") != target) kept.put(rules.getJSONObject(i))
                    save(c, kept); EventSender.queueEvent(c, id, "rule_removed", "Timer eliminado: $target")
                }
                "pause_recurring_timer" -> {
                    val target = payload.getString("ruleId")
                    for (i in 0 until rules.length()) rules.getJSONObject(i).let {
                        if (it.getString("id") == target) it.put("paused", payload.optBoolean("paused", true)).put("nextAt", System.currentTimeMillis() + it.getLong("intervalSeconds") * 1000)
                    }
                    save(c, rules); EventSender.queueEvent(c, id, "rule_updated", "Timer actualizado: $target")
                }
            }
        } catch (e: Exception) { EventSender.queueEvent(c, id, "error", e.message ?: "Timer inválido") }
    }
    fun tick(c: Context) {
        val rules = read(c); val now = System.currentTimeMillis()
        for (i in 0 until rules.length()) {
            val rule = rules.getJSONObject(i); val interval = rule.getLong("intervalSeconds") * 1000
            if (!LocationFeatures.enabled(c, "recurring_timers") || rule.optBoolean("paused")) { rule.put("nextAt", now + interval); continue }
            val due = rule.getLong("nextAt")
            if (now < due) continue
            // Skip missed intervals rather than waking Work repeatedly after a suspension.
            rule.put("nextAt", due + ((now - due) / interval + 1) * interval)
            EventSender.queueEvent(c, rule.getString("id"), "recurring_timer", rule.getString("text") + "\nProgramado: " + java.time.Instant.ofEpochMilli(due), due.toString())
            AppLog.append(c, "Timer recurrente cumplido: ${rule.getString("id")}")
        }
        save(c, rules)
    }
}
