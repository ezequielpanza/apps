package com.chezteam.devicelink

import android.content.Context
import org.json.JSONObject
import java.time.Instant

object RouteCommands {
    fun execute(c: Context, id: String, type: String, p: JSONObject) {
        if(type in setOf("get_settings","set_settings")) { RemoteSettings.command(c,id,type,p);return }
        fun reply(j: JSONObject) = EventSender.queueResponse(c,id,j)
        try {
            require(RemoteSettings.allowed(c)) { "Control remoto desactivado localmente" }
            when(type) {
                "route_start" -> {
                    val o=if(p.has("options")) RouteTracker.parseOptions(p.getJSONObject("options")) else RouteTracker.options(c)
                    val deadline=if(p.has("deadline")) Instant.parse(p.getString("deadline")).toEpochMilli()
                        else if(p.has("durationSeconds")) System.currentTimeMillis()+p.getLong("durationSeconds").also { require(it in 60..604800) }*1000
                        else RouteTracker.deadline(c) ?: (System.currentTimeMillis()+RouteTracker.durationMinutes(c)*60000)
                    val mode=if(p.has("deadline") || p.has("durationSeconds")) "duration" else TripAutomation.endMode(c)
                    val route=RouteTracker.start(c,o,if(mode=="duration") deadline else Long.MAX_VALUE,id,mode)
                    reply(JSONObject().put("phase","executed").put("routeId",route))
                }
                "route_pause","route_resume","route_stop" -> {
                    val route=p.getString("routeId")
                    RouteTracker.change(c,route,when(type) {"route_pause"->"paused";"route_resume"->"active";else->"ended"})
                    reply(JSONObject().put("phase","executed").put("routeId",route))
                }
                "route_rename" -> {
                    val route=p.getString("routeId")
                    require(p.has("name") && (p.isNull("name") || p.opt("name") is String)) { "Nombre inválido" }
                    require(p.opt("expectedRevision") is Number && p.getDouble("expectedRevision")==p.getLong("expectedRevision").toDouble() &&
                        p.getLong("expectedRevision")>=0) { "Revisión inválida" }
                    val updated=RouteTracker.rename(c,route,if(p.isNull("name")) null else p.getString("name"),p.getLong("expectedRevision"))
                    reply(JSONObject().put("phase","executed").put("routeId",route)
                        .put("name",updated.name ?: JSONObject.NULL).put("nameRevision",updated.nameRevision)
                        .put("cloudConfirmed",updated.nameRevision==updated.nameAcked))
                }
                "route_status" -> {
                    val cfg=TripAutomation.config(c)
                    reply(JSONObject().put("routes",RouteTracker.status(c)).put("automation",JSONObject()
                        .put("armed",TripAutomation.armed(c)).put("status",TripAutomation.status(c))
                        .put("suppressed",TripAutomation.suppressed(c)).put("endMode",TripAutomation.endMode(c))
                        .put("startKmh",cfg.startKmh).put("startSeconds",cfg.startSeconds)
                        .put("stopKmh",cfg.stopKmh).put("stopSeconds",cfg.stopSeconds)))
                }
                "route_sync" -> {
                    RouteTracker.requestSync(c,p.getString("routeId"),id)
                    // Completion is reported after durable ACKs for the requested route.
                }
            }
        } catch(e:Exception) { reply(JSONObject().put("phase","error").put("error",e.message ?: "Solicitud inválida")) }
    }
}
