package com.chezteam.devicelink

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

object EventSender {
    const val PREFS = "devicelink"; const val PROMPT = "prompt"; const val DUE_AT = "due_at"
    private const val SERVER_URL = "https://devicelink-pair.ezequielpanza.chatgpt.site"
    private const val JOBS = "requested_event_jobs"
    private val executor = Executors.newSingleThreadExecutor()
    private val inFlight = AtomicBoolean(false)
    private val liveInFlight = AtomicBoolean(false)

    private fun request(context: Context, path: String, body: JSONObject? = null): JSONObject {
        check(ConnectionState.enabled(context)) { "Comunicación desactivada" }
        if (TransportSettings.websocket(context)) {
            val kind = when (path) {
                "/api/device/result" -> "result"
                "/api/events/trigger" -> "event"
                "/api/device/live" -> "live"
                else -> error("HTTP deshabilitado en modo WebSocket")
            }
            return DeviceSocketTransport.request(kind, body ?: error("Falta cuerpo"))
        }
        val token = DeviceCredentialStore.read(context) ?: error("Dispositivo sin vincular")
        return NetworkGate.withConnection(context, URL("$SERVER_URL$path")) { connection ->
            JSONObject(DeviceHttp.execute(connection, token, body?.toString()))
        }
    }

    fun sendLiveSample(context: Context, sample: JSONObject) {
        val live = sample.optString("phase") == "live"
        // Skip a sample if an earlier one is still queued or sending.
        if (live && !liveInFlight.compareAndSet(false, true)) return
        executor.execute {
            try { request(context, "/api/device/live", sample) }
            catch (_: Exception) { AppLog.append(context, "No se pudo enviar la muestra en vivo") }
            finally { if (live) liveInFlight.set(false) }
        }
    }

    private val recurringPending = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    fun queueEvent(context: Context, id: String, type: String, text: String, occurrenceId: String? = null) {
        val immediate = setOf("get_location", "get_speed", "rule_created", "location_rules", "rule_removed", "recurring_timers", "recurring_timer_created", "recurring_timer_removed", "recurring_timer_paused", "rule_updated", "error")
        if (type in immediate) {
            val response = try { JSONObject(text.substringAfter(": ", text)) } catch (_: Exception) { JSONObject().put(if (type == "error") "error" else "text", text) }
            queueResponse(context, id, response)
            return
        }
        if (type == "recurring_timer" && !recurringPending.add(id)) return
        executor.execute {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val jobs = JSONArray(prefs.getString(JOBS, "[]"))
            if (type == "recurring_timer" && (0 until jobs.length()).any { jobs.getJSONObject(it).optString("id") == id && jobs.getJSONObject(it).optString("type") == type }) {
                deliverDue(context)
                return@execute
            }
            val job = JSONObject().put("id", id).put("type", type).put("text", text.take(4000)).put("dueAt", System.currentTimeMillis())
            if (occurrenceId != null) job.put("occurrenceId", occurrenceId)
            jobs.put(job)
            prefs.edit().putString(JOBS, jobs.toString()).apply()
            deliverDue(context)
        }
    }

    fun queueResponse(context: Context, id: String, response: JSONObject) {
        executor.execute {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val jobs = JSONArray(prefs.getString(JOBS, "[]"))
            jobs.put(JSONObject().put("id", id).put("type", "response").put("response", response).put("text", "").put("dueAt", System.currentTimeMillis()))
            prefs.edit().putString(JOBS, jobs.toString()).apply()
            deliverDue(context)
        }
    }

    // Legacy receiver cannot emit an unsolicited event. Only ChatGPT commands create jobs.
    fun send(context: Context, complete: () -> Unit) = executor.execute {
        try { deliverDue(context) } finally { complete() }
    }

    private fun defer(job: JSONObject) {
        val attempts = (job.optInt("attempts", 0) + 1).coerceAtMost(6)
        job.put("attempts", attempts)
        job.put("dueAt", System.currentTimeMillis() + (30_000L shl (attempts - 1)).coerceAtMost(900_000L))
    }

    private fun deliverDue(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val jobs = JSONArray(prefs.getString(JOBS, "[]"))
        val pending = JSONArray()
        for (i in 0 until jobs.length()) {
            val job = jobs.getJSONObject(i)
            if (job.getLong("dueAt") > System.currentTimeMillis()) { pending.put(job); continue }
            if (!job.optBoolean("notified")) {
                if (job.getString("type") == "timer") AppNotifications.show(context, job.getString("id"), "Temporizador cumplido", job.getString("text"))
                job.put("notified", true)
            }
            try {
                if (job.getString("type") == "response") {
                    request(context, "/api/device/result", JSONObject().put("commandId", job.getString("id")).put("response", job.getJSONObject("response")))
                    AppLog.append(context, "Respuesta de consulta enviada sin trigger")
                    continue
                }
                val response = request(context, "/api/events/trigger", JSONObject()
                    .put("triggerId", job.getString("id")).put("triggerType", job.getString("type"))
                    .put("prompt", job.getString("text")).apply { if (job.has("occurrenceId")) put("occurrenceId", job.getString("occurrenceId")) })
                val deliveries = response.optJSONArray("deliveries") ?: JSONArray()
                var accepted = 0
                for (j in 0 until deliveries.length()) if (deliveries.getJSONObject(j).optBoolean("accepted")) accepted++
                AppLog.append(context, "Evento ${job.getString("type")} enviado: $accepted Work aceptaron la entrega")
                if (accepted < deliveries.length()) { defer(job); pending.put(job) }
                else if (job.getString("type") == "recurring_timer") recurringPending.remove(job.getString("id"))
            } catch (_: Exception) {
                defer(job); pending.put(job)
                AppLog.append(context, "Evento pendiente de envío; se reintentará")
            }
        }
        prefs.edit().putString(JOBS, pending.toString()).apply()
    }

