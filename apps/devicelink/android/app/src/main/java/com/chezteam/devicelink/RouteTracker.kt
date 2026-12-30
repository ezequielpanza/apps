package com.chezteam.devicelink

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.location.Location
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Explicit local demand. Points and their ACK state are committed to SQLite before network use. */
object RouteTracker {
    private class Store(c: Context) : SQLiteOpenHelper(c.applicationContext, "route_tracking.db", null, 3) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL("CREATE TABLE routes(id TEXT PRIMARY KEY, state TEXT NOT NULL, started INTEGER NOT NULL, deadline INTEGER NOT NULL, mode TEXT NOT NULL, policy TEXT NOT NULL, seconds INTEGER NOT NULL, meters REAL NOT NULL, notify INTEGER NOT NULL, command_id TEXT, sync_requested INTEGER NOT NULL DEFAULT 0, sync_command_id TEXT, end_mode TEXT NOT NULL DEFAULT 'duration', stop_kmh REAL NOT NULL DEFAULT 1, stop_seconds INTEGER NOT NULL DEFAULT 600, auto_started INTEGER NOT NULL DEFAULT 0, ended_at INTEGER NOT NULL DEFAULT 0, name TEXT, name_revision INTEGER NOT NULL DEFAULT 0, name_acked INTEGER NOT NULL DEFAULT 0)")
            db.execSQL("CREATE TABLE points(id TEXT PRIMARY KEY, route_id TEXT NOT NULL, seq INTEGER NOT NULL, measured INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, accuracy REAL NOT NULL, speed REAL, ack INTEGER NOT NULL DEFAULT 0, UNIQUE(route_id,seq))")
            db.execSQL("CREATE INDEX pending_points ON points(ack,route_id,seq)")

        }
        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
            require(oldVersion in 1..2 && newVersion==3)
            if(oldVersion<2) {
                db.execSQL("ALTER TABLE routes ADD COLUMN end_mode TEXT NOT NULL DEFAULT 'duration'")
                db.execSQL("ALTER TABLE routes ADD COLUMN stop_kmh REAL NOT NULL DEFAULT 1")
                db.execSQL("ALTER TABLE routes ADD COLUMN stop_seconds INTEGER NOT NULL DEFAULT 600")
                db.execSQL("ALTER TABLE routes ADD COLUMN auto_started INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE routes ADD COLUMN ended_at INTEGER NOT NULL DEFAULT 0")
            }
            db.execSQL("ALTER TABLE routes ADD COLUMN name TEXT")
            db.execSQL("ALTER TABLE routes ADD COLUMN name_revision INTEGER NOT NULL DEFAULT 0")
            db.execSQL("ALTER TABLE routes ADD COLUMN name_acked INTEGER NOT NULL DEFAULT 0")
        }
    }
    private var store: Store? = null
    @Synchronized private fun db(c: Context): SQLiteDatabase {
        if (store == null) store = Store(c)
        return store!!.writableDatabase
    }
    data class Options(val mode: String = "time", val seconds: Long = 300, val meters: Double = 500.0,
                       val policy: String = "local", val notify: Boolean = false) {
        fun valid() = mode in setOf("time","distance","both") && seconds in 60..86400 &&
            meters.isFinite() && meters in 100.0..100000.0 && policy in setOf("local","query","auto")
    }
    data class Route(val id: String, val state: String, val started: Long, val deadline: Long,
                     val options: Options, val commandId: String?, val syncRequested: Boolean,
                     val endMode: String, val stopKmh: Double, val stopSeconds: Long, val autoStarted: Boolean, val endedAt: Long, val name:String?, val nameRevision:Long, val nameAcked:Long)
    data class Point(val id: String, val route: String, val seq: Long, val measured: Long,
                     val lat: Double, val lon: Double, val accuracy: Double, val speed: Double?, val ack: Boolean) {
        fun json() = JSONObject().put("id",id).put("routeId",route).put("sequence",seq)
            .put("measuredAt",Instant.ofEpochMilli(measured).toString()).put("latitude",lat)
            .put("longitude",lon).put("accuracyMeters",accuracy).put("speedKmh",speed ?: JSONObject.NULL)
    }
    private fun cursorRoute(r: Cursor) = Route(r.getString(0),r.getString(1),r.getLong(2),r.getLong(3),
        Options(r.getString(4),r.getLong(6),r.getDouble(7),r.getString(5),r.getInt(8)==1),
        if (r.isNull(9)) null else r.getString(9),r.getInt(10)==1,r.getString(11),r.getDouble(12),r.getLong(13),r.getInt(14)==1,r.getLong(15),if(r.isNull(16)) null else r.getString(16),r.getLong(17),r.getLong(18))
    fun routes(c: Context): List<Route> = db(c).rawQuery("SELECT id,state,started,deadline,mode,policy,seconds,meters,notify,command_id,sync_requested,end_mode,stop_kmh,stop_seconds,auto_started,ended_at,name,name_revision,name_acked FROM routes ORDER BY started DESC",null).use { r ->
        buildList { while (r.moveToNext()) add(cursorRoute(r)) }
    }
    /** Compare-and-set prevents a stale local dialog or remote command overwriting a newer edit. */
    fun rename(c:Context,id:String,value:String?,expectedRevision:Long):Route {
        val name=RouteNames.normalize(value)
        val d=db(c)
        lateinit var result:Route
        d.beginTransaction()
        try {
            val current=routes(c).firstOrNull { it.id==id } ?: error("Ruta inexistente")
            require(current.nameRevision==expectedRevision) { "El nombre cambió. Actualizá la ruta antes de editar." }
            if(current.name!=name) {
                val v=ContentValues().apply {
                    if(name==null) putNull("name") else put("name",name)
                    put("name_revision",current.nameRevision+1)
                }
                d.update("routes",v,"id=?",arrayOf(id))
            }
            result=routes(c).first { it.id==id }
            d.setTransactionSuccessful()
        } finally { d.endTransaction() }
        if(result.options.policy=="auto" || result.syncRequested) RouteSync.kick(c)
        return result
    }
    fun ackName(c:Context,id:String,revision:Long) {
        db(c).execSQL("UPDATE routes SET name_acked=? WHERE id=? AND name_revision=? AND name_acked<?",
            arrayOf(revision,id,revision,revision))
    }
    fun needsNameSync(r:Route)=r.nameRevision>r.nameAcked
    fun nameMetadata(r:Route)=JSONObject().put("name",r.name ?: JSONObject.NULL).put("revision",r.nameRevision)
    fun active(c: Context) = routes(c).firstOrNull { it.state == "active" }
    private fun point(r: Cursor) = Point(r.getString(0),r.getString(1),r.getLong(2),r.getLong(3),r.getDouble(4),r.getDouble(5),r.getDouble(6),if(r.isNull(7)) null else r.getDouble(7),r.getInt(8)==1)
    fun points(c: Context, route: String): List<Point> = db(c).rawQuery("SELECT * FROM points WHERE route_id=? ORDER BY seq",arrayOf(route)).use { r ->
        buildList { while(r.moveToNext()) add(point(r)) }
    }
    fun pointsForPoi(c:Context,route:String):List<Point> = db(c).rawQuery(
        "SELECT * FROM points WHERE route_id=? ORDER BY seq LIMIT 5001",arrayOf(route)).use { r ->
        buildList { while(r.moveToNext()) add(point(r)) }
    }
    private fun last(c: Context, id: String): Point? = db(c).rawQuery("SELECT * FROM points WHERE route_id=? ORDER BY seq DESC LIMIT 1",arrayOf(id)).use { if(it.moveToFirst()) point(it) else null }
    fun lastPoint(c: Context, id: String): Point? = last(c,id)
    /** Sum of straight segments between recorded fixes. Unknown if there are gaps. */
    fun sampledDistance(c: Context, r: Route): Double? {
        val maxGap=maxOf(120000L,r.options.seconds*2000)
        return db(c).rawQuery("SELECT * FROM points WHERE route_id=? ORDER BY seq",arrayOf(r.id)).use { cursor ->
            var previous:Point?=null
            var total=0.0
            var segments=0
            while(cursor.moveToNext()) {
                val p=point(cursor)
                val a=previous
                if(a!=null) {
                    if(p.measured<=a.measured || p.measured-a.measured>maxGap) return@use null
                    val d=FloatArray(1)
                    Location.distanceBetween(a.lat,a.lon,p.lat,p.lon,d)
                    if(!d[0].isFinite()) return@use null
                    total+=d[0];segments++
                }
                previous=p
            }
            if(segments>0) total else null
        }
    }
    fun stats(c: Context, id: String): Pair<Long,Long> = db(c).rawQuery("SELECT COUNT(*),COALESCE(SUM(ack),0) FROM points WHERE route_id=?",arrayOf(id)).use {
        it.moveToFirst(); it.getLong(0) to it.getLong(1)
    }
    private fun prefs(c: Context) = c.getSharedPreferences("route_options",Context.MODE_PRIVATE)
    fun options(c: Context): Options = runCatching { parseOptions(JSONObject(prefs(c).getString("options","{}")!!)) }.getOrDefault(Options())
    fun durationMinutes(c: Context) = prefs(c).getLong("duration_minutes",60).coerceIn(1,10080)
    fun deadline(c: Context) = prefs(c).getLong("deadline",0).takeIf { it>0 }
    fun saveDuration(c: Context, minutes:Long, deadline:Long?) {
        require(minutes in 1..10080)
        prefs(c).edit().putLong("duration_minutes",minutes).putLong("deadline",deadline ?: 0).commit()
    }
    fun saveOptions(c: Context, o: Options) {
        require(o.valid())
        prefs(c).edit().putString("options", optionsJson(o).toString()).commit()
    }
    fun optionsJson(o: Options) = JSONObject().put("mode",o.mode).put("seconds",o.seconds)
        .put("meters",o.meters).put("policy",o.policy).put("notify",o.notify)
    fun parseOptions(j: JSONObject): Options {
        require(j.keys().asSequence().all { it in setOf("mode","seconds","meters","policy","notify") }) { "Campo de ruta inválido" }
        if(j.has("seconds")) require(j.opt("seconds") is Number && j.getDouble("seconds") == j.getLong("seconds").toDouble())
        if(j.has("meters")) require(j.opt("meters") is Number)
        if(j.has("notify")) require(j.opt("notify") is Boolean)
        return Options(j.optString("mode","time"),j.optLong("seconds",300),j.optDouble("meters",500.0),
            j.optString("policy","local"),j.optBoolean("notify",false)).also { require(it.valid()) { "Opciones de ruta inválidas" } }
    }
    private var windowStart = 0L
    private var nextAttempt = 0L
    private var acquisitionFailures=0
    private var windowRoute: String? = null
    private var lastElapsed = 0L
    @Synchronized fun start(c: Context, o: Options, deadline: Long, commandId: String? = null, endMode: String="duration", automatic: Boolean=false): String {
        require(endMode in setOf("duration","manual","stop"))
        require(o.valid() && (if(endMode=="duration") deadline > System.currentTimeMillis() && deadline-System.currentTimeMillis() <= 7*86400000L else deadline==Long.MAX_VALUE)) { "Límite inválido (máximo 7 días)" }
        require(LocationFeatures.permission(c)) { "Falta permiso de ubicación precisa" }
        require(active(c)==null) { "Ya hay un seguimiento activo" }
        val id=UUID.randomUUID().toString()
        val v=ContentValues().apply {
            put("id",id);put("state","active");put("started",System.currentTimeMillis());put("deadline",deadline)
            put("end_mode",endMode);put("auto_started",if(automatic) 1 else 0)
            val cfg=TripAutomation.config(c)
            put("stop_kmh",cfg.stopKmh);put("stop_seconds",cfg.stopSeconds)
            put("mode",o.mode);put("policy",o.policy);put("seconds",o.seconds);put("meters",o.meters);put("notify",if(o.notify) 1 else 0)
            if(commandId != null) put("command_id",commandId)
        }
        db(c).insertOrThrow("routes",null,v)
        routes(c).firstOrNull { it.id==id }?.let { TravelEvents.trip(c,"trip_started",it) }
        resetWindow(); TripAutomation.resetEvidence(); LocationFeatures.refresh(c); DeviceLinkService.start(c)
        return id
    }
    private fun resetWindow() { windowRoute=null; windowStart=0;nextAttempt=0;lastElapsed=0;acquisitionFailures=0 }
    @Synchronized fun change(c: Context, id: String, state: String, manual: Boolean=true) {
        require(state in setOf("active","paused","ended"))
        val r=routes(c).firstOrNull { it.id==id } ?: error("Ruta inexistente")
        require(r.state!="ended") { "La ruta terminó" }
        if(state=="active") {
            require(active(c)==null || active(c)?.id==id)
            require(r.deadline>System.currentTimeMillis() && LocationFeatures.permission(c))
        }
        if(manual && state in setOf("paused","ended")) TripAutomation.manualInterruption(c)
        if(state=="active" && manual) db(c).execSQL("UPDATE routes SET auto_started=0 WHERE id=?",arrayOf(id))
        if(state=="ended" && r.endMode=="stop") {
            val cfg=TripAutomation.config(c)
            db(c).execSQL("UPDATE routes SET state=?,ended_at=?,stop_kmh=?,stop_seconds=? WHERE id=?",
                arrayOf(state,System.currentTimeMillis(),cfg.stopKmh,cfg.stopSeconds,id))
        } else if(state=="ended") db(c).execSQL("UPDATE routes SET state=?,ended_at=? WHERE id=?",arrayOf(state,System.currentTimeMillis(),id))
        else db(c).execSQL("UPDATE routes SET state=? WHERE id=?",arrayOf(state,id))
        if(state=="ended") routes(c).firstOrNull { it.id==id }?.let { TravelEvents.trip(c,"trip_ended",it) }
        resetWindow();TripAutomation.resetEvidence();LocationFeatures.refresh(c)
        if(state=="active") DeviceLinkService.start(c)
        else if(!ConnectionState.enabled(c) && !LocationFeatures.hasLocalDemand(c))
            c.stopService(android.content.Intent(c,DeviceLinkService::class.java))
    }
    /** Change the ending of a manually started live trip only after a local action. */
    @Synchronized fun setManualEnding(c: Context, mode: String) {
        require(mode in setOf("manual","stop","duration"))
        val r=active(c)
        if(r!=null) {
            require(!r.autoStarted) { "El viaje automático termina por detención" }
            val limit=if(mode=="duration") deadline(c) ?: (System.currentTimeMillis()+durationMinutes(c)*60000) else Long.MAX_VALUE
            require(mode!="duration" || limit>System.currentTimeMillis()) { "La fecha límite ya pasó" }
            db(c).execSQL("UPDATE routes SET end_mode=?,deadline=? WHERE id=?",arrayOf(mode,limit,r.id))
        }
        TripAutomation.setEndMode(c,mode)
        TripAutomation.resetEvidence()
        LocationFeatures.refresh(c)
    }
    fun hasDemand(c: Context) = active(c) != null
    /** Called on the main looper, using monotonic time for acquisition windows. */
    fun interval(c: Context): Long {
        val r=active(c) ?: return 0
        val now=System.currentTimeMillis()
        if(now>=r.deadline || !LocationFeatures.permission(c)) return 0
        val elapsed=SystemClock.elapsedRealtime()
        if(windowRoute!=r.id) { windowRoute=r.id; windowStart=elapsed;nextAttempt=elapsed }
        if(elapsed<nextAttempt) return 0
        if(elapsed-windowStart>=75000 && windowStart!=0L) {
            val pause=minOf(120000L,30000L shl minOf(acquisitionFailures++,2))
            windowStart=0;nextAttempt=elapsed+pause;return 0
        }
        if(windowStart==0L) windowStart=elapsed
        val p=last(c,r.id)
        val timeDue=p?.let { it.measured+r.options.seconds*1000 } ?: now
        if(r.options.mode=="time" && now < timeDue-15000) {
            windowStart=0;nextAttempt=elapsed+(timeDue-15000-now);return 0
        }
        // Distance needs successive fixes. Faster valid motion shortens the interval.
        val speed=p?.speed ?: 0.0
        val adaptive=if(speed>=80) 1000L else if(speed>=20) 3000L else if(speed>=5) 5000L else 15000L
        return if(r.options.mode=="time") 1000 else minOf(adaptive,LocationFeatures.gpsInterval(c)*1000)
    }
    fun tick(c: Context) {
        val r=active(c) ?: return
        if(System.currentTimeMillis()>=r.deadline || !LocationFeatures.permission(c)) {
            change(c,r.id,"ended",manual=false);return
        }
        // Refresh only when the planned subscription changes.
        LocationFeatures.refresh(c)
    }
    fun accept(c: Context, l: Location) {
        val r=active(c) ?: return
        val now=System.currentTimeMillis()
        val ns=SystemClock.elapsedRealtimeNanos()
        if(now>=r.deadline) return
        val rejection=when {
            !l.hasAccuracy() || !l.accuracy.isFinite() || l.accuracy<=0 || l.accuracy>50 -> "ruta: precisión inválida"
            !l.latitude.isFinite() || l.latitude !in -90.0..90.0 || !l.longitude.isFinite() || l.longitude !in -180.0..180.0 -> "ruta: coordenadas inválidas"
            l.elapsedRealtimeNanos<=0 || l.elapsedRealtimeNanos>ns || ns-l.elapsedRealtimeNanos>5_000_000_000L -> "ruta: fix antiguo"
            l.time>now+1000 || l.time<r.started || l.elapsedRealtimeNanos<=lastElapsed -> "ruta: fecha o secuencia inválida"
            else -> null
        }
        if(rejection!=null) { GpsHealth.rejected(c,rejection,l);return }
        acquisitionFailures=0
        val p=last(c,r.id)
        if(p!=null && l.time<=p.measured) { GpsHealth.rejected(c,"ruta: fecha repetida",l);return }
        val speed=if(l.hasSpeed() && l.speed.isFinite() && l.speed in 0f..150f &&
            (!l.hasSpeedAccuracy() || (l.speedAccuracyMetersPerSecond.isFinite() && l.speedAccuracyMetersPerSecond<=3))) l.speed*3.6 else null
        var distance=0.0
        if(p!=null) {
            val d=FloatArray(1);Location.distanceBetween(p.lat,p.lon,l.latitude,l.longitude,d)
            distance=d[0].toDouble()
        }
        val timeDue=p==null || l.time-p.measured>=r.options.seconds*1000
        // Require displacement beyond the combined reported uncertainty.
        val distanceDue=p==null || distance>=r.options.meters+p.accuracy+l.accuracy
        val due=p==null || when(r.options.mode) { "time" -> timeDue; "distance" -> distanceDue; else -> timeDue || distanceDue }
        if(r.options.mode!="time") windowStart=SystemClock.elapsedRealtime()
        if(!due) return
        val v=ContentValues().apply {
            put("id",UUID.randomUUID().toString());put("route_id",r.id);put("seq",(p?.seq ?: 0)+1)
            put("measured",l.time);put("lat",l.latitude);put("lon",l.longitude);put("accuracy",l.accuracy.toDouble())
            if(speed==null) putNull("speed") else put("speed",speed)
        }
        db(c).insertOrThrow("points",null,v)
        lastElapsed=l.elapsedRealtimeNanos
        if(r.options.mode=="time") {windowStart=0;nextAttempt=SystemClock.elapsedRealtime()+maxOf(0L,l.time+r.options.seconds*1000-now-15000)}
        else {windowStart=SystemClock.elapsedRealtime();nextAttempt=windowStart}
        if(r.options.policy=="auto") RouteSync.kick(c)
    }
    fun requestSync(c: Context, id: String, commandId: String? = null) {
        val r=routes(c).firstOrNull { it.id==id } ?: error("Ruta inexistente")
        require(r.options.policy!="local") { "Ruta solo local" }
        db(c).execSQL("UPDATE routes SET sync_requested=1,sync_command_id=? WHERE id=?",arrayOf(commandId,id));RouteSync.kick(c)
    }
    fun eligible(c: Context): List<Route> = routes(c).filter { it.options.policy=="auto" || it.syncRequested }
    fun pending(c: Context, id: String): List<Point> = db(c).rawQuery("SELECT * FROM points WHERE route_id=? AND ack=0 ORDER BY seq LIMIT 10",arrayOf(id)).use { r ->
        buildList { while(r.moveToNext()) add(point(r)) }
    }
    fun eventState(c: Context, route:String) = prefs(c).getString("event_$route","sin eventos confirmados") ?: "sin eventos confirmados"
    fun saveEventState(c: Context, route:String, state:String) {
        if(state in setOf("disabled","scheduled","rate_limited")) prefs(c).edit().putString("event_$route",state).commit()
    }
    fun ack(c: Context, ids: List<String>) {
        val d=db(c);d.beginTransaction()
        try { for(id in ids) d.execSQL("UPDATE points SET ack=1 WHERE id=?",arrayOf(id));d.setTransactionSuccessful() } finally { d.endTransaction() }
    }
    fun finishSync(c: Context, id: String) {
        val command=db(c).rawQuery("SELECT sync_command_id FROM routes WHERE id=?",arrayOf(id)).use {
            if(it.moveToFirst() && !it.isNull(0)) it.getString(0) else null
        }
        db(c).execSQL("UPDATE routes SET sync_requested=0,sync_command_id=NULL WHERE id=?",arrayOf(id))
        if(command!=null) EventSender.queueResponse(c,command,JSONObject().put("phase","executed").put("routeId",id))
    }
    fun delete(c: Context, id: String) {
        require(routes(c).firstOrNull { it.id==id }?.state!="active") { "Terminá la ruta antes de borrarla" }
        val d=db(c);d.beginTransaction()
        try { d.execSQL("DELETE FROM points WHERE route_id=?",arrayOf(id));d.execSQL("DELETE FROM routes WHERE id=?",arrayOf(id));d.setTransactionSuccessful() } finally { d.endTransaction() }
    }
    fun status(c: Context): JSONArray = JSONArray().also { a -> routes(c).forEach { r ->
        val (count,acked)=stats(c,r.id)
        val stop=if(r.state!="ended" && r.endMode=="stop") TripAutomation.config(c) else null
        a.put(JSONObject().put("id",r.id).put("state",r.state).put("startedAt",Instant.ofEpochMilli(r.started).toString())
            .put("deadline",if(r.endMode=="duration") Instant.ofEpochMilli(r.deadline).toString() else JSONObject.NULL)
            .put("name",r.name ?: JSONObject.NULL).put("nameRevision",r.nameRevision).put("endMode",r.endMode).put("automatic",r.autoStarted).put("stopKmh",stop?.stopKmh ?: r.stopKmh).put("stopSeconds",stop?.stopSeconds ?: r.stopSeconds).put("options",optionsJson(r.options))
            .put("points",count).put("synced",acked).put("pending",count-acked)
            .put("lastPoint",last(c,r.id)?.let { JSONObject()
                .put("sequence",it.seq).put("measuredAt",Instant.ofEpochMilli(it.measured).toString())
                .put("accuracyMeters",it.accuracy) } ?: JSONObject.NULL))
    } }
}

