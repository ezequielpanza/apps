package com.chezteam.devicelink

import android.Manifest
import android.app.Application
import android.location.Location
import android.os.SystemClock
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class PoiStoreTest {
    private lateinit var app:Application
    @Before fun reset() {
        app=RuntimeEnvironment.getApplication()
        for(n in listOf("poi_consent","travel_events","event_actions","remote_settings")) app.getSharedPreferences(n,0).edit().clear().commit()
        for((obj,db) in listOf(PoiStore::class.java to "poi.db",TravelEvents::class.java to "travel_events.db")) {
            val f=obj.getDeclaredField("store");f.isAccessible=true
            (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null);app.deleteDatabase(db)
        }
        ConnectionState.setEnabled(app,false)
    }
    private fun point()=PoiStore.template().put("name","Puerto de prueba").put("latitude",10.0).put("longitude",20.0)
    @Test fun localCrudAndImportExportAreDisarmedAndDeduplicated() {
        val p=PoiStore.save(app,point())
        assertFalse(TravelEvents.needsGps(app));assertEquals(0L,TravelEvents.pending(app))
        val id=p.getString("id")
        PoiStore.save(app,PoiStore.get(app,id)!!.put("description","Dato"))
        assertEquals("Dato",PoiStore.get(app,id)!!.getString("description"))
        val out=ByteArrayOutputStream();PoiStore.export(app,out)
        val imported=PoiStore.parseImport(out.toByteArray().inputStream())
        assertEquals(0 to 1,PoiStore.import(app,imported))
        PoiStore.delete(app,id);assertNull(PoiStore.get(app,id))
        assertEquals(1 to 0,PoiStore.import(app,imported))
        assertFalse(PoiStore.all(app).first().getBoolean("armed"))
        assertFalse(TravelEvents.needsGps(app));assertEquals(0L,TravelEvents.pending(app))
    }
    @Test fun gpxValidationAndLimits() {
        val gpx="""<gpx><wpt lat="10" lon="20"><name>Puerto</name><desc>Nota</desc></wpt></gpx>"""
        val list=PoiStore.parseImport(gpx.byteInputStream())
        assertEquals("Nota",list.first().getString("description"))
        assertEquals(1 to 0,PoiStore.import(app,list))
        assertThrows(Exception::class.java) { PoiStore.parseImport("""<!DOCTYPE gpx [<!ENTITY x SYSTEM "file:///invalid">]><gpx><wpt lat="1" lon="2"><name>&x;</name></wpt></gpx>""".byteInputStream()) }
        assertThrows(Exception::class.java) { PoiStore.parseImport(ByteArray(PoiStore.MAX_BYTES+1).inputStream()) }
        assertThrows(Exception::class.java) { PoiStore.save(app,point().put("latitude",91)) }
        assertThrows(Exception::class.java) { PoiStore.save(app,point().put("radiusMeters",10).put("boundaryMeters",25)) }
    }
    @Test fun explicitArmingUsesSharedGpsAndOfflineOutbox() {
        val p=point().put("armed",true).put("notify",true)
        assertThrows(IllegalArgumentException::class.java) { PoiStore.save(app,p) }
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        PoiStore.save(app,p)
        assertTrue(TravelEvents.needsGps(app))
        fun fix(lat:Double)=Location("gps").apply {
            latitude=lat;longitude=20.0;accuracy=3f;time=System.currentTimeMillis()
            elapsedRealtimeNanos=SystemClock.elapsedRealtimeNanos()
        }
        TravelEvents.location(app,fix(10.02))
        shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(1))
        TravelEvents.location(app,fix(10.0))
        assertEquals(1L,TravelEvents.pending(app))
        PoiStore.save(app,p.put("armed",false))
        assertFalse(TravelEvents.needsGps(app))
        assertEquals(1L,TravelEvents.pending(app))
    }
    @Test fun localVoiceDoesNotQueueCloudAndConsentIsSeparate() {
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        val p=PoiStore.save(app,point().put("armed",true).put("speak",true).put("text","Hola"))
        val rid=PoiStore.ruleId(p.getString("id"))
        TravelEvents.emit(app,"geofence_enter",rid,System.currentTimeMillis(),JSONObject())
        assertEquals(0L,TravelEvents.pending(app))
        RemoteSettings.setAllowed(app,true)
        assertThrows(IllegalStateException::class.java) { PoiStore.command(app,JSONObject().put("op","list")) }
        PoiStore.setRemote(app,true)
        assertEquals(1,PoiStore.command(app,JSONObject().put("op","list")).getInt("total"))
        assertThrows(Exception::class.java) { PoiStore.command(app,JSONObject().put("op","delete").put("id",p.getString("id"))) }
        PoiStore.command(app,JSONObject().put("op","delete").put("id",p.getString("id")).put("confirm",true))
        assertNull(PoiStore.get(app,p.getString("id")))
    }
    @Test fun catalogueSurvivesDatabaseReopen() {
        val p=PoiStore.save(app,point())
        val f=PoiStore::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as android.database.sqlite.SQLiteOpenHelper).close();f.set(null,null)
        assertEquals(p.getString("name"),PoiStore.get(app,p.getString("id"))!!.getString("name"))
        assertFalse(TravelEvents.needsGps(app))
    }
    @Test fun routeSegmentsDoNotBridgeGaps() {
        fun sample(lat:Double,lon:Double,t:Long)=RouteTracker.Point("p","r",t,t,lat,lon,3.0,null,false)
        val p=point().put("latitude",10.0).put("longitude",20.0).put("radiusMeters",100.0)
        val points=listOf(sample(10.0,19.99,1000),sample(10.0,20.01,2000))
        assertTrue(PoiStore.nearRoute(p,points,5000))
        assertFalse(PoiStore.nearRoute(p,points,500))
    }
    @Test fun settingsEntryDoesNotStartGps() {
        val activity=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        activity.get().findViewById<android.view.View>(R.id.nav_poi).performClick()
        assertEquals(android.view.View.VISIBLE,activity.get().findViewById<android.view.View>(R.id.group_poi).visibility)
        assertFalse(TravelEvents.needsGps(app));assertEquals(0L,TravelEvents.pending(app))
        activity.pause().stop().destroy()
    }
}
