package com.chezteam.devicelink

import android.content.Context
import org.json.JSONObject

/** Local action overrides. Existing notification switches remain the default for old rules. */
object EventActions {
    data class Options(val speak:Boolean=false,val text:String="",val notify:Boolean=false,
                       val confirm:Boolean=false,val ttlSeconds:Long=120) {
        fun json()=JSONObject().put("speak",speak).put("text",text).put("notify",notify)
            .put("confirm",confirm).put("ttlSeconds",ttlSeconds)
    }
    private fun prefs(c:Context)=c.getSharedPreferences("event_actions",Context.MODE_PRIVATE)
    private fun key(kind:String,id:String)=if(id=="*") "kind:$kind" else "rule:$kind:$id"
    fun stored(c:Context,kind:String,id:String)=prefs(c).contains(key(kind,id))
    fun configured(c:Context,kind:String,id:String)=stored(c,kind,id) || stored(c,kind,"*")
    fun get(c:Context,kind:String,id:String="*"):Options {
        val raw=prefs(c).getString(key(kind,id),null)
            ?: if(id!="*") prefs(c).getString(key(kind,"*"),null) else null
        val j=raw?.let { runCatching { JSONObject(it) }.getOrNull() }
            ?: return Options(notify=TravelEvents.cloudEnabled(c,kind) || legacyDefault(c,kind,id))
        return Options(j.optBoolean("speak"),j.optString("text"),j.optBoolean("notify"),
            j.optBoolean("confirm"),j.optLong("ttlSeconds",120))
    }
    private fun legacyDefault(c:Context,kind:String,id:String):Boolean {
        if(!id.startsWith("cmd_")) return false
        return when(kind) {
            "time_alarm" -> RecurringTimers.existing(c).any { it.optString("id")==id } ||
                EventSender.pendingJobs(c).any { it.optString("id")==id && it.optString("type")=="timer" }
            "geofence_enter","geofence_exit","speed_alarm" -> LocationFeatures.existingRules(c).any { it.optString("id")==id }
            else -> false
        }
    }
    fun parse(j:JSONObject):Options {
        require(j.keys().asSequence().all { it in setOf("speak","text","notify","confirm","ttlSeconds") }) { "Campo de acción desconocido" }
        for(k in listOf("speak","notify","confirm")) require(!j.has(k) || j.opt(k) is Boolean)
        require(!j.has("text") || j.opt("text") is String)
        require(!j.has("ttlSeconds") || j.opt("ttlSeconds") is Number && j.getDouble("ttlSeconds")==j.getLong("ttlSeconds").toDouble())
        val o=Options(j.optBoolean("speak"),j.optString("text",""),j.optBoolean("notify"),
            j.optBoolean("confirm"),j.optLong("ttlSeconds",120))
        require(o.text.length<=500 && (!o.speak || o.text.isNotBlank())) { "El texto hablado debe tener 1 a 500 caracteres" }
        require(o.ttlSeconds in 5..86400 && (!o.confirm || o.notify && o.speak)) { "Caducidad o confirmación inválida" }
        return o
    }
    fun save(c:Context,kind:String,id:String,o:Options) {
        require(TravelEvents.kinds.any { it.key==kind } && id.length in 1..200)
        parse(o.json())
        val k=TravelEvents.kinds.first { it.key==kind }
        require(!(o.speak || o.notify) || TravelEvents.sensorAvailable(c,k)) { "Sensor no disponible" }
        if((o.speak || o.notify) && kind in DeviceSignals.keys) {
            require(DeviceSignals.available(c,kind)) { "Hardware no disponible" }
            require(DeviceSignals.permitted(c,kind)) { "Falta permiso local de Android" }
        }
        require(!(o.speak || o.notify) || !k.gps || LocationFeatures.permission(c)) { "Falta permiso de ubicación" }
        if(id=="*") {
            if((o.speak || o.notify) && DeviceSignals.keys.contains(kind)) {
                require(DeviceSignals.permitted(c,kind)) { "Falta permiso local de Android" }
                if(TravelEvents.rules(c).none { it.optString("kind")==kind }) TravelEvents.save(c,TravelEvents.defaultRule(kind))
            }
            if((o.speak || o.notify) && kind in AudioEnvironment.keys &&
                TravelEvents.rules(c).none { it.optString("kind")==kind }) TravelEvents.save(c,TravelEvents.defaultRule(kind))
            if(o.speak && kind=="battery_alarm" && TravelEvents.rules(c).none { it.optString("kind")==kind })
                TravelEvents.save(c,TravelEvents.defaultRule(kind))
            TravelEvents.setEnabled(c,kind,o.notify)
        }
        else require(TravelEvents.rules(c).any { it.optString("id")==id && it.optString("kind")==kind } ||
            LocationFeatures.existingRules(c).any {
                val k=if(it.optString("kind")!="geofences") "speed_alarm"
                    else if(it.optString("transition")=="exit") "geofence_exit" else "geofence_enter"
                it.optString("id")==id && k==kind
            } || kind=="time_alarm" && (RecurringTimers.existing(c).any { it.optString("id")==id } ||
                EventSender.pendingJobs(c).any { it.optString("id")==id && it.optString("type")=="timer" })) { "Regla inexistente" }
        prefs(c).edit().putString(key(kind,id),o.json().toString()).commit()
    }
    fun updateKindNotify(c:Context,kind:String,on:Boolean) {
        val p=prefs(c);val k=key(kind,"*")
        val raw=p.getString(k,null) ?: return
        val j=JSONObject(raw).put("notify",on)
        if(!on) j.put("confirm",false)
        p.edit().putString(k,j.toString()).commit()
    }
    fun remove(c:Context,kind:String,id:String) { prefs(c).edit().remove(key(kind,id)).commit() }
    fun any(c:Context,kind:String):Boolean = prefs(c).all.any { (k,v) ->
        (k=="kind:$kind" || k.startsWith("rule:$kind:")) && v is String &&
            runCatching { val j=JSONObject(v);j.optBoolean("speak") || j.optBoolean("notify") }.getOrDefault(false)
    }
    fun play(c:Context,eventId:String,kind:String,o:Options,measured:Long) {
        if(!o.speak) return
        val expiry=measured.coerceAtMost(System.currentTimeMillis())+o.ttlSeconds*1000
        VoiceOutput.speakLocal(c,o.text,eventId,expiry) { phase,reason ->
            val p=prefs(c)
            p.edit().putString("last_status", "$kind · $phase${reason?.let { " · $it" } ?: ""}")
                .putLong("last_at",System.currentTimeMillis()).commit()
            if(o.confirm && o.notify) {
                // A separate, explicitly requested playback receipt. Never interpreted as a chat message.
                TravelEvents.playbackReceipt(c,kind,eventId,measured,phase,reason)
            }
        }
    }
    fun status(c:Context)=prefs(c).getString("last_status",null)
}
