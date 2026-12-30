package com.chezteam.devicelink

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.nio.charset.StandardCharsets
import java.io.InputStream
import java.io.OutputStream
import android.util.Xml
import org.xmlpull.v1.XmlPullParser

/** Private local catalogue. Only explicitly armed points create GPS rules. */
object PoiStore {
    const val LIMIT=1000
    const val ARMED_LIMIT=20
    const val MAX_BYTES=16_000_000
    private class Store(c:Context):SQLiteOpenHelper(c.applicationContext,"poi.db",null,1) {
        override fun onCreate(d:SQLiteDatabase) {
            d.execSQL("CREATE TABLE pois(id TEXT PRIMARY KEY, data TEXT NOT NULL)")
            d.execSQL("CREATE TABLE managed(rule_id TEXT PRIMARY KEY, poi_id TEXT NOT NULL)")
        }
        override fun onUpgrade(d:SQLiteDatabase,old:Int,new:Int)=error("Migración no soportada")
    }
    private var store:Store?=null
    @Synchronized private fun db(c:Context):SQLiteDatabase {
        if(store==null) store=Store(c)
        return store!!.writableDatabase
    }
    private fun prefs(c:Context)=c.getSharedPreferences("poi_consent",Context.MODE_PRIVATE)
    fun remoteAllowed(c:Context)=RemoteSettings.allowed(c) && prefs(c).getBoolean("remote",false)
    fun remoteConsent(c:Context)=prefs(c).getBoolean("remote",false)
    fun setRemote(c:Context,on:Boolean) { prefs(c).edit().putBoolean("remote",on).commit() }
    fun ruleId(id:String)=UUID.nameUUIDFromBytes(("devicelink-poi:"+id).toByteArray(StandardCharsets.UTF_8)).toString()
    fun all(c:Context):List<JSONObject> = db(c).rawQuery("SELECT data FROM pois ORDER BY rowid DESC",null).use { cur ->
        buildList { while(cur.moveToNext()) add(JSONObject(cur.getString(0))) }
    }
    fun get(c:Context,id:String)=db(c).rawQuery("SELECT data FROM pois WHERE id=?",arrayOf(id)).use {
        if(it.moveToFirst()) JSONObject(it.getString(0)) else null
    }
    fun managed(c:Context,id:String):Boolean {
        val u=runCatching { UUID.fromString(id) }.getOrNull() ?: return false
        if(u.version()!=3) return false
        return db(c).rawQuery("SELECT 1 FROM managed WHERE rule_id=?",arrayOf(id)).use { it.moveToFirst() }
    }
    fun template():JSONObject=JSONObject().put("id",UUID.randomUUID().toString()).put("name","")
        .put("latitude",0.0).put("longitude",0.0).put("category","General").put("group","")
        .put("description","").put("radiusMeters",500.0).put("boundaryMeters",25.0)
        .put("condition","approach").put("armed",false).put("speak",false).put("text","").put("notify",false)
    private fun finite(j:JSONObject,k:String,range:ClosedFloatingPointRange<Double>):Double {
        val n=j.opt(k) as? Number ?: error("$k inválido")
        return n.toDouble().also { require(it.isFinite() && it in range) { "$k fuera de rango" } }
    }
    fun validate(j:JSONObject):JSONObject {
        val fields=setOf("id","name","latitude","longitude","category","group","description","radiusMeters",
            "boundaryMeters","condition","armed","speak","text","notify")
        require(j.keys().asSequence().all { it in fields }) { "Campo desconocido" }
        val v=template()
        for(k in j.keys()) v.put(k,j.get(k))
        require(runCatching { UUID.fromString(v.getString("id")) }.isSuccess) { "ID inválido" }
        for((k,max) in mapOf("name" to 120,"category" to 80,"group" to 120,"description" to 2000,"text" to 500)) {
            require(v.opt(k) is String && v.getString(k).length<=max) { "$k inválido" }
        }
        require(v.getString("name").isNotBlank() && v.getString("category").isNotBlank()) { "Falta nombre o categoría" }
        finite(v,"latitude",-90.0..90.0);finite(v,"longitude",-180.0..180.0)
        val radius=finite(v,"radiusMeters",10.0..100000.0)
        val boundary=finite(v,"boundaryMeters",10.0..100000.0)
        require(boundary<=radius) { "El límite de entrada no puede superar el radio" }
        require(v.getString("condition") in setOf("approach","enter","exit")) { "Condición inválida" }
        for(k in listOf("armed","speak","notify")) require(v.opt(k) is Boolean)
        require(!v.getBoolean("speak") || v.getString("text").isNotBlank()) { "Falta texto de voz" }
        require(!v.getBoolean("armed") || v.getBoolean("speak") || v.getBoolean("notify")) { "Elegí voz o ChatGPT" }
        return v
    }
    private fun signature(j:JSONObject)=j.getString("name").trim().lowercase(java.util.Locale.ROOT)+":"+
        String.format(java.util.Locale.US,"%.6f:%.6f",j.getDouble("latitude"),j.getDouble("longitude"))
    private fun put(d:SQLiteDatabase,j:JSONObject) {
        val cv=ContentValues().apply { put("id",j.getString("id"));put("data",j.toString()) }
        d.insertWithOnConflict("pois",null,cv,SQLiteDatabase.CONFLICT_REPLACE)
    }
    private fun kind(j:JSONObject)=if(j.optString("condition")=="exit") "geofence_exit" else "geofence_enter"
    private fun sync(c:Context,j:JSONObject) {
        val d=db(c);val id=j.getString("id");val rid=ruleId(id)
        val prior=TravelEvents.rules(c).firstOrNull { it.optString("id")==rid }
        if(!j.getBoolean("armed")) {
            if(prior!=null) TravelEvents.delete(c,rid)
            for(k in listOf("geofence_enter","geofence_exit")) EventActions.remove(c,k,rid)
            d.delete("managed","rule_id=?",arrayOf(rid))
            return
        }
        val key=kind(j)
        if(prior!=null && prior.optString("kind")!=key) TravelEvents.delete(c,rid)
        val r=TravelEvents.defaultRule(key).put("id",rid).put("latitude",j.getDouble("latitude"))
            .put("longitude",j.getDouble("longitude")).put("threshold",j.getDouble(
                if(j.getString("condition")=="approach") "radiusMeters" else "boundaryMeters"))
        // Preserve evidence when the geometry has not changed.
        if(prior==null || prior.optString("kind")!=key || listOf("latitude","longitude","threshold").any {
            prior.optDouble(it)!=r.optDouble(it)
        }) TravelEvents.save(c,r)
        EventActions.save(c,key,rid,EventActions.Options(j.getBoolean("speak"),j.getString("text"),j.getBoolean("notify")))
    }
    @Synchronized fun reconcile(c:Context) {
        val d=db(c);val rows=all(c).associateBy { it.getString("id") }
        val managed=d.rawQuery("SELECT rule_id,poi_id FROM managed",null).use { cur ->
            buildList { while(cur.moveToNext()) add(cur.getString(0) to cur.getString(1)) }
        }
        for((rid,id) in managed) {
            val j=rows[id]
            if(j==null) {
                if(TravelEvents.rules(c).any { it.optString("id")==rid }) TravelEvents.delete(c,rid)
                for(k in listOf("geofence_enter","geofence_exit")) EventActions.remove(c,k,rid)
                d.delete("managed","rule_id=?",arrayOf(rid))
            } else if(LocationFeatures.permission(c)) {
                runCatching { sync(c,j) }.onFailure {
                    runCatching { TravelEvents.delete(c,rid) }
                    for(k in listOf("geofence_enter","geofence_exit")) EventActions.remove(c,k,rid)
                    AppLog.append(c,"Alerta de punto pausada: no se pudo restaurar la regla")
                }
            } else {
                if(TravelEvents.rules(c).any { it.optString("id")==rid }) TravelEvents.delete(c,rid)
                for(k in listOf("geofence_enter","geofence_exit")) EventActions.remove(c,k,rid)
            }
        }
    }
    @Synchronized fun save(c:Context,input:JSONObject,allowArm:Boolean=true):JSONObject {
        val j=validate(input);val id=j.getString("id");val rows=all(c)
        require(rows.none { it.getString("id")!=id && signature(it)==signature(j) }) { "Punto duplicado" }
        require(rows.size<LIMIT || rows.any { it.getString("id")==id }) { "Límite de puntos alcanzado" }
        if(j.getBoolean("armed")) {
            require(allowArm) { "Activá la alerta localmente" }
            require(LocationFeatures.permission(c)) { "Falta permiso de ubicación precisa" }
            require(rows.count { it.getString("id")!=id && it.getBoolean("armed") }<ARMED_LIMIT) { "Máximo $ARMED_LIMIT puntos armados" }
            require(TravelEvents.rules(c).size<100 || managed(c,ruleId(id))) { "Límite de reglas alcanzado" }
        }
        val d=db(c);d.beginTransaction()
        try {
            put(d,j)
            val cv=ContentValues().apply { put("rule_id",ruleId(id));put("poi_id",id) }
            if(j.getBoolean("armed")) d.insertWithOnConflict("managed",null,cv,SQLiteDatabase.CONFLICT_IGNORE)
            d.setTransactionSuccessful()
        } finally { d.endTransaction() }
        try { sync(c,j) } catch(e:Exception) {
            val previous=rows.firstOrNull { it.getString("id")==id }
            if(previous==null) d.delete("pois","id=?",arrayOf(id)) else put(d,previous)
            reconcile(c)
            throw e
        }
        return j
    }
    @Synchronized fun delete(c:Context,id:String) {
        require(get(c,id)!=null) { "Punto inexistente" }
        db(c).delete("pois","id=?",arrayOf(id))
        reconcile(c)
    }
    fun metadata(c:Context,rid:String):JSONObject? {
        if(!managed(c,rid)) return null
        val id=db(c).rawQuery("SELECT poi_id FROM managed WHERE rule_id=?",arrayOf(rid)).use {
            if(it.moveToFirst()) it.getString(0) else null
        } ?: return null
        val j=get(c,id) ?: return null
        if(!j.optBoolean("armed")) return null
        return JSONObject().put("poiId",id).put("name",j.getString("name")).put("condition",j.getString("condition"))
    }
    fun changed(c:Context) {
        LocationFeatures.refresh(c)
        if(LocationFeatures.hasLocalDemand(c) || ConnectionState.enabled(c)) DeviceLinkService.start(c)
        else c.stopService(android.content.Intent(c,DeviceLinkService::class.java))
    }
    fun command(c:Context,p:JSONObject):JSONObject {
        check(remoteAllowed(c)) { "Acceso remoto a puntos desactivado localmente" }
        return when(p.getString("op")) {
            "list" -> {
                val offset=p.optInt("offset",0);val limit=p.optInt("limit",50)
                require(offset in 0..LIMIT && limit in 1..50)
                val rows=all(c)
                JSONObject().put("points",JSONArray(rows.drop(offset).take(limit))).put("total",rows.size)
                    .put("nextOffset",if(offset+limit<rows.size) offset+limit else JSONObject.NULL).put("armedLimit",ARMED_LIMIT)
            }
            "get" -> get(c,p.getString("id")) ?: error("Punto inexistente")
            "save" -> {
                val patch=p.getJSONObject("point")
                val old=patch.optString("id").takeIf { it.isNotBlank() }?.let { get(c,it) }
                if(old==null) require(listOf("name","latitude","longitude").all { patch.has(it) }) { "Faltan nombre o coordenadas" }
                val j=old ?: template()
                for(k in patch.keys()) j.put(k,patch.get(k))
                save(c,j)
            }
            "arm" -> {
                val j=get(c,p.getString("id")) ?: error("Punto inexistente")
                save(c,j.put("armed",p.getBoolean("armed")))
            }
            "delete" -> { require(p.optBoolean("confirm",false));delete(c,p.getString("id"));JSONObject().put("deleted",true) }
            else -> error("Operación inválida")
        }
    }
    /** Distance to a recorded segment, in meters. Gaps are never interpolated. */
    fun nearRoute(j:JSONObject,points:List<RouteTracker.Point>,maxGapMs:Long):Boolean {
        val lat=j.getDouble("latitude");val lon=j.getDouble("longitude");val radius=j.getDouble("radiusMeters")
        fun inverse(a:Double,b:Double,x:Double,y:Double):FloatArray=FloatArray(3).also {
            android.location.Location.distanceBetween(a,b,x,y,it)
        }
        var prev:RouteTracker.Point?=null
        val earth=6371000.0
        for(p in points) {
            val to=inverse(p.lat,p.lon,lat,lon)
            if(to[0]<=radius) return true
            val a=prev
            if(a!=null && p.measured>a.measured && p.measured-a.measured<=maxGapMs) {
                val seg=inverse(a.lat,a.lon,p.lat,p.lon)
                if(seg[0]>0 && seg[0]<100000) {
                    val target=inverse(a.lat,a.lon,lat,lon)
                    val delta=target[0]/earth
                    val angle=Math.toRadians((target[1]-seg[1]).toDouble())
                    val along=kotlin.math.atan2(kotlin.math.sin(delta)*kotlin.math.cos(angle),kotlin.math.cos(delta))*earth
                    val cross=kotlin.math.abs(kotlin.math.asin((kotlin.math.sin(delta)*kotlin.math.sin(angle)).coerceIn(-1.0,1.0))*earth)
                    if(along in 0.0..seg[0].toDouble() && cross<=radius) return true
                }
            }
            prev=p
        }
        return false
    }
    fun export(c:Context,out:OutputStream) {
        val features=JSONArray()
        for(j in all(c)) {
            val props=JSONObject(j.toString())
            val lat=props.getDouble("latitude");val lon=props.getDouble("longitude")
            props.remove("latitude");props.remove("longitude")
            features.put(JSONObject().put("type","Feature").put("geometry",JSONObject().put("type","Point")
                .put("coordinates",JSONArray().put(lon).put(lat))).put("properties",props))
        }
        out.write(JSONObject().put("type","FeatureCollection").put("features",features).toString(2).toByteArray(Charsets.UTF_8))
    }
    fun parseImport(input:InputStream):List<JSONObject> {
        val bytes=input.readBytesLimited()
        val text=bytes.toString(Charsets.UTF_8).trim()
        require(text.isNotEmpty()) { "Archivo vacío" }
        fun imported(name:String,lat:Double,lon:Double,props:JSONObject?):JSONObject {
            val j=template().put("name",name).put("latitude",lat).put("longitude",lon)
            if(props!=null) for(k in listOf("id","category","group","description","radiusMeters","boundaryMeters","condition","text"))
                if(props.has(k)) j.put(k,props.get(k))
            // Imported alerts are always disarmed and never transmit.
            return validate(j)
        }
        val list=mutableListOf<JSONObject>()
        if(text.startsWith("{")) {
            val root=JSONObject(text)
            require(root.getString("type")=="FeatureCollection") { "Se requiere GeoJSON FeatureCollection" }
            val fs=root.getJSONArray("features");require(fs.length()<=LIMIT)
            for(i in 0 until fs.length()) {
                val f=fs.getJSONObject(i);val g=f.getJSONObject("geometry")
                require(f.getString("type")=="Feature" && g.getString("type")=="Point")
                val xy=g.getJSONArray("coordinates");require(xy.length() in 2..3)
                val p=f.optJSONObject("properties") ?: JSONObject()
                list.add(imported(p.getString("name"),xy.getDouble(1),xy.getDouble(0),p))
            }
        } else {
            val parser=Xml.newPullParser()
            parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES,true)
            parser.setInput(text.reader())
            var lat:Double?=null;var lon:Double?=null;var name="";var desc="";var field=""
            var event=parser.eventType
            var rootSeen=false
            while(event!=XmlPullParser.END_DOCUMENT) {
                require(event!=XmlPullParser.DOCDECL) { "DOCTYPE no permitido" }
                when(event) {
                    XmlPullParser.START_TAG -> {
                        if(!rootSeen) { require(parser.name=="gpx") { "Se requiere GPX" };rootSeen=true }
                        when(parser.name) {
                        "wpt" -> { lat=parser.getAttributeValue(null,"lat")?.toDouble();lon=parser.getAttributeValue(null,"lon")?.toDouble();name="";desc="" }
                        "name","desc" -> if(lat!=null) field=parser.name
                        }
                    }
                    XmlPullParser.TEXT -> if(lat!=null) { if(field=="name") name+=parser.text else if(field=="desc") desc+=parser.text }
                    XmlPullParser.END_TAG -> {
                        if(parser.name=="wpt" && lat!=null && lon!=null) {
                            require(list.size<LIMIT)
                            list.add(imported(name,lat,lon,JSONObject().put("description",desc)))
                            lat=null;lon=null;field=""
                        } else if(parser.name==field) field=""
                    }
                }
                event=parser.nextToken()
            }
            require(list.isNotEmpty()) { "No hay waypoints GPX" }
        }
        return list
    }
    @Synchronized fun import(c:Context,points:List<JSONObject>):Pair<Int,Int> {
        require(points.size<=LIMIT)
        val existing=all(c);val signatures=existing.map { signature(it) }.toMutableSet()
        val ids=existing.map { it.getString("id") }.toMutableSet()
        val fresh=mutableListOf<JSONObject>();var duplicates=0
        for(raw in points) {
            val j=validate(raw).put("armed",false).put("speak",false).put("notify",false)
            if(j.getString("id") in ids || !signatures.add(signature(j))) { duplicates++;continue }
            ids.add(j.getString("id"));fresh.add(j)
        }
        require(existing.size+fresh.size<=LIMIT) { "Límite de puntos alcanzado" }
        val d=db(c);d.beginTransaction()
        try { fresh.forEach { put(d,it) };d.setTransactionSuccessful() } finally { d.endTransaction() }
        return fresh.size to duplicates
    }
    private fun InputStream.readBytesLimited():ByteArray {
        val out=java.io.ByteArrayOutputStream();val buf=ByteArray(8192)
        while(true) { val n=read(buf);if(n<0) break;require(out.size()+n<=MAX_BYTES) { "Archivo supera 2 MB" };out.write(buf,0,n) }
        return out.toByteArray()
    }
}
