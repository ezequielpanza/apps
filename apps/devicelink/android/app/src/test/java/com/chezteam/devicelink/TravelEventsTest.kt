package com.chezteam.devicelink

import android.Manifest
import android.app.Application
import android.location.Location
import android.os.SystemClock
import android.view.View
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class TravelEventsTest {
    private lateinit var app:Application
    @Before fun setup() {
        app=RuntimeEnvironment.getApplication()
        ConnectionState.setEnabled(app,false)
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        app.getSharedPreferences("travel_events",0).edit().clear().commit()
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null)
        app.deleteDatabase("travel_events.db");TravelEvents.stopped()
    }
    private fun rule(kind:String,threshold:Double):JSONObject = TravelEvents.defaultRule(kind).put("threshold",threshold)
    private fun fix(lat:Double=10.0,speed:Float=0f,bearing:Float=0f):Location=Location("gps").apply {
        latitude=lat;longitude=20.0;accuracy=3f;this.speed=speed;speedAccuracyMetersPerSecond=0.1f
        this.bearing=bearing;bearingAccuracyDegrees=3f;altitude=1200.0;verticalAccuracyMeters=5f
        time=System.currentTimeMillis();elapsedRealtimeNanos=SystemClock.elapsedRealtimeNanos()
    }
    private fun advance(s:Long=5) { ShadowSystemClock.advanceBy(Duration.ofSeconds(s)) }
    private fun enable(k:String) { TravelEvents.setEnabled(app,k,true) }
    @Test fun defaultsAndActualSettingsEntryArePrivate() {
        assertTrue(TravelEvents.kinds.none { TravelEvents.enabled(app,it.key) })
        val a=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        a.get().findViewById<View>(R.id.nav_rules).performClick()
        val p=a.get().findViewById<android.view.ViewGroup>(R.id.travel_panel)
        assertTrue(p.childCount>=TravelEvents.kinds.size)
        assertEquals(0L,TravelEvents.pending(app))
        assertFalse(TravelEvents.needsGps(app))
        a.pause().stop().destroy()
    }
    @Test fun tripEventsIndependentOfBatchesAndIdempotent() {
        enable("trip_started");enable("trip_ended")
        val id=RouteTracker.start(app,RouteTracker.Options(policy="local"),Long.MAX_VALUE,endMode="manual")
        assertEquals(1L,TravelEvents.pending(app))
        RouteTracker.change(app,id,"ended")
        assertEquals(2L,TravelEvents.pending(app))
        val r=RouteTracker.routes(app).first { it.id==id }
        TravelEvents.trip(app,"trip_ended",r)
        assertEquals(2L,TravelEvents.pending(app))
        val types=mutableListOf<String>()
        TravelEvents.drain(app,System.currentTimeMillis()) { _,body ->
            types.add(body.getString("triggerType"));JSONObject().put("eventId","accepted")
        }
        assertEquals(setOf("trip_started","trip_ended"),types.toSet())
        assertEquals(0L,TravelEvents.pending(app))
    }
    @Test fun offlineLostAckRetriesSameIdAndPrioritizesTrip() {
        enable("trip_started");enable("battery_alarm")
        TravelEvents.emit(app,"battery_alarm","battery",System.currentTimeMillis(),JSONObject())
        TravelEvents.emit(app,"trip_started","route",System.currentTimeMillis(),JSONObject(),"trip-test")
        val ids=mutableListOf<String>();val now=System.currentTimeMillis()
        TravelEvents.drain(app,now) { _,body -> ids.add(body.getString("triggerId"));throw java.io.IOException("lost ACK") }
        assertEquals(2L,TravelEvents.pending(app))
        TravelEvents.drain(app,now+31000) { _,body -> ids.add(body.getString("triggerId"));JSONObject().put("eventId","ok") }
        assertEquals(ids[0],ids[1]);assertEquals(0L,TravelEvents.pending(app))
    }
    @Test fun scalarFixturesAndInvalidReadings() {
        for(k in listOf("battery_alarm","tilt","rotation","pressure","temperature")) {
            // Synthetic sensor availability is independent of the host's hardware.
            app.getSharedPreferences("travel_events",0).edit().putBoolean("enabled_$k",true).commit()
            val kind=TravelEvents.kinds.first { it.key==k }
            TravelEvents.save(app,rule(k,kind.initial).put("comparison","above").put("repeat",false))
            val t=SystemClock.elapsedRealtimeNanos()
            TravelEvents.scalar(app,k,Double.NaN,System.currentTimeMillis(),t)
            val before=TravelEvents.pending(app)
            TravelEvents.scalar(app,k,kind.initial+1,System.currentTimeMillis(),t+1)
            TravelEvents.scalar(app,k,kind.initial+1,System.currentTimeMillis(),t+2)
            assertEquals(before+1,TravelEvents.pending(app))
        }
    }
    @Test fun gpsRulesUseFreshQualityAndCircularHeading() {
        for(k in listOf("geofence_enter","geofence_exit","speed_alarm","distance_alarm","altitude_alarm","heading_change","acceleration","braking")) {
            enable(k)
            val r=rule(k,when(k) {"geofence_enter","geofence_exit"->100.0;"altitude_alarm"->1000.0;else->5.0})
                .put("comparison","above")
            if(k.startsWith("geofence")) r.put("latitude",10.0).put("longitude",20.0)
            TravelEvents.save(app,r)
        }
        assertEquals(2.0,TravelEvents.angleDelta(359.0,1.0),0.001)
        TravelEvents.location(app,fix(10.01,10f,359f))
        advance();TravelEvents.location(app,fix(10.0,15f,1f))
        advance();TravelEvents.location(app,fix(10.0,20f,90f))
        advance();TravelEvents.location(app,fix(10.01,0f,90f))
        assertTrue(TravelEvents.pending(app)>=5)
        val n=TravelEvents.pending(app)
        advance();TravelEvents.location(app,fix().apply { accuracy=100f;speed=100f })
        assertEquals(n,TravelEvents.pending(app))
    }
    @Test fun edgesAndTimersDoNotFireOnBaseline() {
        enable("charger");enable("connectivity");enable("time_alarm")
        TravelEvents.edge(app,"charger","off",JSONObject())
        TravelEvents.edge(app,"connectivity","offline",JSONObject())
        assertEquals(0L,TravelEvents.pending(app))
        TravelEvents.edge(app,"charger","on",JSONObject())
        TravelEvents.edge(app,"connectivity","wifi",JSONObject())
        val timer=rule("time_alarm",60.0).put("atMillis",System.currentTimeMillis()-1000).put("repeat",false)
        TravelEvents.save(app,timer);TravelEvents.tick(app);TravelEvents.tick(app)
        assertEquals(3L,TravelEvents.pending(app))
    }
    @Test fun remoteRequiresConsentAndRejectsInvalidRules() {
        assertThrows(IllegalArgumentException::class.java) { TravelEvents.save(app,rule("speed_alarm",9999.0)) }
        TravelEvents.command(app,"denied",JSONObject().put("action","enable").put("kind","trip_started").put("enabled",true))
        assertFalse(TravelEvents.enabled(app,"trip_started"))
        RemoteSettings.setAllowed(app,true)
        TravelEvents.command(app,"allowed",JSONObject().put("action","enable").put("kind","trip_started").put("enabled",true))
        assertTrue(TravelEvents.enabled(app,"trip_started"))
        RemoteSettings.setAllowed(app,false)
    }
    @Test fun edgeSelectionAndOneShotArePersisted() {
        enable("charger")
        val r=TravelEvents.defaultRule("charger").put("edge","disconnected").put("repeat",false)
        TravelEvents.save(app,r)
        TravelEvents.edge(app,"charger","desconectado",JSONObject())
        TravelEvents.edge(app,"charger","conectado",JSONObject())
        assertEquals(0L,TravelEvents.pending(app))
        TravelEvents.edge(app,"charger","desconectado",JSONObject())
        assertEquals(1L,TravelEvents.pending(app))
        TravelEvents.stopped()
        TravelEvents.edge(app,"charger","conectado",JSONObject())
        TravelEvents.edge(app,"charger","desconectado",JSONObject())
        assertEquals(1L,TravelEvents.pending(app))
        assertThrows(IllegalArgumentException::class.java) { TravelEvents.save(app,r.put("edge","recovered")) }
    }
    @Test fun badFixBreaksSustainedEvidence() {
        enable("speed_alarm")
        TravelEvents.save(app,rule("speed_alarm",5.0).put("durationSeconds",6).put("repeat",false))
        TravelEvents.location(app,fix(speed=10f))
        advance(4);TravelEvents.location(app,fix(speed=10f).apply { accuracy=100f })
        advance(4);TravelEvents.location(app,fix(speed=10f))
        assertEquals(0L,TravelEvents.pending(app))
        advance(4);TravelEvents.location(app,fix(speed=10f))
        advance(4);TravelEvents.location(app,fix(speed=10f))
        assertEquals(1L,TravelEvents.pending(app))
    }
}
