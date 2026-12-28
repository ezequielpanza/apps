package com.chezteam.devicelink

import android.Manifest
import android.app.Application
import android.location.Location
import android.os.SystemClock
import android.view.View
import android.widget.LinearLayout
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class RouteTrackingTest {
    private lateinit var app: Application
    @Before fun setup() {
        app=RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        ConnectionState.setEnabled(app,false)
        resetStore()
        app.deleteDatabase("route_tracking.db")
        RouteTracker.routes(app)
    }
    private fun resetStore() {
        val field=RouteTracker::class.java.getDeclaredField("store")
        field.isAccessible=true
        (field.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close()
        field.set(null,null)

    }
    @After fun cleanup() {
        RouteTracker.routes(app).filter { it.state!="ended" }.forEach { RouteTracker.change(app,it.id,"ended") }
        resetStore()
    }
    private fun fix(lat:Double,accuracy:Float=5f,speed:Float?=null):Location = Location("gps").apply {
        latitude=lat;longitude=20.0;this.accuracy=accuracy
        time=System.currentTimeMillis();elapsedRealtimeNanos=SystemClock.elapsedRealtimeNanos()-1_000_000
        if(speed!=null) this.speed=speed
    }
    private fun start(mode:String) = RouteTracker.start(app,RouteTracker.Options(mode,60,100.0,"local",false),System.currentTimeMillis()+3600000)
    @Test fun distanceRequiresValidFixAndUncertaintyMargin() {
        val id=start("distance")
        RouteTracker.accept(app,fix(10.0,100f))
        assertEquals(0L,RouteTracker.stats(app,id).first)
        RouteTracker.accept(app,fix(10.0))
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(10))
        RouteTracker.accept(app,fix(10.0001))
        assertEquals(1L,RouteTracker.stats(app,id).first)
        org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(10))
        RouteTracker.accept(app,fix(10.01,5f,Float.NaN))
        assertEquals(2L,RouteTracker.stats(app,id).first)
        assertNull(RouteTracker.points(app,id).last().speed)
        assertThrows(IllegalArgumentException::class.java) { RouteTracker.requestSync(app,id) }
    }
    @Test fun timeAndBothUseOnePointPerFixAndRespectPause() {
        for(mode in listOf("time","both")) {
            val id=start(mode)
            RouteTracker.accept(app,fix(10.0))
            app.openOrCreateDatabase("route_tracking.db",0,null).use { it.execSQL("UPDATE points SET measured=? WHERE route_id=?",arrayOf(System.currentTimeMillis()-61000,id)) }
            org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(10))
            RouteTracker.accept(app,fix(10.01))
            assertEquals(2L,RouteTracker.stats(app,id).first)
            RouteTracker.change(app,id,"paused")
            org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(10));RouteTracker.accept(app,fix(11.0))
            assertEquals(2L,RouteTracker.stats(app,id).first)
            RouteTracker.change(app,id,"ended")
        }
    }
    @Test fun pendingSurvivesUntilExplicitAckAndPauseReleasesDemand() {
        val id=start("time")
        RouteTracker.accept(app,fix(10.0))
        val p=RouteTracker.pending(app,id).single()
        assertEquals(1L,RouteTracker.stats(app,id).first)
        assertEquals(0L,RouteTracker.stats(app,id).second)
        // A lost ACK leaves the same durable point eligible for retry.
        assertEquals(p.id,RouteTracker.pending(app,id).single().id)
        RouteTracker.ack(app,listOf(p.id))
        assertTrue(RouteTracker.pending(app,id).isEmpty())
        RouteTracker.change(app,id,"paused")
        assertFalse(RouteTracker.hasDemand(app))
        assertEquals(0L,RouteTracker.interval(app))
    }
    @Test fun settingsConsentValidationAndDirectControlNavigation() {
        assertFalse(RemoteSettings.allowed(app))
        assertThrows(IllegalArgumentException::class.java) { RemoteSettings.validate(app,JSONObject().put("gps_seconds",999)) }
        assertThrows(IllegalStateException::class.java) { RemoteSettings.validate(app,JSONObject().put("android_apps",true)) }
        RemoteSettings.validate(app,JSONObject().put("gps_seconds",30))
        val c=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        c.get().findViewById<View>(R.id.nav_control).performClick()
        assertEquals(View.VISIBLE,c.get().findViewById<View>(R.id.group_control).visibility)
        assertTrue(c.get().findViewById<LinearLayout>(R.id.control_panel).childCount>=5)
        c.get().findViewById<View>(R.id.settings_back).performClick()
        c.get().findViewById<View>(R.id.nav_routes).performClick()
        assertEquals(View.VISIBLE,c.get().findViewById<View>(R.id.group_routes).visibility)
        assertFalse(RouteTracker.hasDemand(app))
        c.pause().stop().destroy()
    }
}
