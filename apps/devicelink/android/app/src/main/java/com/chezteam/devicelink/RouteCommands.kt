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
                    val route=RouteTracker.start(c,o,deadline,id)
                    reply(JSONObject().put("phase","executed").put("routeId",route))
                }
                "route_pause","route_resume","route_stop" -> {
                    val route=p.getString("routeId")
                    RouteTracker.change(c,route,when(type) {"route_pause"->"paused";"route_resume"->"active";else->"ended"})
                    reply(JSONObject().put("phase","executed").put("routeId",route))
                }
                "route_status" -> reply(JSONObject().put("routes",RouteTracker.status(c)))
                "route_sync" -> {
                    RouteTracker.requestSync(c,p.getString("routeId"),id)
                    // Completion is reported after durable ACKs for the requested route.
                }
            }
        } catch(e:Exception) { reply(JSONObject().put("phase","error").put("error",e.message ?: "Solicitud inválida")) }
    }
}
