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
import kotlin.math.*

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class Acoustic41Test {
    private lateinit var app:Application
    @Before fun reset() {
        app=RuntimeEnvironment.getApplication()
        ConnectionState.setEnabled(app,false)
        for(n in listOf("travel_events","device_signals","event_actions")) app.getSharedPreferences(n,0).edit().clear().commit()
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null)
        app.deleteDatabase("travel_events.db")
        shadowOf(app).denyPermissions(Manifest.permission.RECORD_AUDIO)
    }
    @Test fun frameAndMissingSignal() {
        val wave=ShortArray(320) { (8000*sin(2*PI*440*it/16000)).toInt().toShort() }
        val f=AcousticAnalysis.frame(wave,wave.size)
        assertTrue(f.valid);assertTrue(f.voiceLike);assertTrue(f.dbfs in -17.0..-14.0)
        assertFalse(AcousticAnalysis.frame(ShortArray(320),320).valid)
        assertFalse(AcousticAnalysis.frame(wave,321).valid)
    }
    @Test fun sustainedThresholdHysteresisAndGaps() {
        val g=AcousticAnalysis.Gate()
        fun f(db:Double,t:Long,voice:Boolean=false)=g.update("ambient_above",AcousticAnalysis.Frame(db,voice,true),t,-35.0,3.0,1000)
        assertFalse(f(-34.0,100));assertFalse(f(-34.0,600));assertTrue(f(-34.0,1100))
        assertFalse(f(-36.0,1200));assertFalse(f(-34.0,1800))
        assertFalse(f(-39.0,1900));assertFalse(f(-34.0,2000))
        assertFalse(f(-34.0,5000));assertFalse(f(-34.0,5500))
        assertFalse(g.update("ambient_above",AcousticAnalysis.Frame(-20.0,true,false),5600,-35.0,3.0,1000))
    }
    @Test fun estimatedVoiceEndRequiresPriorSustainedSignal() {
        val g=AcousticAnalysis.Gate()
        fun f(v:Boolean,t:Long)=g.update("voice_ended",AcousticAnalysis.Frame(if(v) -25.0 else -55.0,v,true),t,-40.0,3.0,500)
        assertFalse(f(false,100));assertFalse(f(true,200));assertFalse(f(true,600))
        assertFalse(f(false,700));assertFalse(f(true,800));assertFalse(f(true,1200))
        assertFalse(f(false,1300));assertTrue(f(false,1800));assertFalse(f(false,2300))
    }
    @Test fun permissionAndLocalSessionNeverStartByEnablingRules() {
        assertFalse(AcousticSessionService.allowed(app))
        assertTrue(AudioEnvironment.keys.all { !TravelEvents.enabled(app,it) })
        TravelEvents.setEnabled(app,"ambient_above",true)
        assertFalse(AcousticSessionService.allowed(app))
        shadowOf(app).grantPermissions(Manifest.permission.RECORD_AUDIO)
        assertTrue(AcousticSessionService.allowed(app))
        shadowOf(app).denyPermissions(Manifest.permission.RECORD_AUDIO)
        assertFalse(AcousticSessionService.allowed(app))
        assertEquals("Sin sesión",AcousticSessionService.state)
        assertThrows(IllegalArgumentException::class.java) { TravelEvents.save(app,TravelEvents.defaultRule("ambient_above").put("hysteresis",0)) }
    }
    @Test fun volumeFilterAndStatusAreReadOnly() {
        val status=AudioEnvironment.status(app)
        assertTrue(status.getJSONObject("streams").has("volume_media"))
        assertFalse(status.getBoolean("phraseRecognitionSupported"))
        TravelEvents.setEnabled(app,"volume_media",true)
        val r=TravelEvents.rules(app).first { it.getString("kind")=="volume_media" }
        TravelEvents.save(app,r.put("edge","mute"))
        DeviceSignals.recordTransition(app,"volume_media","level",100000,JSONObject())
        assertEquals(0L,TravelEvents.pending(app))
        DeviceSignals.recordTransition(app,"volume_media","mute",100000,JSONObject())
        assertEquals(1L,TravelEvents.pending(app))
    }
    @Test fun settingsVoiceEntryDoesNotRequestPermissionOrStartCapture() {
        val a=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        a.get().findViewById<android.view.View>(R.id.nav_voice).performClick()
        assertTrue(a.get().findViewById<android.view.ViewGroup>(R.id.acoustic_panel).childCount>3)
        assertFalse(AcousticSessionService.allowed(app))
        assertEquals("Sin sesión",AcousticSessionService.state)
        a.pause().stop().destroy()
    }
}
