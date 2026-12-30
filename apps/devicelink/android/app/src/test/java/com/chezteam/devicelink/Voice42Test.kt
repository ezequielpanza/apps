package com.chezteam.devicelink

import android.Manifest
import android.app.Application
import android.media.AudioDeviceInfo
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
class Voice42Test {
    @Before fun reset() {
        val c=RuntimeEnvironment.getApplication()
        ConnectionState.setEnabled(c,false)
        for(n in listOf("acoustic_local","travel_events","device_signals","event_actions")) c.getSharedPreferences(n,0).edit().clear().commit()
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null)
        c.deleteDatabase("travel_events.db")
    }
    private val voice=AcousticAnalysis.Frame(-30.0,true,true)
    private val quiet=AcousticAnalysis.Frame(-65.0,false,true)
    @Test fun noEndWithoutStartAndBriefPausesDoNotEnd() {
        val d=VoiceActivity.Detector(VoiceActivity.Timing())
        fun f(frame:AcousticAnalysis.Frame,t:Long)=d.update(frame,t,-40.0,3.0)
        for(t in 20L..500L step 20) assertNull(f(quiet,t))
        for(t in 520L..760L step 20) assertNull(f(voice,t))
        assertEquals(VoiceActivity.Edge.START,f(voice,780))
        for(t in 800L..1100L step 20) assertNull(f(quiet,t))
        assertNull(f(voice,1120))
        for(t in 1140L..1920L step 20) assertNull(f(quiet,t))
        assertEquals(VoiceActivity.Edge.END,f(quiet,1940))
        for(t in 1960L..2200L step 20) assertNull(f(quiet,t))
    }
    @Test fun gapsAndMutedInputInvalidateWithoutFalseEnd() {
        val d=VoiceActivity.Detector(VoiceActivity.Timing())
        fun f(frame:AcousticAnalysis.Frame,t:Long)=d.update(frame,t,-40.0,3.0)
        for(t in 20L..260L step 20) assertNull(f(voice,t))
        assertEquals(VoiceActivity.Edge.START,f(voice,280))
        assertNull(f(AcousticAnalysis.Frame(-120.0,false,false),300))
        for(t in 320L..1500L step 20) assertNull(f(quiet,t))
        assertNull(f(voice,1520));assertNull(f(voice,2000))
        assertFalse(d.speaking)
    }
    @Test fun onsetToleranceAndHysteresis() {
        val d=VoiceActivity.Detector(VoiceActivity.Timing())
        fun f(v:AcousticAnalysis.Frame,t:Long)=d.update(v,t,-40.0,3.0)
        assertNull(f(voice,20));assertNull(f(voice,100));assertNull(f(quiet,160))
        assertNull(f(voice,220));assertEquals(VoiceActivity.Edge.START,f(voice,280))
        for(t in 320L..1400L step 20) assertNull(f(AcousticAnalysis.Frame(-42.0,true,true),t))
    }
    @Test fun toneNoiseAndSpeechLikeFixtures() {
        fun wave(f:(Int)->Double)=ShortArray(320) { f(it).toInt().coerceIn(-32768,32767).toShort() }
        val tone=wave { 7000*sin(2*PI*440*it/16000) }
        val multi=wave { 3500*sin(2*PI*400*it/16000)+3000*sin(2*PI*850*it/16000)+2500*sin(2*PI*1450*it/16000)+2200*sin(2*PI*2300*it/16000) }
        assertFalse(AcousticAnalysis.frame(tone,320).voiceLike)
        assertTrue(AcousticAnalysis.frame(multi,320).voiceLike)
        val random=java.util.Random(42)
        val noise=ShortArray(320) { (random.nextDouble()*16000-8000).toInt().toShort() }
        assertFalse(AcousticAnalysis.frame(noise,320).voiceLike)
        assertFalse(AcousticAnalysis.frame(ShortArray(320),320).valid)
    }
    @Test fun fallbackRequiresExplicitAutomaticConsent() {
        assertFalse(AcousticInput.canFallback("auto",false,false,AudioDeviceInfo.TYPE_BLUETOOTH_SCO))
        assertFalse(AcousticInput.canFallback("phone",true,false,AudioDeviceInfo.TYPE_BLUETOOTH_SCO))
        assertFalse(AcousticInput.canFallback("headset",true,false,AudioDeviceInfo.TYPE_BLUETOOTH_SCO))
        assertTrue(AcousticInput.canFallback("auto",true,false,AudioDeviceInfo.TYPE_BLUETOOTH_SCO))
        assertFalse(AcousticInput.canFallback("auto",true,true,AudioDeviceInfo.TYPE_BLUETOOTH_SCO))
    }
    @Test fun pauseForTtsDoesNotEmitAnEnd() {
        val d=VoiceActivity.Detector(VoiceActivity.Timing())
        for(t in 20L..260L step 20) d.update(voice,t,-40.0,3.0)
        assertEquals(VoiceActivity.Edge.START,d.update(voice,280,-40.0,3.0))
        d.reset()
        for(t in 300L..1500L step 20) assertNull(d.update(quiet,t,-40.0,3.0))
    }
    @Test fun settingsAndPermissionsRemainLocal() {
        val c=RuntimeEnvironment.getApplication()
        c.getSharedPreferences("acoustic_local",0).edit().clear().commit()
        assertEquals("auto",AcousticInput.selection(c));assertFalse(AcousticInput.fallback(c))
        assertEquals(250,VoiceActivity.timing(c).onsetMs)
        VoiceActivity.saveTiming(c,300,900);assertEquals(900,VoiceActivity.timing(c).offsetMs)
        assertThrows(IllegalArgumentException::class.java) { VoiceActivity.saveTiming(c,1,900) }
        shadowOf(c).denyPermissions(Manifest.permission.RECORD_AUDIO)
        assertFalse(AcousticSessionService.allowed(c))
        assertEquals(org.json.JSONObject.NULL,AudioEnvironment.status(c).getJSONObject("microphone").get("inputName"))
        assertTrue(AcousticInput.choose(emptyList(),"auto",false).device==null)
        assertTrue(AcousticInput.choose(emptyList(),"missing",true).device==null)
    }
    @Test fun legacyRulesAndAckRemainIntact() {
        val c=RuntimeEnvironment.getApplication()
        TravelEvents.setEnabled(c,"voice_started",true)
        val rule=TravelEvents.rules(c).first { it.optString("kind")=="voice_started" }
        TravelEvents.save(c,rule.put("threshold",-47.0).put("durationSeconds",3))
        VoiceActivity.timing(c)
        val saved=TravelEvents.rules(c).first { it.getString("id")==rule.getString("id") }
        assertEquals(-47.0,saved.getDouble("threshold"),0.0)
        assertEquals(3L,saved.getLong("durationSeconds"))
        assertTrue(TravelEvents.emit(c,"voice_started",rule.getString("id"),100000,org.json.JSONObject(),"fixture-start"))
        assertFalse(TravelEvents.emit(c,"voice_started",rule.getString("id"),100000,org.json.JSONObject(),"fixture-start"))
        assertEquals(1L,TravelEvents.pending(c))
        TravelEvents.drain(c,200000) { _,_ -> org.json.JSONObject().put("eventId","accepted") }
        assertEquals(0L,TravelEvents.pending(c))
        assertTrue(VoiceActivity.diagnostic(c).getJSONObject("start").getLong("cloudAckAt")>0)
    }
    @Test fun settingsEntryDoesNotStartMicrophone() {
        val a=Robolectric.buildActivity(SettingsActivity::class.java).create().start().resume().visible()
        a.get().findViewById<android.view.View>(R.id.nav_voice).performClick()
        assertTrue(a.get().findViewById<android.view.ViewGroup>(R.id.acoustic_panel).childCount>5)
        assertEquals("Sin sesión",AcousticSessionService.state)
        a.pause().stop().destroy()
    }
}
