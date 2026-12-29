package com.chezteam.devicelink

import android.app.Application
import android.location.Location
import android.os.SystemClock
import android.Manifest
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
class StopEvidenceTest {
    private fun fix(t:Long,speed:Float=0f,accuracy:Float=5f,speedAccuracy:Float=0.6f,lat:Double=10.0) =
        Location("gps").apply {
            latitude=lat;longitude=20.0;this.accuracy=accuracy;this.speed=speed
            speedAccuracyMetersPerSecond=speedAccuracy;elapsedRealtimeNanos=t
        }
    private val base=1_000_000_000L
    private fun sample(e:StopEvidence,sec:Long,speed:Float=0f,accuracy:Float=5f,sa:Float=0.6f,lat:Double=10.0):Boolean {
        val t=base+sec*1_000_000_000L
        return e.accept(fix(t,speed,accuracy,sa,lat),t,1.0,60)
    }
    @Test fun validLowSpeedClosesAtBoundaryDespiteModerateSpeedUncertainty() {
        val e=StopEvidence()
        for(s in 0L..55L step 5) assertFalse(sample(e,s))
        assertTrue(sample(e,60))
    }
    @Test fun thresholdMotionGapsAndMissingSpeedNeverCountAsStop() {
        val e=StopEvidence()
        for(s in 0L..55L step 5) assertFalse(sample(e,s))
        assertFalse(sample(e,60,1f/3.6f + 0.001f))
        for(s in 65L..115L step 5) assertFalse(sample(e,s))
        assertFalse(sample(e,145)) // lost fix
        val t=base+150_000_000_000L
        val noSpeed=fix(t).apply { removeSpeed() }
        assertFalse(e.accept(noSpeed,t,1.0,60))
        assertFalse(sample(e,155))
        assertFalse(sample(e,160,sa=2f))
        assertFalse(sample(e,165,accuracy=100f))
        assertFalse(sample(e,170))
    }
    @Test fun jitterAllowedButDisplacementAndStaleFixResetEvidence() {
        val e=StopEvidence()
        for(s in 0L..30L step 5) assertFalse(sample(e,s,lat=10.0+(s%3)*0.00001))
        assertFalse(sample(e,35,lat=10.01))
        val t=base+40_000_000_000L
        assertFalse(e.accept(fix(t),t+6_000_000_000L,1.0,60))
        assertFalse(sample(e,45))
        assertFalse(sample(e,45)) // duplicate
        assertFalse(sample(e,50))
    }
    @Test fun gpsCallbacksCloseManualTripWithoutRecordingAnotherPoint() {
        val app=RuntimeEnvironment.getApplication()
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION)
        val manager=app.getSystemService(android.location.LocationManager::class.java)
        shadowOf(manager).setProviderEnabled("gps",true)
        ConnectionState.setEnabled(app,false)
        app.getSharedPreferences("trip_automation",0).edit().clear().commit()
        TripAutomation.saveConfig(app,TripAutomation.Config(5.0,60,1.0,60))
        TripAutomation.locationForegroundAllowed=true
        LocationFeatures.serviceStarted(app)
        val id=RouteTracker.start(app,RouteTracker.Options("time",300,500.0,"local"),Long.MAX_VALUE,endMode="stop")
        try {
            for(i in 0..12) {
                ShadowSystemClock.advanceBy(Duration.ofSeconds(5))
                val ns=SystemClock.elapsedRealtimeNanos()
                val l=fix(ns,speedAccuracy=0.6f).apply { time=System.currentTimeMillis() }
                shadowOf(manager).simulateLocation(l)
                org.robolectric.shadows.ShadowLooper.idleMainLooper()
            }
            assertNull(RouteTracker.active(app))
            assertEquals("ended",RouteTracker.routes(app).first { it.id==id }.state)
            assertTrue(RouteTracker.stats(app,id).first<=1)
        } finally {
            LocationFeatures.serviceStopped(app)
            TripAutomation.locationForegroundAllowed=false
        }
    }
}
