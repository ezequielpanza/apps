package com.chezteam.devicelink

import android.Manifest
import android.app.Application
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
class DeviceSignalsTest {
    private lateinit var app:Application
    @Before fun reset() {
        app=RuntimeEnvironment.getApplication()
        ConnectionState.setEnabled(app,false)
        app.getSharedPreferences("travel_events",0).edit().clear().commit()
        app.getSharedPreferences("device_signals",0).edit().clear().commit()
        app.getSharedPreferences("event_actions",0).edit().clear().commit()
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null)
        app.deleteDatabase("travel_events.db")
    }
    @Test fun allNewSignalsDefaultOffAndNoPermissionGrant() {
        assertTrue(DeviceSignals.keys.all { !TravelEvents.enabled(app,it) })
        assertFalse(DeviceSignals.permitted(app,"steps"))
        assertFalse(DeviceSignals.permitted(app,"bluetooth_connected"))
        shadowOf(app).grantPermissions(Manifest.permission.ACTIVITY_RECOGNITION,Manifest.permission.BLUETOOTH_CONNECT)
        assertTrue(DeviceSignals.permitted(app,"steps"))
        assertTrue(DeviceSignals.permitted(app,"bluetooth_connected"))
        shadowOf(app).denyPermissions(Manifest.permission.ACTIVITY_RECOGNITION)
        assertFalse(DeviceSignals.permitted(app,"steps"))
    }
    @Test fun screenTransitionsRespectOptInCooldownAndDedup() {
        DeviceSignals.recordTransition(app,"screen_on","any",100000,JSONObject(),"fixture")
        assertEquals(0L,TravelEvents.pending(app))
        TravelEvents.setEnabled(app,"screen_on",true)
        DeviceSignals.recordTransition(app,"screen_on","any",100000,JSONObject(),"fixture")
        DeviceSignals.recordTransition(app,"screen_on","any",101000,JSONObject(),"fixture")
        DeviceSignals.recordTransition(app,"screen_on","any",170000,JSONObject(),"fixture")
        assertEquals(1L,TravelEvents.pending(app))
        DeviceSignals.recordTransition(app,"screen_on","any",180000,JSONObject(),"fixture2")
        assertEquals(2L,TravelEvents.pending(app))
    }
    @Test fun stepBucketsAndFilters() {
        assertEquals(0L,DeviceSignals.stepBucket(99,100,500))
        assertEquals(0L,DeviceSignals.stepBucket(599,100,500))
        assertEquals(1L,DeviceSignals.stepBucket(600,100,500))
        assertEquals(2L,DeviceSignals.stepBucket(1100,100,500))
        assertEquals(0L,DeviceSignals.stepBucket(600,100,0))
        assertEquals(setOf("any","still","moving"),DeviceSignals.filters("activity_change"))
        assertFalse(DeviceSignals.filters("audio_output").contains("track"))
    }
    @Test fun audioFiltersAndRevokedPermissionNeverCreateUnrequestedEvents() {
        TravelEvents.setEnabled(app,"audio_output",true)
        val rule=TravelEvents.rules(app).first { it.optString("kind")=="audio_output" }
        TravelEvents.save(app,rule.put("edge","headphones"))
        DeviceSignals.recordTransition(app,"audio_output","speaker",100000,JSONObject(),"speaker")
        assertEquals(0L,TravelEvents.pending(app))
        DeviceSignals.recordTransition(app,"audio_output","headphones",100000,JSONObject().put("routeKnown",false),"headphones")
        assertEquals(1L,TravelEvents.pending(app))
        DeviceSignals.recordTransition(app,"bluetooth_connected","headphones",200000,JSONObject(),"denied")
        assertEquals(1L,TravelEvents.pending(app))
        assertThrows(IllegalArgumentException::class.java) { TravelEvents.setEnabled(app,"bluetooth_connected",true) }
    }
    @Test fun settingsEntryShowsNewRulesWithoutStartingThem() {
        val a=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        a.get().findViewById<android.view.View>(R.id.nav_rules).performClick()
        assertTrue(a.get().findViewById<android.view.ViewGroup>(R.id.travel_panel).childCount>20)
        assertTrue(DeviceSignals.keys.all { !TravelEvents.enabled(app,it) })
        assertEquals(0L,TravelEvents.pending(app))
        a.pause().stop().destroy()
    }
}
