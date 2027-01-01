package com.chezteam.devicelink

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.location.Location
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.*

/** Local opt-in rules and an independently acknowledged, durable event outbox. */
object TravelEvents {
    data class Kind(val key:String,val title:String,val unit:String="",val initial:Double=0.0,
                    val min:Double=0.0,val max:Double=100.0,val gps:Boolean=false,val sensor:Int=0)
    val kinds=listOf(
        Kind("trip_started","Inicio de ruta"), Kind("trip_ended","Fin de ruta"),
        Kind("geofence_enter","Entrada de geocerca", "m",100.0,10.0,100000.0,true),
        Kind("geofence_exit","Salida de geocerca", "m",100.0,10.0,100000.0,true),
        Kind("speed_alarm","Alarma de velocidad","km/h",50.0,0.1,540.0,true),
        Kind("distance_alarm","Alarma de distancia","m",1000.0,1.0,1000000.0,true),
        Kind("altitude_alarm","Alarma de altura","m",1000.0,-500.0,20000.0,true),
        Kind("time_alarm","Alarma de tiempo","s",60.0,1.0,604800.0),
        Kind("battery_alarm","Alarma de batería","%",20.0,1.0,100.0),
        Kind("charger","Conexión o desconexión del cargador"),
        Kind("connectivity","Recuperación o cambio de red"),
        Kind("connection_lost","Pérdida de conexión"),
        Kind("connection_restored","Recuperación de conexión"),
        Kind("heading_change","Cambio de rumbo","°",30.0,1.0,180.0,true),
        Kind("acceleration","Aceleración brusca","m/s²",2.5,0.5,30.0,true),
        Kind("braking","Frenado brusco","m/s²",2.5,0.5,30.0,true),
        Kind("tilt","Inclinación","°",30.0,1.0,180.0,false,android.hardware.Sensor.TYPE_ROTATION_VECTOR),
        Kind("rotation","Rotación","°/s",60.0,1.0,1000.0,false,android.hardware.Sensor.TYPE_GYROSCOPE),
        Kind("pressure","Presión atmosférica","hPa",980.0,250.0,1100.0,false,android.hardware.Sensor.TYPE_PRESSURE),
        Kind("temperature","Temperatura ambiente","°C",30.0,-50.0,100.0,false,android.hardware.Sensor.TYPE_AMBIENT_TEMPERATURE),
        Kind("bluetooth_connected","Bluetooth conectado"),
        Kind("bluetooth_disconnected","Bluetooth desconectado"),
        Kind("audio_output","Cambio de salidas de audio disponibles"),
        Kind("audio_started","Inicio de reproducción de audio"),
        Kind("audio_stopped","Pausa o fin de reproducción de audio"),
        Kind("steps","Cada X pasos","pasos",500.0,1.0,100000.0,false,android.hardware.Sensor.TYPE_STEP_COUNTER),
        Kind("activity_change","Cambio de movimiento o reposo",sensor=android.hardware.Sensor.TYPE_STATIONARY_DETECT),
        Kind("screen_on","Pantalla encendida"), Kind("screen_off","Pantalla apagada"),
        Kind("volume_media","Volumen multimedia"), Kind("volume_ring","Volumen timbre"),
        Kind("volume_call","Volumen llamada"), Kind("volume_alarm","Volumen alarma"),
        Kind("ambient_above","Ruido por encima","dBFS",-35.0,-90.0,0.0),
        Kind("ambient_below","Ruido por debajo","dBFS",-45.0,-90.0,0.0),
        Kind("voice_started","Inicio de actividad vocal estimada","dBFS",-40.0,-90.0,0.0),
        Kind("voice_ended","Fin de actividad vocal estimada","dBFS",-40.0,-90.0,0.0)
    )
    private fun kind(key:String)=kinds.firstOrNull { it.key==key } ?: error("Evento desconocido")
    private fun prefs(c:Context)=c.getSharedPreferences("travel_events",Context.MODE_PRIVATE)
    fun cloudEnabled(c:Context,key:String)=prefs(c).getBoolean("enabled_${kind(key).key}",false)
    fun enabled(c:Context,key:String)=cloudEnabled(c,key) || EventActions.any(c,key)
    fun setEnabled(c:Context,key:String,on:Boolean) {
        val k=kind(key)
        require(!on || sensorAvailable(c,k)) { "Sensor no disponible" }
        require(!on || !k.gps || LocationFeatures.permission(c)) { "Falta permiso de ubicación precisa" }
        if(on && DeviceSignals.keys.contains(key)) {
            require(DeviceSignals.available(c,key)) { "Dispositivo o sensor no disponible" }
            require(DeviceSignals.permitted(c,key)) { "Falta permiso local de Android" }
            if(rules(c).none { it.optString("kind")==key }) save(c,defaultRule(key))
        }
        if(on && key in AudioEnvironment.keys && rules(c).none { it.optString("kind")==key }) save(c,defaultRule(key))
        if(on && key=="battery_alarm" && rules(c).none { it.optString("kind")==key }) save(c,defaultRule(key))
        if(key=="steps" && !on) c.getSharedPreferences("device_signals",Context.MODE_PRIVATE)
            .edit().remove("steps_active").commit()
        prefs(c).edit().putBoolean("enabled_$key",on).commit()
        EventActions.updateKindNotify(c,key,on)
    }
    private class Store(c:Context):SQLiteOpenHelper(c.applicationContext,"travel_events.db",null,2) {
        override fun onCreate(db:SQLiteDatabase) {
            db.execSQL("CREATE TABLE rules(id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL)")
            db.execSQL("CREATE TABLE outbox(id TEXT PRIMARY KEY, kind TEXT NOT NULL, measured INTEGER NOT NULL, data TEXT NOT NULL, priority INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0)")
            db.execSQL("CREATE TABLE emitted(id TEXT PRIMARY KEY)")
            historySchema(db)
        }
        private fun historySchema(db:SQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY,kind TEXT NOT NULL,rule TEXT NOT NULL,measured INTEGER NOT NULL,received INTEGER NOT NULL,data TEXT NOT NULL,delivery TEXT NOT NULL)")
            db.execSQL("CREATE INDEX IF NOT EXISTS history_kind ON history(kind,measured)")
        }
        override fun onUpgrade(db:SQLiteDatabase,oldVersion:Int,newVersion:Int) {
            if(oldVersion<2) historySchema(db)
        }
    }
    private var store:Store?=null
    @Synchronized private fun db(c:Context):SQLiteDatabase {
        if(store==null) store=Store(c)
        return store!!.writableDatabase
    }
    fun rules(c:Context):List<JSONObject> = db(c).rawQuery("SELECT data FROM rules ORDER BY rowid",null).use { cur ->
        buildList { while(cur.moveToNext()) add(JSONObject(cur.getString(0))) }
    }
    fun defaultRule(key:String):JSONObject {
        val k=kind(key)
        return JSONObject().put("id",UUID.randomUUID().toString()).put("kind",key).put("threshold",k.initial)
            .put("durationSeconds",0).put("cooldownSeconds",60).put("repeat",true)
            .put("comparison",if(key in setOf("battery_alarm","altitude_alarm","pressure","geofence_enter","geofence_exit")) "below" else "above")
            .put("mode",if(key=="distance_alarm") "traveled" else "threshold")
            .apply { if(key in setOf("charger","connectivity") || DeviceSignals.keys.contains(key) || key in AudioEnvironment.volumeKeys) put("edge","any") }
            .apply { if(key in AudioEnvironment.acousticKeys) { put("hysteresis",3.0);put("durationSeconds",1) } }
            .apply { if(key=="time_alarm") put("atMillis",System.currentTimeMillis()+60000) }
    }
    fun validate(r:JSONObject) {
        val k=kind(r.getString("kind"))
        require(runCatching { UUID.fromString(r.getString("id")) }.isSuccess) { "ID inválido" }
        require(k.key !in setOf("trip_started","trip_ended")) { "Este evento no requiere reglas" }
        if(k.key in setOf("charger","connectivity")) require(r.optString("edge","any") in
            if(k.key=="charger") setOf("any","connected","disconnected") else setOf("any","recovered","changed"))
        if(DeviceSignals.keys.contains(k.key)) require(r.optString("edge","any") in DeviceSignals.filters(k.key)) { "Filtro inválido" }
        if(k.key in AudioEnvironment.volumeKeys) require(r.optString("edge","any") in setOf("any","level","mute","unmute")) { "Filtro inválido" }
        if(k.key in AudioEnvironment.acousticKeys) {
            require(r.optDouble("hysteresis",3.0) in 1.0..20.0) { "Histéresis inválida" }
            require(r.optLong("durationSeconds",1) in 1..86400) { "Duración inválida" }
        }
        if(k.key=="steps") require(r.getDouble("threshold")==r.getLong("threshold").toDouble()) { "Pasos enteros" }
        require(r.getDouble("threshold").isFinite() && r.getDouble("threshold") in k.min..k.max) { "Umbral inválido" }
        if(k.key=="time_alarm") require(r.has("atMillis") && r.getLong("atMillis")>0 &&
            r.getDouble("threshold")==r.getLong("threshold").toDouble())
        require(r.optLong("durationSeconds",-1) in 0..86400 && r.optLong("cooldownSeconds",-1) in 30..86400) { "Tiempo inválido" }
        require(r.optString("comparison") in setOf("above","below")) { "Comparación inválida" }
        require(r.opt("repeat") is Boolean)
        require(!r.has("includeFix") || r.opt("includeFix") is Boolean)
        if(k.key.startsWith("geofence_") || (k.key=="distance_alarm" && r.optString("mode")=="reference")) {
            require(r.has("latitude") && r.has("longitude") && r.getDouble("latitude") in -90.0..90.0 &&
                r.getDouble("longitude") in -180.0..180.0) { "Faltan coordenadas válidas de referencia" }
        }
        if(k.key=="distance_alarm") require(r.optString("mode") in setOf("traveled","reference"))
    }
    @Synchronized fun save(c:Context,r:JSONObject) {
        validate(r)
        require(r.keys().asSequence().all { it in setOf("id","kind","threshold","durationSeconds","cooldownSeconds","repeat","comparison","mode","latitude","longitude","atMillis","edge","includeFix","hysteresis") }) { "Campo desconocido" }
        require(rules(c).size<100 || rules(c).any { it.getString("id")==r.getString("id") })
        db(c).execSQL("INSERT OR REPLACE INTO rules(id,kind,data) VALUES(?,?,?)",arrayOf(r.getString("id"),r.getString("kind"),r.toString()))
        evidence.remove(r.getString("id"))
        prefs(c).edit().remove("done_"+r.getString("id")).remove("last_"+r.getString("id")).commit()
    }
    @Synchronized fun delete(c:Context,id:String) {
        val kind=rules(c).firstOrNull { it.optString("id")==id }?.optString("kind")
        db(c).delete("rules","id=?",arrayOf(id));evidence.remove(id)
        if(kind!=null) EventActions.remove(c,kind,id)
    }
    fun sensorAvailable(c:Context,k:Kind):Boolean = k.sensor==0 ||
        c.getSystemService(android.hardware.SensorManager::class.java).getDefaultSensor(k.sensor)!=null
    fun activeRule(c:Context,r:JSONObject):Boolean {
        if(PoiStore.managed(c,r.getString("id")) && PoiStore.metadata(c,r.getString("id"))==null) return false
        if(PoiStore.managed(c,r.getString("id")) && !EventActions.stored(c,r.getString("kind"),r.getString("id"))) return false
        val a=EventActions.get(c,r.getString("kind"),r.getString("id"))
        return a.speak || a.notify
    }
    fun needsGps(c:Context):Boolean=rules(c).any { kind(it.getString("kind")).gps && activeRule(c,it) }
    fun fastGps(c:Context):Boolean=rules(c).any {
        it.optString("kind") in setOf("acceleration","braking","heading_change") && activeRule(c,it)
    }
    fun needsService(c:Context)=kinds.any { enabled(c,it.key) && (it.key in setOf("charger","connectivity") ||
        rules(c).any { r -> r.optString("kind")==it.key } ||
        it.key in setOf("connection_lost","connection_restored") ||
        (it.key=="time_alarm" && RecurringTimers.existing(c).isNotEmpty())) }
    private data class Evidence(var since:Long=0,var last:Long=0,var lat:Double=0.0,var lon:Double=0.0,
        var total:Double=0.0,var bearing:Double?=null,var speed:Double?=null,var latched:Boolean=false,
        var lastEmit:Long=0,var done:Boolean=false,var geoArmed:Boolean=false)
    private val evidence=mutableMapOf<String,Evidence>()
    private fun ev(id:String)=evidence.getOrPut(id){Evidence()}
    private fun distance(a:Double,b:Double,x:Double,y:Double):Double {
        val d1=Math.toRadians(x-a);val d2=Math.toRadians(y-b)
        val h=sin(d1/2).pow(2)+cos(Math.toRadians(a))*cos(Math.toRadians(x))*sin(d2/2).pow(2)
        return 6371000*2*asin(sqrt(h.coerceIn(0.0,1.0)))
    }
    fun angleDelta(a:Double,b:Double)=abs((a-b+540.0)%360.0-180.0)
    private fun condition(c:Context,r:JSONObject,value:Double,ok:Boolean,now:Long,measured:Long) {
        if(!value.isFinite()) return
        val id=r.getString("id");val e=ev(id)
        if(e.done || measured<=e.last) return
        val savedLast=prefs(c).getLong("last_$id",0)
        if(!r.optBoolean("repeat") && prefs(c).getBoolean("done_$id",false)) return
        if(e.last!=0L && measured-e.last>20_000_000_000L) { e.since=0;e.latched=false }
        e.last=measured
        if(!ok) {
            e.since=0
            val threshold=r.getDouble("threshold")
            val margin=max(0.1,abs(threshold)*0.05)
            val crossed=if(r.optString("comparison")=="below") value>threshold+margin else value<threshold-margin
            if(r.getString("kind").startsWith("geofence_") || crossed) e.latched=false
            return
        }
        if(e.since==0L) e.since=measured
        if(measured-e.since < r.optLong("durationSeconds")*1_000_000_000L) return
        if(e.latched && (!r.optBoolean("repeat") || now-e.lastEmit<r.optLong("cooldownSeconds",60)*1000)) return
        if(savedLast>0 && now-savedLast<r.optLong("cooldownSeconds",60)*1000) return
        if(e.lastEmit!=0L && now-e.lastEmit<r.optLong("cooldownSeconds",60)*1000) return
        emit(c,r.getString("kind"),id,now,JSONObject().put("value",value).put("unit",kind(r.getString("kind")).unit),
            if(!r.optBoolean("repeat")) "once:$id" else null)
        prefs(c).edit().putLong("last_$id",now).putBoolean("done_$id",!r.optBoolean("repeat")).commit()
        e.latched=true;e.lastEmit=now
        if(!r.optBoolean("repeat")) e.done=true
    }
    private fun compare(r:JSONObject,v:Double)=if(r.optString("comparison")=="below") v<r.getDouble("threshold") else v>r.getDouble("threshold")
    /** Called with fresh GPS callbacks only. Never uses route sample intervals. */
    fun location(c:Context,l:Location) {
        val nowNs=SystemClock.elapsedRealtimeNanos();val t=l.elapsedRealtimeNanos
        if(t<=0 || t>nowNs || nowNs-t>5_000_000_000L || !l.hasAccuracy() || !l.accuracy.isFinite() || l.accuracy !in 0.01f..25f) {
            for(r in rules(c).filter { kind(it.getString("kind")).gps }) {
                val e=ev(r.getString("id"))
                e.since=0;e.last=0;e.latched=false;e.bearing=null;e.speed=null;e.geoArmed=false
            }
            return
        }
        for(r in rules(c)) {
            val key=r.getString("kind");if(!activeRule(c,r) || !kind(key).gps) continue
            val e=ev(r.getString("id"));if(t<=e.last) continue
            val threshold=r.getDouble("threshold")
            val speed=if(l.hasSpeed() && l.speed.isFinite() && l.speed>=0 && l.hasSpeedAccuracy() &&
                l.speedAccuracyMetersPerSecond.isFinite() && l.speedAccuracyMetersPerSecond<=1.0f) l.speed.toDouble() else null
            val value:Double?=when(key) {
                "geofence_enter","geofence_exit" -> {
                    val d=distance(r.getDouble("latitude"),r.getDouble("longitude"),l.latitude,l.longitude)
                    val inside=d+l.accuracy<threshold
                    val outside=d-l.accuracy>threshold
                    if((key=="geofence_enter" && outside) || (key=="geofence_exit" && inside)) e.geoArmed=true
                    val ok=e.geoArmed && (if(key=="geofence_enter") inside else outside)
                    condition(c,r,d,ok,l.time,t)
                    if(e.latched) e.geoArmed=false
                    null
                }
                "distance_alarm" -> {
                    if(r.optString("mode")=="reference") distance(r.getDouble("latitude"),r.getDouble("longitude"),l.latitude,l.longitude)
                    else {
                        if(e.last>0 && t-e.last<=20_000_000_000L) {
                            val d=distance(e.lat,e.lon,l.latitude,l.longitude)
                            if(d>l.accuracy*2 && speed!=null && speed>0 && d<speed*(t-e.last)/1e9+l.accuracy*3) e.total+=d
                        }
                        e.lat=l.latitude;e.lon=l.longitude;e.total
                    }
                }
                "altitude_alarm" -> if(l.hasAltitude() && l.altitude.isFinite() &&
                    (android.os.Build.VERSION.SDK_INT<26 || l.hasVerticalAccuracy() && l.verticalAccuracyMeters<=20)) l.altitude else null
                "speed_alarm" -> speed?.times(3.6)
                "heading_change" -> if(speed!=null && speed>=2 && l.hasBearing() && l.hasBearingAccuracy() && l.bearingAccuracyDegrees<=15) {
                    val bearing=l.bearing.toDouble()
                    val delta=e.bearing?.let { angleDelta(it,bearing) }
                    if(e.bearing==null) { e.bearing=bearing;e.last=t }
                    delta
                } else {e.bearing=null;null}
                "acceleration","braking" -> {
                    val prev=e.speed;val dt=if(e.last>0) (t-e.last)/1e9 else 0.0;e.speed=speed
                    if(prev==null || speed==null) e.last=t
                    if(speed!=null && prev!=null && dt in 0.5..10.0) {
                        val a=(speed-prev)/dt
                        if(key=="braking") -a else a
                    } else null
                }
                else -> null
            }
            if(value!=null) {
                val previousEmit=e.lastEmit
                condition(c,r,value,compare(r,value),l.time,t)
                if(key=="heading_change" && e.lastEmit!=previousEmit) {
                    e.bearing=l.bearing.toDouble();e.since=0;e.latched=false
                }
            }
            else if(key in setOf("speed_alarm","altitude_alarm","heading_change","acceleration","braking")) {
                e.since=0;e.latched=false
            }
        }
    }
    fun scalar(c:Context,key:String,value:Double,measuredMs:Long,mono:Long=SystemClock.elapsedRealtimeNanos()) {
        if(!enabled(c,key) || !value.isFinite()) return
        for(r in rules(c).filter { it.getString("kind")==key && activeRule(c,it) })
            condition(c,r,value,compare(r,value),measuredMs,mono)
    }
    fun tick(c:Context) {
        val now=System.currentTimeMillis()
        if(enabled(c,"time_alarm")) for(r in rules(c).filter { it.getString("kind")=="time_alarm" && activeRule(c,it) }) {
            val e=ev(r.getString("id"));val due=r.optLong("atMillis",0)
            val interval=r.getDouble("threshold").toLong()*1000
            val first=if(due>0) due else 0L
            if(first==0L || now<first || e.done) continue
            val occurrence=if(r.optBoolean("repeat")) first+((now-first)/interval)*interval else first
            if(emit(c,"time_alarm",r.getString("id"),occurrence,JSONObject().put("scheduledAt",occurrence),
                    "$occurrence")) {
                if(!r.optBoolean("repeat")) e.done=true
                // Persist the next due time so restart does not replay a missed interval.
                r.put("atMillis",if(r.optBoolean("repeat")) occurrence+interval else Long.MAX_VALUE);save(c,r)
            }
        }
        flush(c)
    }
    /** State changes are edge-triggered. Initial state is a baseline. */
    private val edges=mutableMapOf<String,String>()
    fun edge(c:Context,key:String,value:String,details:JSONObject) {
        if(!enabled(c,key)) { edges.remove(key);return }
        val old=edges.put(key,value) ?: return
        if(old==value || (key=="connectivity" && value=="offline")) return
        val now=System.currentTimeMillis()
        val rs=rules(c).filter { it.optString("kind")==key }
        if(rs.isEmpty()) {
            emit(c,key,"device",now,details.put("previous",old).put("current",value));return
        }
        for(r in rs) {
            if(!activeRule(c,r)) continue
            val match=when(r.optString("edge","any")) {
                "connected" -> value!="desconectado"
                "disconnected" -> value=="desconectado"
                "recovered" -> old=="offline"
                "changed" -> old!="offline"
                else -> true
            }
            val id=r.getString("id");val p=prefs(c)
            if(!match || (!r.optBoolean("repeat") && p.getBoolean("done_$id",false))) continue
            val last=p.getLong("last_$id",0)
            if(last>0 && now-last<r.optLong("cooldownSeconds",60)*1000) continue
            if(emit(c,key,id,now,JSONObject(details.toString()).put("previous",old).put("current",value),
                    if(!r.optBoolean("repeat")) "once:$id" else null))
                p.edit().putLong("last_$id",now).putBoolean("done_$id",!r.optBoolean("repeat")).commit()
        }
    }
    fun trip(c:Context,key:String,route:RouteTracker.Route) {
        if(!enabled(c,key)) return
        val stamp=if(key=="trip_started") route.started else route.endedAt
        val data=JSONObject().put("routeId",route.id).put("timestamp",stamp)
        val l=LocationFeatures.dashboardLocation()
        if(l!=null && l.hasAccuracy() && l.accuracy<=25 &&
            SystemClock.elapsedRealtimeNanos()-l.elapsedRealtimeNanos in 0..5_000_000_000L)
            data.put("location",JSONObject().put("latitude",l.latitude).put("longitude",l.longitude)
                .put("accuracyMeters",l.accuracy).put("measuredAt",l.time))
        if(key=="trip_ended") {
            val stats=RouteTracker.stats(c,route.id)
            data.put("durationSeconds",((stamp-route.started).coerceAtLeast(0))/1000)
                .put("points",stats.first).put("distanceMeters",RouteTracker.sampledDistance(c,route) ?: JSONObject.NULL)
        }
        emit(c,key,route.id,stamp,data,"${route.id}:$key")
    }
    fun history(c:Context,kind:String?=null,before:Long?=null,limit:Int=50)=EventHistory.list(db(c),c,kind,before,limit)
    fun clearHistory(c:Context)=EventHistory.clear(db(c))
    fun pruneHistory(c:Context)=EventHistory.prune(db(c),c)
    @Synchronized fun emit(c:Context,key:String,ruleId:String,measured:Long,data:JSONObject,stable:String?=null):Boolean {
        if(!enabled(c,key)) return false
        val id=stable?.let { UUID.nameUUIDFromBytes(it.toByteArray(StandardCharsets.UTF_8)).toString() } ?: UUID.randomUUID().toString()
        val options=EventActions.get(c,key,ruleId)
        PoiStore.metadata(c,ruleId)?.let { data.put("poi",it) }
        if(!options.speak && !options.notify) return false
        val d=db(c);d.beginTransaction()
        try {
            val exists=d.rawQuery("SELECT 1 FROM emitted WHERE id=?",arrayOf(id)).use { it.moveToFirst() }
            if(exists) return false
            d.execSQL("INSERT INTO emitted(id) VALUES(?)",arrayOf(id))
            EventHistory.record(d,id,key,ruleId,measured,data)
            EventHistory.prune(d,c)
            if(options.notify) {
                insertCloud(d,id,key,ruleId,measured,data)
                EventHistory.delivery(d,id,"pending")
            } else if(EventHistory.sync(c)) {
                val safe=EventHistory.list(d,c,key,null,100).firstOrNull { it.optString("id")==id }?.optJSONObject("data") ?: JSONObject()
                val body=JSONObject().put("eventId",id).put("ruleId",ruleId).put("measuredAt",measured).put("data",safe)
                insertCloud(d,id,key,ruleId,measured,safe)
                d.execSQL("UPDATE outbox SET data=? WHERE id=?",arrayOf(body.put("_historyOnly",true).put("_retentionDays",EventHistory.days(c)).toString(),id))
                EventHistory.delivery(d,id,"pending")
            }
            d.setTransactionSuccessful()
        } finally { d.endTransaction() }
        if(options.speak) EventActions.play(c,id,key,options,measured)
        if(options.notify || EventHistory.sync(c)) flush(c)
        return true
    }
    private fun insertCloud(d:SQLiteDatabase,id:String,key:String,ruleId:String,measured:Long,data:JSONObject) {
        val body=JSONObject().put("eventId",id).put("ruleId",ruleId).put("measuredAt",measured).put("data",data)
        d.execSQL("INSERT OR IGNORE INTO outbox(id,kind,measured,data,priority) VALUES(?,?,?,?,?)",
            arrayOf(id,key,measured,body.toString(),if(key.startsWith("trip_") || key.startsWith("connection_")) 1 else 0))
    }
    @Synchronized fun playbackReceipt(c:Context,key:String,eventId:String,measured:Long,phase:String,reason:String?) {
        val id=UUID.nameUUIDFromBytes(("$eventId:playback").toByteArray(StandardCharsets.UTF_8)).toString()
        val d=db(c);d.beginTransaction()
        try {
            val exists=d.rawQuery("SELECT 1 FROM emitted WHERE id=?",arrayOf(id)).use { it.moveToFirst() }
            if(!exists) {
                d.execSQL("INSERT INTO emitted(id) VALUES(?)",arrayOf(id))
                insertCloud(d,id,key,eventId,System.currentTimeMillis(),JSONObject().put("phase","tts_playback")
                    .put("originalEventId",eventId).put("originalMeasuredAt",measured).put("playback",phase)
                    .apply { if(reason!=null) put("reason",reason) })
            }
            d.setTransactionSuccessful()
        } finally { d.endTransaction() }
        flush(c)
    }
    fun queued(c:Context):List<JSONObject> = db(c).rawQuery(
        "SELECT id,kind,measured,attempts FROM outbox ORDER BY measured,rowid LIMIT 100",null).use { cur ->
        buildList { while(cur.moveToNext()) add(JSONObject().put("id",cur.getString(0)).put("kind",cur.getString(1))
            .put("measured",cur.getLong(2)).put("attempts",cur.getInt(3))) }
    }
    private val executor=Executors.newSingleThreadExecutor()
    private val sending=AtomicBoolean(false)
    /** A response with eventId is a durable server ACK, not proof of a chat message. */
    internal fun drain(c:Context,now:Long,send:(String,JSONObject)->JSONObject) {
        val d=db(c)
        repeat(20) {
            val row=d.rawQuery("SELECT id,kind,data,attempts,next_at FROM outbox ORDER BY priority DESC,measured,rowid LIMIT 1",
                null).use {
                if(it.moveToFirst() && it.getLong(4)<=now) listOf(it.getString(0),it.getString(1),it.getString(2),it.getInt(3).toString()) else null
            } ?: return
            val (id,key,body,attempt)=row
            try {
                val parsed=JSONObject(body)
                val historyOnly=parsed.optBoolean("_historyOnly")
                if(historyOnly && !EventHistory.sync(c)) {
                    d.delete("outbox","id=?",arrayOf(id));EventHistory.delivery(d,id,"local");return@repeat
                }
                val retention=parsed.optInt("_retentionDays",EventHistory.days(c))
                parsed.remove("_historyOnly");parsed.remove("_retentionDays")
                val response=send("event",JSONObject().put("triggerId",id).put("triggerType",key)
                    .put("occurrenceId",id).put("prompt",parsed.toString()).put("historyOnly",historyOnly).put("retentionDays",retention))
                check(response.optString("eventId").isNotBlank()) { "Sin ACK durable" }
                d.delete("outbox","id=?",arrayOf(id))
                EventHistory.delivery(d,id,"cloud_stored")
                VoiceActivity.ack(c,key,System.currentTimeMillis())
            } catch (_:Exception) {
                val n=(attempt.toInt()+1).coerceAtMost(6)
                d.execSQL("UPDATE outbox SET attempts=?,next_at=? WHERE id=?",
                    arrayOf(n,now+(30000L shl (n-1)).coerceAtMost(900000),id))
                return
            }
        }
    }
    /** A newly authenticated channel may retry failed work, never future scheduled work. */
    fun wake(c:Context) {
        val app=c.applicationContext
        executor.execute {
            db(app).execSQL("UPDATE outbox SET next_at=0 WHERE attempts>0")
            if(sending.compareAndSet(false,true)) {
                try { drain(app,System.currentTimeMillis()) { kind,body -> DeviceSocketTransport.request(kind,body) } }
                finally { sending.set(false) }
            }
        }
    }
    fun flush(c:Context) {
        if(!ConnectionState.enabled(c) || DeviceSocketTransport.status()!="Conectado" || !sending.compareAndSet(false,true)) return
        val app=c.applicationContext
        executor.execute {
            try { drain(app,System.currentTimeMillis()) { kind,body -> DeviceSocketTransport.request(kind,body) } }
            finally {sending.set(false)}
        }
    }
    fun pending(c:Context)=db(c).rawQuery("SELECT COUNT(*) FROM outbox",null).use { it.moveToFirst();it.getLong(0) }
    fun command(c:Context,id:String,p:JSONObject) {
        try {
            check(RemoteSettings.allowed(c)) { "Control remoto desactivado localmente" }
            if(p.optString("action")!="poi") {
                for(idKey in listOf("ruleId")) if(p.has(idKey)) require(!PoiStore.managed(c,p.optString(idKey))) { "Usá el menú de puntos" }
                p.optJSONObject("rule")?.let { require(!PoiStore.managed(c,it.optString("id"))) { "Usá el menú de puntos" } }
            }
            val result=when(p.optString("action")) {
                "poi" -> PoiStore.command(c,p.getJSONObject("poi"))
                "list" -> JSONObject().put("rules",JSONArray(rules(c).filterNot { PoiStore.managed(c,it.getString("id")) })).put("enabled",JSONObject().apply {
                    kinds.forEach { put(it.key,enabled(c,it.key)) }
                }).put("pending",pending(c)).put("legacyLocation",JSONArray(LocationFeatures.existingRules(c)))
                    .put("legacyTimers",JSONArray(RecurringTimers.existing(c)))
                "audio_status" -> AudioEnvironment.status(c)
                "gps_diagnostics" -> GpsHealth.summary(c)
                "actions_get" -> EventActions.get(c,p.getString("kind"),p.optString("ruleId","*")).json()
                "actions_set" -> {
                    val key=p.getString("kind");val rid=p.optString("ruleId","*")
                    EventActions.save(c,key,rid,EventActions.parse(p.getJSONObject("actions")))
                    JSONObject().put("applied",true).put("actions",EventActions.get(c,key,rid).json())
                }
                "actions_reset" -> {
                    EventActions.remove(c,p.getString("kind"),p.optString("ruleId","*"));JSONObject().put("applied",true)
                }
                "enable" -> {setEnabled(c,p.getString("kind"),p.getBoolean("enabled"));JSONObject().put("applied",true)}
                "save" -> {
                    val patch=p.getJSONObject("rule")
                    val rule=rules(c).firstOrNull { it.optString("id")==patch.optString("id") }?.let { JSONObject(it.toString()) }
                        ?: defaultRule(patch.getString("kind"))
                    require(rule.getString("kind")==patch.getString("kind"))
                    for(k in patch.keys()) rule.put(k,patch.get(k))
                    save(c,rule);JSONObject().put("applied",true).put("ruleId",rule.getString("id"))
                }
                "delete" -> {delete(c,p.getString("ruleId"));JSONObject().put("applied",true)}
                "legacy_update" -> {
                    val id=p.getString("ruleId");val value=p.getDouble("value")
                    if(p.getString("source")=="timer") {
                        require(value==value.toLong().toDouble());RecurringTimers.update(c,id,value.toLong())
                    } else {require(p.getString("source")=="location");LocationFeatures.updateExisting(c,id,value)}
                    JSONObject().put("applied",true)
                }
                "legacy_delete" -> {
                    val id=p.getString("ruleId")
                    if(p.getString("source")=="timer") RecurringTimers.remove(c,id)
                    else {require(p.getString("source")=="location");LocationFeatures.removeExisting(c,id)}
                    JSONObject().put("applied",true)
                }
                else -> error("Acción inválida")
            }
            if(LocationFeatures.hasLocalDemand(c) || ConnectionState.enabled(c)) DeviceLinkService.start(c)
            else c.stopService(android.content.Intent(c,DeviceLinkService::class.java))
            LocationFeatures.refresh(c)
            EventSender.queueResponse(c,id,result.put("phase","applied"))
        } catch(e:Exception) {EventSender.queueResponse(c,id,JSONObject().put("phase","error").put("error",e.message ?: "Regla inválida"))}
    }
    fun stopped() { evidence.clear();edges.clear() }
}
