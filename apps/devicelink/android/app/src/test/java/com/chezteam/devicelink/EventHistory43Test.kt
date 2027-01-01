package com.chezteam.devicelink

import android.app.Application
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class EventHistory43Test {
    private lateinit var app:Application
    private fun resetStore() {
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? SQLiteOpenHelper)?.close();f.set(null,null)
    }
    @Before fun setup() {
        app=RuntimeEnvironment.getApplication()
        ConnectionState.setEnabled(app,false)
        resetStore();app.deleteDatabase("travel_events.db")
        app.getSharedPreferences("travel_events",0).edit().clear().commit()
        app.getSharedPreferences("event_history",0).edit().clear().commit()
    }
    @Test fun durableHistoryDedupAckAndPrivacy() {
        assertFalse(EventHistory.sync(app))
        TravelEvents.setEnabled(app,"trip_started",true)
        val now=System.currentTimeMillis()
        val data=JSONObject().put("value",12).put("latitude",40).put("text","private")
        assertTrue(TravelEvents.emit(app,"trip_started","route",now,data,"trip43"))
        assertFalse(TravelEvents.emit(app,"trip_started","route",now,data,"trip43"))
        var row=TravelEvents.history(app).single()
        assertEquals("pending",row.getString("delivery"))
        assertFalse(row.getJSONObject("data").has("latitude"))
        assertFalse(row.getJSONObject("data").has("text"))
        val id=row.getString("id")
        TravelEvents.drain(app,now) { _,_-> throw java.io.IOException("lost") }
        resetStore()
        TravelEvents.drain(app,now+31000) { _,body ->
            assertEquals(id,body.getString("triggerId"));JSONObject().put("eventId","ack")
        }
        row=TravelEvents.history(app).single()
        assertEquals("cloud_stored",row.getString("delivery"))
        assertEquals(0L,TravelEvents.pending(app))
    }
    @Test fun retentionPagingAndActualSettingsEntry() {
        TravelEvents.setEnabled(app,"trip_started",true)
        val now=System.currentTimeMillis()
        repeat(3) { TravelEvents.emit(app,"trip_started","r",now,JSONObject(),"r43:$it") }
        val page=TravelEvents.history(app,limit=2)
        assertEquals(2,page.size)
        assertEquals(1,TravelEvents.history(app,before=page.last().getLong("cursor"),limit=2).size)
        EventHistory.configure(app,7,true)
        assertTrue(EventHistory.sync(app));assertEquals(7,EventHistory.days(app))
        val a=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        assertEquals(3,TravelEvents.history(app,"trip_started").size)
        a.pause().stop().destroy()
        TravelEvents.clearHistory(app);assertTrue(TravelEvents.history(app).isEmpty())
        assertEquals(3L,TravelEvents.pending(app))
    }
    @Test fun migrationPreservesLegacyOutbox() {
        app.openOrCreateDatabase("travel_events.db",0,null).use { db ->
            db.execSQL("CREATE TABLE rules(id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL)")
            db.execSQL("CREATE TABLE outbox(id TEXT PRIMARY KEY,kind TEXT NOT NULL,measured INTEGER NOT NULL,data TEXT NOT NULL,priority INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0)")
            db.execSQL("CREATE TABLE emitted(id TEXT PRIMARY KEY)")
            db.execSQL("INSERT INTO emitted VALUES('legacy')")
            db.version=1
        }
        assertTrue(TravelEvents.history(app).isEmpty())
        TravelEvents.setEnabled(app,"trip_started",true)
        assertTrue(TravelEvents.emit(app,"trip_started","r",System.currentTimeMillis(),JSONObject(),"new43"))
    }
}