/** No idle polling. Retry only durable pending batches, with bounded backoff. */
object RouteSync {
    private val executor=Executors.newSingleThreadScheduledExecutor()
    private val scheduled=AtomicBoolean(false)
    private var failures=0
    private var generation=0L
    @Synchronized fun wake(context:Context) {
        generation++;scheduled.set(false);failures=0
        kick(context)
    }
    @Synchronized
    fun kick(context: Context) {
        val c=context.applicationContext
        if(!ConnectionState.enabled(c) || !RemoteGpsConnection.canSendLive() || !scheduled.compareAndSet(false,true)) return
        val g=generation
        executor.execute { run(c,g) }
    }
    private fun run(c: Context,g:Long) {
        synchronized(this) { if(g!=generation) return }
        var retry=false
        try {
            if(!ConnectionState.enabled(c) || !RemoteGpsConnection.canSendLive()) return
            for(r in RouteTracker.eligible(c)) {
                val points=RouteTracker.pending(c,r.id)
                val namePending=RouteTracker.needsNameSync(r)
                if(points.isEmpty() && !namePending) {RouteTracker.finishSync(c,r.id);continue}
                // Replay one immutable point to carry metadata when all points were already acknowledged.
                val batch=if(points.isEmpty()) listOfNotNull(RouteTracker.lastPoint(c,r.id)) else points
                if(batch.isEmpty()) { RouteTracker.finishSync(c,r.id);continue }
                val body=JSONObject().put("routeId",r.id).put("notify",r.options.notify && points.isNotEmpty())
                    .put("commandId",r.commandId ?: JSONObject.NULL)
                    .put("points",JSONArray().also { a -> batch.forEach { a.put(it.json()) } })
                if(namePending) body.put("routeName",RouteTracker.nameMetadata(r))
                val response=DeviceSocketTransport.request("route_points",body)
                val ids=response.optJSONArray("acceptedIds") ?: error("Falta confirmación durable")
                val expected=batch.map { it.id }.toSet()
                val accepted=(0 until ids.length()).map { ids.getString(it) }.distinct()
                require(accepted.isNotEmpty() && accepted.all { it in expected })
                RouteTracker.ack(c,accepted)
                if(namePending) {
                    require(response.optLong("nameRevision",-1)==r.nameRevision) { "Falta confirmación del nombre" }
                    RouteTracker.ackName(c,r.id,r.nameRevision)
                }
                RouteTracker.saveEventState(c,r.id,response.optString("eventState"))
                failures=0
            }
        } catch (_: Exception) { retry=true;failures=(failures+1).coerceAtMost(6) }
        finally {
            synchronized(this) {
            if(g==generation) {
            scheduled.set(false)
            if(ConnectionState.enabled(c) && RemoteGpsConnection.canSendLive() &&
                RouteTracker.eligible(c).any { (RouteTracker.pending(c,it.id).isNotEmpty() || (RouteTracker.needsNameSync(it) && RouteTracker.lastPoint(c,it.id)!=null)) }) {
                val delay=if(retry) minOf(300L, 2L shl failures) else 1L
                if(scheduled.compareAndSet(false,true)) executor.schedule({ run(c,g) },delay,TimeUnit.SECONDS)
            }
            }
            }
        }
    }
}


