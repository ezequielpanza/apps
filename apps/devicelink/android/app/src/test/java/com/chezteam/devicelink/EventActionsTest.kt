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
import org.robolectric.*
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[32])
class EventActionsTest {
    private lateinit var app:Application
    @Before fun setup() {
        app=RuntimeEnvironment.getApplication()
        ConnectionState.setEnabled(app,false)
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        for(p in listOf("travel_events","event_actions",EventSender.PREFS)) app.getSharedPreferences(p,0).edit().clear().commit()
        val f=TravelEvents::class.java.getDeclaredField("store");f.isAccessible=true
        (f.get(null) as? android.database.sqlite.SQLiteOpenHelper)?.close();f.set(null,null)
        app.deleteDatabase("travel_events.db");TravelEvents.stopped()
    }
    @Test fun independentActionsAndDurableDedup() {
        val now=System.currentTimeMillis()
        EventActions.save(app,"trip_started","*",EventActions.Options(true,"Inicio",false,false,60))
        assertTrue(TravelEvents.emit(app,"trip_started","route",now,JSONObject(),"one"))
        assertFalse(TravelEvents.emit(app,"trip_started","route",now,JSONObject(),"one"))
        assertEquals(0L,TravelEvents.pending(app))
        assertTrue(EventActions.status(app)!!.contains("voice_disabled"))
        EventActions.save(app,"trip_ended","*",EventActions.Options(false,"",true,false,60))
        TravelEvents.emit(app,"trip_ended","route",now,JSONObject(),"two")
        assertEquals(1L,TravelEvents.pending(app))
        EventActions.save(app,"connection_lost","*",EventActions.Options(true,"Sin conexión",true,true,60))
        TravelEvents.emit(app,"connection_lost","episode",now,JSONObject(),"three")
        assertEquals(3L,TravelEvents.pending(app)) // event plus explicit playback error receipt
        EventActions.save(app,"connection_restored","*",EventActions.Options(false,"",false,false,60))
        assertFalse(TravelEvents.emit(app,"connection_restored","episode",now,JSONObject(),"four"))
    }
    @Test fun rulesAndDeliveriesAreSeparateAndCancelable() {
        val r=TravelEvents.defaultRule("time_alarm").put("threshold",60.0)
            .put("atMillis",System.currentTimeMillis()+60000)
        TravelEvents.save(app,r)
        EventActions.save(app,"time_alarm",r.getString("id"),EventActions.Options(true,"Tiempo",false,false,30))
        val view=PendingEvents.snapshot(app)
        assertEquals(1,view.rules.size);assertTrue(view.delivery.isEmpty())
        TravelEvents.emit(app,"time_alarm",r.getString("id"),System.currentTimeMillis(),JSONObject(),"timer")
        assertTrue(PendingEvents.snapshot(app).delivery.isEmpty())
        PendingEvents.cancel(app,view.rules.first())
        assertTrue(PendingEvents.snapshot(app).rules.isEmpty())
    }
    @Test fun gpsRulesAndTimeUseTheirConfiguredActions() {
        for(k in listOf("geofence_enter","speed_alarm","distance_alarm","time_alarm")) {
            val r=TravelEvents.defaultRule(k).put("threshold",when(k) {"geofence_enter"->100.0;else->5.0})
            if(k=="geofence_enter") r.put("latitude",10.0).put("longitude",20.0)
            if(k=="distance_alarm") r.put("mode","reference").put("latitude",10.0).put("longitude",20.0)
            if(k=="time_alarm") r.put("atMillis",System.currentTimeMillis()-1000).put("repeat",false)
            TravelEvents.save(app,r)
            EventActions.save(app,k,r.getString("id"),EventActions.Options(false,"",true,false,60))
        }
        fun fix(lat:Double,speed:Float)=Location("gps").apply {
            latitude=lat;longitude=20.0;accuracy=3f;this.speed=speed;speedAccuracyMetersPerSecond=0.1f
            time=System.currentTimeMillis();elapsedRealtimeNanos=SystemClock.elapsedRealtimeNanos()
        }
        TravelEvents.location(app,fix(10.01,10f))
        ShadowSystemClock.advanceBy(Duration.ofSeconds(2))
        TravelEvents.location(app,fix(10.0,10f))
        TravelEvents.tick(app)
        val kinds=TravelEvents.queued(app).map { it.getString("kind") }.toSet()
        assertTrue(kinds.containsAll(listOf("geofence_enter","speed_alarm","time_alarm")))
        assertTrue("distance_alarm" in kinds)
    }
    @Test fun legacyTimerRunsOfflineAndRemoteActionsRequireConsent() {
        val id="cmd_test_timer"
        val job=JSONObject().put("id",id).put("type","timer").put("text","Aviso")
            .put("dueAt",System.currentTimeMillis()-1000)
        app.getSharedPreferences(EventSender.PREFS,0).edit()
            .putString("requested_event_jobs",org.json.JSONArray().put(job).toString()).commit()
        EventActions.save(app,"time_alarm",id,EventActions.Options(true,"Aviso",false,false,30))
        EventSender.tickLocal(app)
        val end=System.currentTimeMillis()+5000
        while(EventSender.pendingJobs(app).isNotEmpty() && System.currentTimeMillis()<end) Thread.sleep(20)
        assertTrue(EventSender.pendingJobs(app).isEmpty())
        assertEquals(0L,TravelEvents.pending(app))
        val patch=JSONObject().put("action","actions_set").put("kind","trip_started")
            .put("actions",EventActions.Options(true,"Inicio",false,false,60).json())
        RemoteSettings.setAllowed(app,false)
        TravelEvents.command(app,"denied",patch)
        assertFalse(EventActions.get(app,"trip_started").speak)
        RemoteSettings.setAllowed(app,true)
        TravelEvents.command(app,"allowed",patch)
        assertTrue(EventActions.get(app,"trip_started").speak)
        RemoteSettings.setAllowed(app,false)
    }
    @Test fun offlineVoiceCompletionAndExpiry() {
        VoiceOutput.shutdown()
        org.robolectric.shadows.ShadowTextToSpeech.reset()
        val voice=android.speech.tts.Voice("offline",java.util.Locale.US,400,200,false,emptySet())
        org.robolectric.shadows.ShadowTextToSpeech.addVoice(voice)
        app.getSharedPreferences(EventSender.PREFS,0).edit().putBoolean("feature_voice",true)
            .putBoolean("feature_voice_silent",false).putString("voice_locale","en-US").commit()
        val phases=mutableListOf<String>()
        VoiceOutput.speakLocal(app,"Hello","sample",System.currentTimeMillis()+60000) { phase,_ -> phases.add(phase) }
        val tts=org.robolectric.shadows.ShadowTextToSpeech.getLastTextToSpeechInstance()
        val shadow=shadowOf(tts)
        shadow.onInitListener.onInit(android.speech.tts.TextToSpeech.SUCCESS)
        assertEquals("Hello",shadow.lastSpokenText)
        shadow.utteranceProgressListener.onStart("local_sample")
        shadow.utteranceProgressListener.onDone("local_sample")
        assertEquals(listOf("played"),phases)
        VoiceOutput.speakLocal(app,"Old","expired",0) { phase,_ -> phases.add(phase) }
        assertEquals("expired",phases.last())
        VoiceOutput.shutdown()
    }
    @Test fun rejectsInvalidTextAndConsentAndOpensRealDashboard() {
        assertThrows(IllegalArgumentException::class.java) {
            EventActions.parse(JSONObject().put("speak",true).put("text","x".repeat(501)))
        }
        var result=""
        VoiceOutput.speakLocal(app,"Vencido","expired",0) { phase,_ -> result=phase }
        assertTrue(result in setOf("error","expired","muted"))
        TravelEvents.command(app,"denied",JSONObject().put("action","actions_set").put("kind","trip_started")
            .put("actions",EventActions.Options(true,"Hola").json()))
        assertFalse(EventActions.any(app,"trip_started"))
        val ctl=Robolectric.buildActivity(MainActivity::class.java).create().start().resume().visible()
        ctl.get().findViewById<View>(R.id.pending_toggle).performClick()
        assertEquals(View.VISIBLE,ctl.get().findViewById<View>(R.id.pending_rows).visibility)
        ctl.pause().stop().destroy()
        DeviceSocketTransport.stop()
    }
}
