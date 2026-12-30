package com.chezteam.devicelink

import android.content.Context
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

/** Local read-only projection. Opening the dashboard never requests sensors or cloud state. */
object PendingEvents {
    data class Row(val source:String,val id:String,val title:String,val detail:String)
    data class Snapshot(val rules:List<Row>,val delivery:List<Row>,val voiceStatus:String?)
    private fun date(ms:Long)=DateFormat.getDateTimeInstance(DateFormat.SHORT,DateFormat.SHORT).format(Date(ms))
    private fun remaining(ms:Long,now:Long)=if(ms<=now) "Vencido" else "Faltan ${((ms-now+999)/1000)} s"
    fun snapshot(c:Context,now:Long=System.currentTimeMillis()):Snapshot {
        val rows=mutableListOf<Row>();val seen=mutableSetOf<String>()
        fun add(source:String,id:String,title:String,detail:String) {
            val identity=if(source=="kind") "kind:$id" else "rule:$id"
            if(seen.add(identity)) rows.add(Row(source,id,title,detail))
        }
        val rules=TravelEvents.rules(c)
        val state=c.getSharedPreferences("travel_events",Context.MODE_PRIVATE)
        for(r in rules) {
            val id=r.getString("id");val kind=r.getString("kind")
            val poi=PoiStore.metadata(c,id)
            if(poi!=null) {
                add("poi",poi.getString("poiId"),poi.getString("name"),"Armado · ${poi.getString("condition")}")
                continue
            }
            val title=TravelEvents.kinds.firstOrNull { it.key==kind }?.title ?: kind
            val active=TravelEvents.enabled(c,kind)
            val done=state.getBoolean("done_$id",false)
            if(done) continue
            val action=EventActions.get(c,kind,id)
            val condition=if(kind=="time_alarm") {
                val at=r.optLong("atMillis");if(at>0 && at<Long.MAX_VALUE) "${date(at)} · ${remaining(at,now)}" else "Finalizado"
            } else "${r.optString("comparison")} ${r.optDouble("threshold")} " +
                (TravelEvents.kinds.firstOrNull { it.key==kind }?.unit ?: "")
            add("travel",id,title,"${if(active && (action.speak || action.notify)) "Armado" else "Pausado"} · $condition")
        }
        for(k in TravelEvents.kinds) if(TravelEvents.enabled(c,k.key) && rules.none { it.optString("kind")==k.key } &&
            k.key in setOf("trip_started","trip_ended","charger","connectivity","connection_lost","connection_restored"))
            add("kind",k.key,k.title,"Armado")
        for(r in LocationFeatures.existingRules(c)) {
            val id=r.getString("id");val kind=r.optString("kind")
            val on=LocationFeatures.enabled(c,kind)
            val detail=if(kind=="geofences") "${r.optString("transition","enter")} · ${r.optDouble("radiusMeters")} m"
                else "${r.optString("comparison")} · ${r.optDouble("thresholdKmh")} km/h"
            add("location",id,if(kind=="geofences") "Geocerca" else "Velocidad",
                "${if(r.optBoolean("done")) "Completado" else if(on) "Armado" else "Pausado"} · $detail")
        }
        for(r in RecurringTimers.existing(c)) {
            val id=r.getString("id");val at=r.optLong("nextAt")
            val on=LocationFeatures.enabled(c,"recurring_timers") && !r.optBoolean("paused")
            add("timer",id,"Temporizador recurrente",
                "${if(on) "Armado" else "Pausado"} · ${r.optLong("intervalSeconds")} s" +
                    if(on && at>0) " · ${remaining(at,now)}" else "")
        }
        val delivery=TravelEvents.queued(c).map { Row("outbox",it.getString("id"),it.getString("kind"),
            "Disparado · pendiente de ACK · ${date(it.getLong("measured"))}") }.toMutableList()
        for(j in EventSender.pendingJobs(c)) {
            val type=j.optString("type");val id=j.optString("id");val at=j.optLong("dueAt")
            if(type=="timer" && at>now) add("scheduled",id,"Temporizador","Armado · ${remaining(at,now)}")
            else if(type!="response" && type!="timer") delivery.add(Row("legacy_outbox",id,type,"Pendiente de entrega"))
            else if(type=="timer") delivery.add(Row("legacy_outbox",id,"Temporizador","Vencido · pendiente de procesar"))
        }
        return Snapshot(rows,delivery,EventActions.status(c))
    }
    fun cancel(c:Context,row:Row) {
        when(row.source) {
            "poi" -> {
                val p=PoiStore.get(c,row.id) ?: return
                PoiStore.save(c,p.put("armed",false))
            }
            "travel" -> {
                val rule=TravelEvents.rules(c).firstOrNull { it.optString("id")==row.id } ?: return
                TravelEvents.delete(c,row.id);EventActions.remove(c,rule.getString("kind"),row.id)
            }
            "location" -> LocationFeatures.removeExisting(c,row.id)
            "timer" -> { RecurringTimers.remove(c,row.id);EventActions.remove(c,"time_alarm",row.id) }
            "kind" -> { TravelEvents.setEnabled(c,row.id,false);EventActions.remove(c,row.id,"*") }
            "scheduled" -> EventSender.cancelScheduled(c,row.id)
            else -> return
        }
        LocationFeatures.refresh(c)
    }
}
