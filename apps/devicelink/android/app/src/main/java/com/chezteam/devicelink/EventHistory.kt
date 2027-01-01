package com.chezteam.devicelink

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import org.json.JSONObject

/** Local history is independent of webhook subscriptions and delivery retries. */
object EventHistory {
    private fun prefs(c:Context)=c.getSharedPreferences("event_history",Context.MODE_PRIVATE)
    fun days(c:Context)=prefs(c).getInt("days",30)
    fun sync(c:Context)=prefs(c).getBoolean("sync",false)
    fun configure(c:Context,days:Int,sync:Boolean) {
        require(days in 1..90)
        prefs(c).edit().putInt("days",days).putBoolean("sync",sync).commit()
    }
    fun record(db:SQLiteDatabase,id:String,kind:String,rule:String,measured:Long,data:JSONObject) {
        // Deliberately omit free text, raw audio, coordinates and device identifiers.
        val safe=JSONObject()
        for(k in listOf("value","dbfs","estimated","durationSeconds","distanceMeters","points","state","accuracyMeters"))
            if(data.has(k) && (data.opt(k) is Number || data.opt(k) is Boolean || k=="state" && data.optString(k).length<=32))
                safe.put(k,data.opt(k))
        db.execSQL("INSERT OR IGNORE INTO history(id,kind,rule,measured,received,data,delivery) VALUES(?,?,?,?,?,?,?)",
            arrayOf(id,kind,rule,measured,System.currentTimeMillis(),safe.toString(),"local"))
    }
    fun prune(db:SQLiteDatabase,c:Context) {
        db.delete("history","received < ?",arrayOf((System.currentTimeMillis()-days(c)*86400000L).toString()))
    }
    fun list(db:SQLiteDatabase,c:Context,kind:String?,before:Long?,limit:Int):List<JSONObject> {
        require(limit in 1..100)
        prune(db,c)
        val where=mutableListOf<String>();val args=mutableListOf<String>()
        if(kind!=null) { where.add("kind=?");args.add(kind) }
        if(before!=null) { where.add("rowid < ?");args.add(before.toString()) }
        // Insertion order gives a stable local cursor even when measured times arrive out of order.
        return db.rawQuery("SELECT rowid,id,kind,rule,measured,received,data,delivery FROM history"+
            (if(where.isEmpty()) "" else " WHERE "+where.joinToString(" AND "))+" ORDER BY rowid DESC LIMIT ?",
            (args+limit.toString()).toTypedArray()).use { cur ->
            buildList { while(cur.moveToNext()) add(JSONObject().put("cursor",cur.getLong(0)).put("id",cur.getString(1))
                .put("kind",cur.getString(2)).put("ruleId",cur.getString(3)).put("measuredAt",cur.getLong(4))
                .put("receivedAt",cur.getLong(5)).put("data",JSONObject(cur.getString(6))).put("delivery",cur.getString(7))) }
        }
    }
    fun delivery(db:SQLiteDatabase,id:String,state:String) {
        db.execSQL("UPDATE history SET delivery=? WHERE id=?",arrayOf(state,id))
    }
    fun clear(db:SQLiteDatabase) { db.delete("history",null,null) }
}