    private fun dispatchCommands(context: Context, commands: JSONArray): String {
        var outcome = "Sin comandos pendientes"
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val jobs = JSONArray(prefs.getString(JOBS, "[]"))
        for (i in 0 until commands.length()) {
            val command = commands.getJSONObject(i)
            val type = command.optString("type")
            val payload = command.optJSONObject("payload") ?: JSONObject()
            val commandId = command.optString("id")
            if (commandId.isBlank() || !CommandLedger.claim(context, commandId)) continue
            if (command.has("expiresAt") && runCatching {
                java.time.Instant.parse(command.getString("expiresAt")).toEpochMilli() <= System.currentTimeMillis()
            }.getOrDefault(true)) {
                queueResponse(context, commandId, JSONObject().put("phase", "error").put("error", "Orden caducada"))
                continue
            }
            if (AndroidControl.handles(type)) {
                AndroidControl.execute(context, commandId, type, payload)
                outcome = "Solicitud de control recibida"
                continue
            }
            when (type) {
                "start_live", "stop_live" -> {
                    val id = command.getString("id")
                    LocationFeatures.handler.post {
                        if (type == "start_live") LiveSession.start(context, id, payload)
                        else {
                            LiveSession.stop(context)
                            queueResponse(context, id, JSONObject().put("phase", "stopped"))
                        }
                    }
                    outcome = "Solicitud recibida: $type"
                }
                "ping", "timer" -> {
                    val delay = if (type == "timer") payload.optLong("delaySeconds", 10) else 0
                    if (delay !in 0..604800) {
                        queueResponse(context, commandId, JSONObject().put("status", "invalid_parameters").put("detail", "Duración inválida"))
                        outcome = "Timer rechazado: duración inválida"
                        continue
                    }
                    jobs.put(JSONObject().put("id", command.getString("id")).put("type", type)
                        .put("text", if (type == "ping") "pong" else payload.optString("text", "Timer completado"))
                        .put("dueAt", System.currentTimeMillis() + delay * 1000))
                    outcome = if (type == "ping") "Ping recibido" else "Timer programado: $delay segundos"
                }
                "get_location", "get_speed", "set_geofence", "set_speed_alarm", "list_location_rules", "remove_location_rule" -> {
                    LocationFeatures.command(context, command.getString("id"), type, payload)
                    outcome = "Solicitud recibida: $type"
                }
                "set_recurring_timer", "list_recurring_timers", "remove_recurring_timer", "pause_recurring_timer" -> {
                    LocationFeatures.handler.post { RecurringTimers.command(context, command.getString("id"), type, payload) }
                    outcome = "Solicitud recibida: $type"
                }
                "message" -> {
                    val text = payload.optString("text", "")
                    AppNotifications.show(context, command.getString("id"), "Mensaje de ChatGPT", text)
                    queueResponse(context, command.getString("id"), JSONObject().put("received", true).put("text", text))
                    outcome = "Mensaje recibido: $text"
                }
                "speak_text" -> {
                    val text = payload.optString("text", "").trim()
                    if (text.isEmpty() || text.length > 500) {
                        queueResponse(context, command.getString("id"), JSONObject().put("error", "El texto debe tener entre 1 y 500 caracteres").put("phase", "error"))
                        outcome = "Voz rechazada: texto inválido"
                    } else {
                        VoiceOutput.speakRemote(context, command.getString("id"), text)
                        outcome = "Voz recibida: pendiente de reproducción"
                    }
                }
                else -> {
                    queueResponse(context, commandId, JSONObject().put("status", "not_supported").put("detail", "Comando desconocido"))
                    outcome = "Comando no compatible"
                }
            }
        }
        prefs.edit().putString(JOBS, jobs.toString()).apply()
        deliverDue(context)
        return outcome
    }

    fun socketCommand(context: Context, command: JSONObject) {
        executor.execute {
            if (!ConnectionState.enabled(context) || !TransportSettings.websocket(context)) return@execute
            try {
                dispatchCommands(context, JSONArray().put(command))
                DeviceSocketTransport.ack(command.getString("id"))
            } catch (_: Exception) { DeviceSocketTransport.reconnect() }
        }
    }

    fun checkCommands(context: Context, complete: (String) -> Unit) {
        if (TransportSettings.websocket(context)) { complete("Transporte WebSocket activo"); return }
        if (!inFlight.compareAndSet(false, true)) { complete("Consulta en curso"); return }
        executor.execute {
            var outcome = "Sin comandos pendientes"
            try {
                // This authenticated endpoint updates last_seen and returns pending commands in the same Beat.
                val commands = request(context, DeviceHttp.BEAT_PATH).optJSONArray("commands") ?: JSONArray()
                if (ConnectionState.enabled(context) && !TransportSettings.websocket(context))
                    outcome = dispatchCommands(context, commands)

            } catch (_: Exception) { outcome = "No se pudo consultar DeviceLink" }
            finally { inFlight.set(false); complete(outcome) }
        }
    }
}
