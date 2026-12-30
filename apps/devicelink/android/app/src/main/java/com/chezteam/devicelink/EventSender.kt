package com.chezteam.devicelink

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

object EventSender {
    const val PREFS = "devicelink"; const val PROMPT = "prompt"; const val DUE_AT = "due_at"
    private const val JOBS = "requested_event_jobs"
    private val executor = Executors.newSingleThreadExecutor()
    private val liveInFlight = AtomicBoolean(false)

    private fun request(context: Context, kind: String, body: JSONObject): JSONObject {
        check(ConnectionState.enabled(context)) { "Comunicación desactivada" }
        return DeviceSocketTransport.request(kind, body)
    }

    fun sendLiveSample(context: Context, sample: JSONObject) {
        val live = sample.optString("phase") == "live"
        // Skip a sample if an earlier one is still queued or sending.
        if (live && !liveInFlight.compareAndSet(false, true)) return
        executor.execute {
            if (live && (!RemoteGpsConnection.canSendLive() || !LiveSession.isCurrent(sample.optString("sessionId")))) {
                liveInFlight.set(false)
                return@execute
            }
            try { request(context, "live", sample) }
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
            prefs.edit().putString(JOBS, jobs.toString()).commit()
            deliverDue(context)
        }
    }

    /** Apply a transport change only after its effect has been durably acknowledged. */
    fun respondThen(context: Context, id: String, response: JSONObject, done: () -> Unit) {
        executor.execute {
            try {
                val ack=request(context,"result",JSONObject().put("commandId",id).put("response",response))
                check(ack.optBoolean("accepted"))
                done()
            } catch (_: Exception) {
                queueResponse(context,id,JSONObject().put("phase","error").put("error","No se aplicó el cambio de transporte"))
            }
        }
    }

    fun queueResponse(context: Context, id: String, response: JSONObject) {
        executor.execute {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val jobs = JSONArray(prefs.getString(JOBS, "[]"))
            jobs.put(JSONObject().put("id", id).put("type", "response").put("response", response).put("text", "").put("dueAt", System.currentTimeMillis()))
            prefs.edit().putString(JOBS, jobs.toString()).commit()
            // Keep responses due immediately while offline; onOpen flushes them.
            if (RemoteGpsConnection.canSendLive()) deliverDue(context)
        }
    }

    fun hasLocalTimerDemand(c:Context):Boolean = pendingJobs(c).any {
        it.optString("type")=="timer" && EventActions.configured(c,"time_alarm",it.optString("id")) &&
            EventActions.get(c,"time_alarm",it.optString("id")).let { o -> o.speak || o.notify }
    }
    /** Process explicitly configured local timers without waiting for WSS. */
    fun tickLocal(c:Context) {
        if(!hasLocalTimerDemand(c)) return
        executor.execute {
            val p=c.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
            val jobs=JSONArray(p.getString(JOBS,"[]"));val keep=JSONArray();val now=System.currentTimeMillis()
            for(i in 0 until jobs.length()) {
                val j=jobs.getJSONObject(i);val id=j.optString("id");val due=j.optLong("dueAt")
                if(j.optString("type")=="timer" && due<=now && EventActions.configured(c,"time_alarm",id)) {
                    AppNotifications.show(c,id,"Temporizador cumplido",j.optString("text"))
                    TravelEvents.emit(c,"time_alarm",id,due,JSONObject().put("scheduledAt",due),"$id:$due")
                } else keep.put(j)
            }
            p.edit().putString(JOBS,keep.toString()).commit()
        }
    }
    fun cancelScheduled(c:Context,id:String) = executor.execute {
        val p=c.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
        val a=JSONArray(p.getString(JOBS,"[]"));val keep=JSONArray()
        for(i in 0 until a.length()) {
            val j=a.getJSONObject(i)
            if(j.optString("id")!=id || j.optString("type")!="timer" || j.optLong("dueAt")<=System.currentTimeMillis()) keep.put(j)
        }
        p.edit().putString(JOBS,keep.toString()).commit()
        EventActions.remove(c,"time_alarm",id)
    }

    fun pendingJobs(c:Context):List<JSONObject> {
        val a=JSONArray(c.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getString(JOBS,"[]"))
        return (0 until a.length()).map { a.getJSONObject(it) }
    }

    // Legacy receiver cannot emit an unsolicited event. Only ChatGPT commands create jobs.
    fun send(context: Context, complete: () -> Unit) = executor.execute {
        try { deliverDue(context) } finally { complete() }
    }

