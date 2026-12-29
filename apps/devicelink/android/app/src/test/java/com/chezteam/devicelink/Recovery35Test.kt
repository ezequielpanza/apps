package com.chezteam.devicelink

import android.app.Application
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class Recovery35Test {
    private lateinit var c:Application
    @Before fun setup() {
        c=RuntimeEnvironment.getApplication()
        shadowOf(c).grantPermissions(android.Manifest.permission.ACCESS_FINE_LOCATION,android.Manifest.permission.ACCESS_COARSE_LOCATION)
        ConnectionState.setEnabled(c,false)
        c.getSharedPreferences("travel_events",0).edit().clear().commit()
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null)
        c.deleteDatabase("travel_events.db");TravelEvents.stopped()
        val routes=RouteTracker::class.java.getDeclaredField("store");routes.isAccessible=true
        (routes.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();routes.set(null,null)
        c.deleteDatabase("route_tracking.db")
        LinkEvents.observe(c,JSONObject().put("reason","connected"))
        c.getSharedPreferences("link_events",0).edit().clear().commit()
    }
    @Test fun retryOnlyPreviouslyAttemptedAndKeepFutureTimers() {
        val jobs=JSONArray().put(JSONObject().put("id","failed").put("attempts",3).put("originalDueAt",100).put("dueAt",900))
            .put(JSONObject().put("id","future").put("attempts",0).put("dueAt",1000))
            .put(JSONObject().put("id","not-due").put("attempts",1).put("originalDueAt",1200).put("dueAt",1300))
        EventSender.makeRetryDue(jobs,500)
        assertEquals(500L,jobs.getJSONObject(0).getLong("dueAt"))
        assertEquals(1000L,jobs.getJSONObject(1).getLong("dueAt"))
        assertEquals(1300L,jobs.getJSONObject(2).getLong("dueAt"))
    }
    @Test fun lossRecoveryDurableOrderedAndNoDuplicates() {
        val before=TravelEvents.pending(c)
        TravelEvents.setEnabled(c,"connection_lost",true)
        TravelEvents.setEnabled(c,"connection_restored",true)
        val online=JSONObject().put("reason","connected").put("networkType","wifi")
        val offline=JSONObject().put("reason","no_network").put("networkType","none")
        val t=System.currentTimeMillis()
        LinkEvents.observe(c,online,t,1000)
        LinkEvents.observe(c,offline,t+1000,2000)
        LinkEvents.observe(c,offline,t+2000,3000)
        LinkEvents.observe(c,online,t+11000,12000)
        LinkEvents.observe(c,online,t+17000,18000)
        LinkEvents.observe(c,online,t+18000,19000)
        assertEquals(before+2,TravelEvents.pending(c))
        val sent=mutableListOf<String>()
        TravelEvents.drain(c,t+20000) { _,body ->
            sent.add(body.getString("triggerType"));JSONObject().put("eventId","ack")
        }
        assertEquals(listOf("connection_lost","connection_restored"),sent)
    }
    @Test fun gpsWatchdogOnlyDuringDemandAndBacksOff() {
        val details=JSONObject()
        GpsHealth.requested(c,0,details)
        assertFalse(GpsHealth.shouldRestart(c,1000,JSONObject()))
        GpsHealth.requested(c,1000,JSONObject())
        ShadowSystemClock.advanceBy(Duration.ofSeconds(61))
        assertTrue(GpsHealth.shouldRestart(c,1000,JSONObject()))
        assertFalse(GpsHealth.shouldRestart(c,1000,JSONObject()))
        ShadowSystemClock.advanceBy(Duration.ofSeconds(61))
        assertTrue(GpsHealth.shouldRestart(c,1000,JSONObject()))
        GpsHealth.requested(c,0,JSONObject())
        assertFalse(GpsHealth.shouldRestart(c,1000,JSONObject()))
    }
    @Test fun offlineRouteBothThresholdsAndAck() {
        val id=RouteTracker.start(c,RouteTracker.Options("both",300,500.0,"auto",false),System.currentTimeMillis()+3600000)
        fun fix(lat:Double,stamp:Long,ns:Long,accuracy:Float=5f)=android.location.Location("gps").apply {
            latitude=lat;longitude=20.0;time=stamp;elapsedRealtimeNanos=ns;this.accuracy=accuracy
        }
        val t=System.currentTimeMillis()
        val n=SystemClock.elapsedRealtimeNanos()
        RouteTracker.accept(c,fix(10.0,t,n))
        ShadowSystemClock.advanceBy(Duration.ofMillis(10))
        RouteTracker.accept(c,fix(10.01,t+1,n+1,100f))
        assertEquals(1L,RouteTracker.stats(c,id).first)
        RouteTracker.accept(c,fix(10.01,t+2,n+2))
        val points=RouteTracker.pending(c,id)
        assertEquals(2,points.size)
        assertEquals(points[0].id,RouteTracker.pending(c,id)[0].id)
        RouteTracker.ack(c,listOf(points[0].id))
        assertEquals(1,RouteTracker.pending(c,id).size)
        // Model a 300-second elapsed interval without waiting in real time.
        c.openOrCreateDatabase("route_tracking.db",0,null).use {
            it.execSQL("UPDATE points SET measured=? WHERE route_id=? AND seq=2",arrayOf(t-301000,id))
        }
        RouteTracker.accept(c,fix(10.01,t+3,n+3))
        assertEquals(3L,RouteTracker.stats(c,id).first)
        RouteTracker.change(c,id,"ended")
    }
}
