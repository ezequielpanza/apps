package com.chezteam.devicelink

import android.Manifest
import android.app.Application
import android.location.Location
import android.os.SystemClock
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
class TripAutomationTest {
    private lateinit var app: Application
    @Before fun setup() {
        app=RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        ConnectionState.setEnabled(app,false)
        app.getSharedPreferences("trip_automation",0).edit().clear().commit()
        val field=RouteTracker::class.java.getDeclaredField("store");field.isAccessible=true
        (field.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();field.set(null,null)
        app.deleteDatabase("route_tracking.db")
        RouteTracker.routes(app)
        TripAutomation.locationForegroundAllowed=true
        TripAutomation.resetEvidence()
    }
    @After fun cleanup() {
        RouteTracker.routes(app).filter { it.state!="ended" }.forEach { RouteTracker.change(app,it.id,"ended",false) }
        app.getSharedPreferences("trip_automation",0).edit().clear().commit()
        TripAutomation.locationForegroundAllowed=false;TripAutomation.resetEvidence()
    }
    private fun fix(speed:Float,accuracy:Float=0.1f): Location = Location("gps").apply {
        latitude=10.0;longitude=20.0;this.accuracy=5f;this.speed=speed
        speedAccuracyMetersPerSecond=accuracy;time=System.currentTimeMillis()
        elapsedRealtimeNanos=SystemClock.elapsedRealtimeNanos()-1_000_000
    }
    private fun step(speed:Float,seconds:Long=5) {
        ShadowSystemClock.advanceBy(Duration.ofSeconds(seconds))
        TripAutomation.accept(app,fix(speed))
    }
    @Test fun defaultsAndLocalConsent() {
        assertFalse(TripAutomation.armed(app))
        assertEquals("duration",TripAutomation.endMode(app))
        assertEquals(0L,TripAutomation.interval(app))
        TripAutomation.saveConfig(app,TripAutomation.Config(5.0,10,1.0,30))
        TripAutomation.setArmedLocally(app,true)
        assertTrue(TripAutomation.armed(app))
        assertEquals(10L,TripAutomation.config(app).startSeconds)
        TripAutomation.setArmedLocally(app,false)
        assertFalse(TripAutomation.armed(app))
    }
    @Test fun sustainedStartStopAndNextTrip() {
        TripAutomation.saveConfig(app,TripAutomation.Config(5.0,10,1.0,30))
        TripAutomation.setArmedLocally(app,true)
        repeat(3) { step(3f) }
        val first=RouteTracker.active(app)!!
        assertEquals("stop",first.endMode)
        repeat(4) { step(0f) }
        step(3f) // a short pause must not end it
        assertEquals(first.id,RouteTracker.active(app)!!.id)
        repeat(7) { step(0f) }
        assertNull(RouteTracker.active(app))
        assertTrue(TripAutomation.armed(app))
        repeat(3) { step(3f) }
        assertNotEquals(first.id,RouteTracker.active(app)!!.id)
    }
    @Test fun manualStopSuppressesUntilStationaryAndNoFixIsNotStop() {
        TripAutomation.saveConfig(app,TripAutomation.Config(5.0,10,1.0,30))
        TripAutomation.setArmedLocally(app,true)
        repeat(3) { step(3f) }
        val id=RouteTracker.active(app)!!.id
        step(0f)
        ShadowSystemClock.advanceBy(Duration.ofMinutes(2))
        assertEquals(id,RouteTracker.active(app)!!.id)
        RouteTracker.change(app,id,"ended")
        repeat(8) { step(3f) }
        assertNull(RouteTracker.active(app));assertTrue(TripAutomation.suppressed(app))
        repeat(7) { step(0f) }
        assertFalse(TripAutomation.suppressed(app))
        repeat(3) { step(3f) }
        assertNotNull(RouteTracker.active(app))
    }
    @Test fun invalidAndGappedSamplesCannotStartOrStop() {
        TripAutomation.saveConfig(app,TripAutomation.Config(5.0,10,1.0,30))
        TripAutomation.setArmedLocally(app,true)
        step(3f);step(3f,30);step(3f)
        assertNull(RouteTracker.active(app))
        TripAutomation.accept(app,fix(3f,10f))
        step(3f);assertNull(RouteTracker.active(app))
        repeat(2) { step(3f) }
        val id=RouteTracker.active(app)!!.id
        step(0f);step(0f,60)
        assertEquals(id,RouteTracker.active(app)!!.id)
        TripAutomation.locationForegroundAllowed=false
        assertEquals(0L,TripAutomation.interval(app))
    }
    @Test fun manualModeAndPauseDoNotAutoRestart() {
        TripAutomation.setArmedLocally(app,true)
        val id=RouteTracker.start(app,RouteTracker.Options(),Long.MAX_VALUE,endMode="manual")
        RouteTracker.change(app,id,"paused")
        repeat(10) { step(3f) }
        assertNull(RouteTracker.active(app))
        assertEquals("paused",RouteTracker.routes(app).first().state)
        RouteTracker.change(app,id,"active")
        assertEquals("manual",RouteTracker.active(app)!!.endMode)
    }
    @Test fun disarmingPausesOnlyAutomaticallyStartedRoutes() {
        TripAutomation.saveConfig(app,TripAutomation.Config(5.0,10,1.0,30))
        TripAutomation.setArmedLocally(app,true)
        repeat(3) { step(3f) }
        val id=RouteTracker.active(app)!!.id
        TripAutomation.setArmedLocally(app,false)
        assertNull(RouteTracker.active(app))
        assertEquals("paused",RouteTracker.routes(app).first { it.id==id }.state)
        RouteTracker.change(app,id,"ended")
        val manual=RouteTracker.start(app,RouteTracker.Options(),Long.MAX_VALUE,endMode="manual")
        TripAutomation.setArmedLocally(app,true)
        TripAutomation.setArmedLocally(app,false)
        assertEquals(manual,RouteTracker.active(app)!!.id)
    }
    @Test fun upgradesExistingRouteDatabaseWithoutLosingPoints() {
        val field=RouteTracker::class.java.getDeclaredField("store");field.isAccessible=true
        (field.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();field.set(null,null)
        app.deleteDatabase("route_tracking.db")
        app.openOrCreateDatabase("route_tracking.db",0,null).use { db ->
            db.execSQL("CREATE TABLE routes(id TEXT PRIMARY KEY,state TEXT NOT NULL,started INTEGER NOT NULL,deadline INTEGER NOT NULL,mode TEXT NOT NULL,policy TEXT NOT NULL,seconds INTEGER NOT NULL,meters REAL NOT NULL,notify INTEGER NOT NULL,command_id TEXT,sync_requested INTEGER NOT NULL DEFAULT 0,sync_command_id TEXT)")
            db.execSQL("CREATE TABLE points(id TEXT PRIMARY KEY,route_id TEXT NOT NULL,seq INTEGER NOT NULL,measured INTEGER NOT NULL,lat REAL NOT NULL,lon REAL NOT NULL,accuracy REAL NOT NULL,speed REAL,ack INTEGER NOT NULL DEFAULT 0,UNIQUE(route_id,seq))")
            db.execSQL("INSERT INTO routes(id,state,started,deadline,mode,policy,seconds,meters,notify) VALUES ('old','active',1,9999999999999,'time','auto',60,100,0)")
            db.execSQL("INSERT INTO points(id,route_id,seq,measured,lat,lon,accuracy,ack) VALUES ('p','old',1,1,10,20,5,0)")
            db.version=1
        }
        val old=RouteTracker.active(app)!!
        assertEquals("duration",old.endMode);assertFalse(old.autoStarted)
        assertEquals(1L,RouteTracker.stats(app,"old").first)
        assertFalse(TripAutomation.armed(app))
    }

    @Test fun historyIsCollapsedAndActionsDoNotStartGps() {
        val id=RouteTracker.start(app,RouteTracker.Options(policy="local"),System.currentTimeMillis()+3600000)
        RouteTracker.change(app,id,"ended")
        val activity=org.robolectric.Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        activity.get().findViewById<android.view.View>(R.id.nav_routes).performClick()
        val panel=activity.get().findViewById<android.view.ViewGroup>(R.id.route_panel)
        fun find(v:android.view.View,desc:String):android.view.View? {
            if(v.contentDescription==desc) return v
            if(v is android.view.ViewGroup) for(i in 0 until v.childCount) find(v.getChildAt(i),desc)?.let { return it }
            return null
        }
        assertNull(find(panel,"Exportar CSV"))
        find(panel,"Ver detalle")!!.performClick()
        assertNotNull(find(panel,"Exportar CSV"))
        assertNotNull(find(panel,"Borrar copia local"))
        assertNull(find(panel,"Sincronizar puntos"))
        assertEquals(0L,TripAutomation.interval(app))
        assertFalse(TripAutomation.armed(app))
        activity.pause().stop().destroy()
    }

    @Test fun armingRequiresLocalConfirmationInSettings() {
        val activity=org.robolectric.Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        activity.get().findViewById<android.view.View>(R.id.nav_routes).performClick()
        fun find(v:android.view.View):android.view.View? {
            if(v is android.widget.TextView && v.text.toString()=="Inicio y fin automáticos") return v
            if(v is android.view.ViewGroup) for(i in 0 until v.childCount) find(v.getChildAt(i))?.let { return it }
            return null
        }
        val panel=activity.get().findViewById<android.view.ViewGroup>(R.id.route_panel)
        find(panel)!!.performClick()
        assertFalse(TripAutomation.armed(app))
        val dialog=org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog()
        dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).performClick()
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
        assertFalse(TripAutomation.armed(app))
        find(panel)!!.performClick()
        org.robolectric.shadows.ShadowAlertDialog.getLatestAlertDialog().getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick()
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
        assertTrue(TripAutomation.armed(app))
        TripAutomation.setArmedLocally(app,false)
        activity.pause().stop().destroy()
    }

}
