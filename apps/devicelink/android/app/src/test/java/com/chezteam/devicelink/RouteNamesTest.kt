package com.chezteam.devicelink

import android.app.Application
import android.database.sqlite.SQLiteOpenHelper
import android.widget.LinearLayout
import android.widget.ImageButton
import android.view.View
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.StringWriter

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class RouteNamesTest {
    private lateinit var app:Application
    private val id="11111111-1111-4111-8111-111111111111"
    private fun reset() {
        val f=RouteTracker::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? SQLiteOpenHelper)?.close();f.set(null,null)
    }
    @Before fun setup() {
        app=RuntimeEnvironment.getApplication();reset();app.deleteDatabase("route_tracking.db")
        ConnectionState.setEnabled(app,false)
    }
    @After fun cleanup() { reset();app.deleteDatabase("route_tracking.db") }
    private fun fixture() {
        app.openOrCreateDatabase("route_tracking.db",0,null).use { d ->
            d.execSQL("CREATE TABLE routes(id TEXT PRIMARY KEY,state TEXT NOT NULL,started INTEGER NOT NULL,deadline INTEGER NOT NULL,mode TEXT NOT NULL,policy TEXT NOT NULL,seconds INTEGER NOT NULL,meters REAL NOT NULL,notify INTEGER NOT NULL,command_id TEXT,sync_requested INTEGER NOT NULL DEFAULT 0,sync_command_id TEXT,end_mode TEXT NOT NULL DEFAULT 'duration',stop_kmh REAL NOT NULL DEFAULT 1,stop_seconds INTEGER NOT NULL DEFAULT 600,auto_started INTEGER NOT NULL DEFAULT 0,ended_at INTEGER NOT NULL DEFAULT 0)")
            d.execSQL("CREATE TABLE points(id TEXT PRIMARY KEY,route_id TEXT NOT NULL,seq INTEGER NOT NULL,measured INTEGER NOT NULL,lat REAL NOT NULL,lon REAL NOT NULL,accuracy REAL NOT NULL,speed REAL,ack INTEGER NOT NULL DEFAULT 0,UNIQUE(route_id,seq))")
            d.execSQL("INSERT INTO routes(id,state,started,deadline,mode,policy,seconds,meters,notify,ended_at) VALUES (?,'ended',1000,99999,'time','local',300,500,0,9000)",arrayOf(id))
            d.execSQL("INSERT INTO points VALUES ('p1',?,1,2000,12,34,5,NULL,1)",arrayOf(id))
            d.version=2
        }
    }
    @Test fun migrationRenameAndRestartPreservePointsAndAck() {
        fixture()
        val original=RouteTracker.routes(app).single()
        assertNull(original.name);assertEquals(0L,original.nameRevision)
        val updated=RouteTracker.rename(app,id,"  Cafe\u0301 & <ruta>  ",0)
        assertEquals("Café & <ruta>",updated.name);assertEquals(1L,updated.nameRevision)
        assertThrows(IllegalArgumentException::class.java) { RouteTracker.rename(app,id,"Viejo",0) }
        reset()
        val restored=RouteTracker.routes(app).single()
        assertEquals(original.started,restored.started);assertEquals(original.endedAt,restored.endedAt)
        assertEquals("Café & <ruta>",restored.name);assertEquals(1L,RouteTracker.stats(app,id).second)
        assertEquals("p1",RouteTracker.points(app,id).single().id)
        RouteTracker.ackName(app,id,1)
        assertEquals(1L,RouteTracker.routes(app).single().nameAcked)
        assertNull(RouteTracker.rename(app,id,null,1).name)
        RouteTracker.ackName(app,id,1)
        assertEquals(1L,RouteTracker.routes(app).single().nameAcked)
        assertEquals(2L,RouteTracker.routes(app).single().nameRevision)
    }
    @Test fun validationAndExport() {
        fixture()
        for(bad in listOf("a\nb","\u0000","x".repeat(81),"a\u202Eb"))
            assertThrows(IllegalArgumentException::class.java) { RouteTracker.rename(app,id,bad,0) }
        val r=RouteTracker.rename(app,id,"Ruta & <norte>",0)
        val points=RouteTracker.points(app,id)
        val gpx=StringWriter();RouteExport.write(gpx,"gpx",r,points)
        assertTrue(gpx.toString().contains("Ruta &amp; &lt;norte&gt;"))
        val geo=StringWriter();RouteExport.write(geo,"geojson",r,points)
        val json=org.json.JSONObject(geo.toString())
        assertEquals("Ruta & <norte>",json.getString("routeName"))
        assertEquals(1,json.getJSONArray("features").length())
    }
    @Test fun remoteConsentAndNavigation() {
        fixture()
        RemoteSettings.setAllowed(app,false)
        RouteCommands.execute(app,"test","route_rename",org.json.JSONObject().put("routeId",id).put("name","Remoto").put("expectedRevision",0))
        assertNull(RouteTracker.routes(app).single().name)
        RemoteSettings.setAllowed(app,true)
        RouteCommands.execute(app,"test2","route_rename",org.json.JSONObject().put("routeId",id).put("name","Desde MCP").put("expectedRevision",0))
        assertEquals("Desde MCP",RouteTracker.routes(app).single().name)
        RemoteSettings.setAllowed(app,false)
        RouteCommands.execute(app,"test3","route_rename",org.json.JSONObject().put("routeId",id).put("name","No").put("expectedRevision",1))
        assertEquals("Desde MCP",RouteTracker.routes(app).single().name)
        val activity=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        activity.get().findViewById<View>(R.id.nav_routes).performClick()
        val panel=activity.get().findViewById<LinearLayout>(R.id.route_panel)
        fun find(v:View):View? {
            if(v.contentDescription=="Editar nombre del viaje") return v
            if(v is android.view.ViewGroup) for(i in 0 until v.childCount) find(v.getChildAt(i))?.let { return it }
            return null
        }
        val edit=find(panel);assertNotNull(edit);edit!!.performClick()
        val dialog=org.robolectric.shadows.ShadowDialog.getLatestDialog()
        // The dialog uses a custom EditText, so verify the visible dialog and cancel.
        assertTrue(dialog.isShowing);dialog.dismiss()
        activity.pause().stop().destroy()
    }
    @Test fun dashboardPencilEditsCurrentTrip() {
        fixture()
        app.openOrCreateDatabase("route_tracking.db",0,null).use {
            it.execSQL("UPDATE routes SET state='active' WHERE id=?",arrayOf(id))
        }
        val activity=Robolectric.buildActivity(MainActivity::class.java).create().start().resume().visible()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        val pencil=activity.get().findViewById<View>(R.id.edit_current_trip)
        assertEquals(View.VISIBLE,pencil.visibility);pencil.performClick()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        val dialog=org.robolectric.shadows.ShadowDialog.getLatestDialog()
        fun find(v:View):android.widget.EditText? {
            if(v is android.widget.EditText) return v
            if(v is android.view.ViewGroup) for(i in 0 until v.childCount) find(v.getChildAt(i))?.let { return it }
            return null
        }
        val field=find(dialog.window!!.decorView)!!
        field.setText("Viaje de prueba")
        (dialog as androidx.appcompat.app.AlertDialog).getButton(androidx.appcompat.app.AlertDialog.BUTTON_POSITIVE).performClick()
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        try {
            assertEquals("Viaje de prueba",RouteTracker.routes(app).single().name)
        } finally {
            activity.pause().stop().destroy()
            RouteTracker.change(app,id,"ended")
            app.stopService(android.content.Intent(app,DeviceLinkService::class.java))
            LocationFeatures.serviceStopped(app)
            TripAutomation.locationForegroundAllowed=false
            RemoteGpsConnection.cloudDisabled(app)
        }
    }

}