    private fun defer(job: JSONObject) {
        if(!job.has("originalDueAt")) job.put("originalDueAt",job.getLong("dueAt"))
        val attempts = (job.optInt("attempts", 0) + 1).coerceAtMost(6)
        job.put("attempts", attempts)
        job.put("dueAt", System.currentTimeMillis() + (30_000L shl (attempts - 1)).coerceAtMost(900_000L))
    }
    internal fun makeRetryDue(jobs:JSONArray,now:Long) {
        for(i in 0 until jobs.length()) {
            val j=jobs.getJSONObject(i)
            if(j.optInt("attempts")>0 && j.optLong("originalDueAt",0)<=now)
                j.put("dueAt",now)
        }
    }
    fun reconnected(context:Context, retryFailed:Boolean) = executor.execute {
        if(retryFailed) {
            val prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
            val jobs=JSONArray(prefs.getString(JOBS,"[]"))
            val now=System.currentTimeMillis()
            makeRetryDue(jobs,now)
            prefs.edit().putString(JOBS,jobs.toString()).commit()
        }
        deliverDue(context)
    }

    private fun deliverDue(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val jobs = JSONArray(prefs.getString(JOBS, "[]"))
        val pending = JSONArray()
        var blocked=false
        for (i in 0 until jobs.length()) {
            val job = jobs.getJSONObject(i)
            if (blocked || job.getLong("dueAt") > System.currentTimeMillis()) {
                if(job.optInt("attempts")>0) blocked=true
                pending.put(job); continue
            }
            if (!job.optBoolean("notified")) {
                if (job.getString("type") == "timer") AppNotifications.show(context, job.getString("id"), "Temporizador cumplido", job.getString("text"))
                job.put("notified", true)
            }
            try {
                if(job.getString("type")=="timer" && (TravelEvents.cloudEnabled(context,"time_alarm") || EventActions.configured(context,"time_alarm",job.getString("id")))) {
                    val due=job.getLong("dueAt")
                    TravelEvents.emit(context,"time_alarm",job.getString("id"),due,JSONObject().put("scheduledAt",due),
                        job.getString("id")+":"+due)
                    continue
                }
                if (job.getString("type") == "response") {
                    request(context, "result", JSONObject().put("commandId", job.getString("id")).put("response", job.getJSONObject("response")))
                    AppLog.append(context, "Respuesta de consulta enviada sin trigger")
                    continue
                }
                val response = request(context, "event", JSONObject()
                    .put("triggerId", job.getString("id")).put("triggerType", job.getString("type"))
                    .put("prompt", job.getString("text")).apply { if (job.has("occurrenceId")) put("occurrenceId", job.getString("occurrenceId")) })
                val deliveries = response.optJSONArray("deliveries") ?: JSONArray()
                var accepted = 0
                for (j in 0 until deliveries.length()) if (deliveries.getJSONObject(j).optBoolean("accepted")) accepted++
                AppLog.append(context, "Evento ${job.getString("type")} enviado: $accepted Work aceptaron la entrega")
                if (accepted < deliveries.length()) { defer(job); pending.put(job); blocked=true }
                else if (job.getString("type") == "recurring_timer") recurringPending.remove(job.getString("id"))
            } catch (_: Exception) {
                defer(job); pending.put(job); blocked=true
                AppLog.append(context, "Evento pendiente de envío; se reintentará")
            }
        }
        prefs.edit().putString(JOBS, pending.toString()).apply()
    }

    private fun dispatchCommands(context: Context, commands: JSONArray, ticket: Long): String {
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
            if(type=="app_version") {
                val result=runCatching { AppVersion.read(context) }.getOrElse {
                    JSONObject().put("known",false).put("phase","error").put("error","No se pudo leer el paquete instalado")
                }
                queueResponse(context,commandId,result)
                continue
            }
            if(type=="travel_events") {
                LocationFeatures.handler.post { TravelEvents.command(context,commandId,payload) };continue
            }
            if (type in setOf("get_settings","set_settings","route_start","route_pause","route_resume","route_stop","route_status","route_sync","route_rename")) {
                LocationFeatures.handler.post { RouteCommands.execute(context,commandId,type,payload) }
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
                        if (type == "start_live") LiveSession.start(context, id, payload, ticket)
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
                    LocationFeatures.command(context, command.getString("id"), type, payload, ticket)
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
        prefs.edit().putString(JOBS, jobs.toString()).commit()
        deliverDue(context)
        return outcome
    }

    fun socketCommand(context: Context, command: JSONObject, ticket: Long) {
        executor.execute {
            if (!ConnectionState.enabled(context)) return@execute
            try {
                dispatchCommands(context, JSONArray().put(command), ticket)
                DeviceSocketTransport.ack(command.getString("id"))
            } catch (_: Exception) { DeviceSocketTransport.reconnect() }
        }
    }

}
