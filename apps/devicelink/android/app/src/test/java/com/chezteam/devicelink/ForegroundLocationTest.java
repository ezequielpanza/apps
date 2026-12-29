package com.chezteam.devicelink;

import android.Manifest;
import android.app.Application;
import android.location.LocationManager;
import android.location.Location;
import android.os.SystemClock;
import java.time.Duration;
import org.json.JSONObject;
import org.robolectric.shadows.ShadowSystemClock;
import android.os.Looper;
import android.widget.Spinner;
import java.lang.reflect.Field;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowLooper;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 32)
public class ForegroundLocationTest {
    private Application app;
    @Before public void setup() {
        TripAutomation.INSTANCE.setLocationForegroundAllowed(true);
        app = RuntimeEnvironment.getApplication();
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        shadowOf(app.getSystemService(LocationManager.class)).setProviderEnabled(LocationManager.GPS_PROVIDER, true);
        ConnectionState.INSTANCE.setEnabled(app, false);
        LocationFeatures.INSTANCE.setEnabled(app, "gps", true);
        LocationFeatures.INSTANCE.setGpsInterval(app, 30);
        ShadowLooper.idleMainLooper();
    }
    private long interval() throws Exception {
        Field field = LocationFeatures.class.getDeclaredField("sampling");
        field.setAccessible(true);
        return ((LocationSampling)field.get(LocationFeatures.INSTANCE)).interval();
    }
    @After public void cleanup() {
        TripAutomation.INSTANCE.setLocationForegroundAllowed(false);
        LocationFeatures.INSTANCE.serviceStopped(app);
        ConnectionState.INSTANCE.setEnabled(app,false);
        RemoteGpsConnection.INSTANCE.cloudDisabled(app);
        LocationFeatures.INSTANCE.showDashboard(app, false, null);
        ShadowLooper.idleMainLooper();
    }
    @Test public void actualDashboardLifecycleAndSetting() throws Exception {
        assertEquals(0, interval());
        ActivityController<MainActivity> main = Robolectric.buildActivity(MainActivity.class).create().start().resume();
        ShadowLooper.idleMainLooper();
        assertEquals(30000, interval());
        LocationManager manager = app.getSystemService(LocationManager.class);
        assertEquals(1, shadowOf(manager).getLocationUpdateListeners(LocationManager.GPS_PROVIDER).size());
        LocationFeatures.INSTANCE.setGpsInterval(app, 60);
        ShadowLooper.idleMainLooper();
        assertEquals(60000, interval());
        main.pause().stop();
        ShadowLooper.idleMainLooper();
        assertEquals(0, interval());
        assertEquals(0, shadowOf(manager).getLocationUpdateListeners(LocationManager.GPS_PROVIDER).size());
        main.start().resume();
        ShadowLooper.idleMainLooper();
        assertEquals(60000, interval());
        main.pause().stop().destroy();
        assertEquals(0, interval());
    }
    @Test public void pointRequestWaitsForFreshFixAndReleases() throws Exception {
        ConnectionState.INSTANCE.setEnabled(app,true);
        RemoteGpsConnection.INSTANCE.authenticated(app);
        LocationFeatures.INSTANCE.serviceStarted(app);
        assertEquals(0, interval());
        LocationFeatures.INSTANCE.command(app, "test-request", "get_location", new JSONObject());
        ShadowLooper.idleMainLooper();
        assertEquals(1000, interval());
        LocationManager manager = app.getSystemService(LocationManager.class);
        assertEquals(1, shadowOf(manager).getLocationUpdateListeners(LocationManager.GPS_PROVIDER).size());
        Location fix = new Location(LocationManager.GPS_PROVIDER);
        fix.setLatitude(18); fix.setLongitude(-66); fix.setAccuracy(5);
        fix.setTime(System.currentTimeMillis());
        fix.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos() - 1);
        shadowOf(manager).simulateLocation(fix);
        ShadowLooper.idleMainLooper();
        assertEquals(1000, interval());
        ShadowSystemClock.advanceBy(Duration.ofSeconds(1));
        fix.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
        shadowOf(manager).simulateLocation(fix);
        ShadowLooper.idleMainLooper();
        assertEquals(0, interval());
        assertEquals(0, shadowOf(manager).getLocationUpdateListeners(LocationManager.GPS_PROVIDER).size());
    }
    @Test public void explicitMonitoringSurvivesBackgroundAndStopsOnRevocation() throws Exception {
        LocationFeatures.INSTANCE.setGpsInterval(app, 120);
        LocationFeatures.INSTANCE.setEnabled(app, "continuous_gps", true);
        ShadowLooper.idleMainLooper();
        LocationFeatures.INSTANCE.serviceStarted(app);
        assertEquals(120000, interval());
        ActivityController<MainActivity> main = Robolectric.buildActivity(MainActivity.class).create().start().resume();
        main.pause().stop().destroy();
        assertEquals(120000, interval());
        LocationFeatures.INSTANCE.setEnabled(app, "speed", true);
        ShadowLooper.idleMainLooper();
        LocationFeatures.INSTANCE.setLiveLocation(app, false, true, 10000);
        assertEquals(1000, interval());
        assertEquals(1, shadowOf(app.getSystemService(LocationManager.class))
            .getLocationUpdateListeners(LocationManager.GPS_PROVIDER).size());
        LocationFeatures.INSTANCE.setLiveLocation(app, false, false, 10000);
        assertEquals(120000, interval());
        shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION);
        LocationFeatures.INSTANCE.refresh(app);
        assertEquals(0, interval());
    }
    @Test public void requestTimeoutReleasesLocation() throws Exception {
        ConnectionState.INSTANCE.setEnabled(app,true);
        RemoteGpsConnection.INSTANCE.authenticated(app);
        LocationFeatures.INSTANCE.serviceStarted(app);
        LocationFeatures.INSTANCE.command(app, "timeout", "get_location", new JSONObject().put("timeoutSeconds", 5));
        ShadowLooper.idleMainLooper();
        assertEquals(1000, interval());
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6));
        assertEquals(0, interval());
    }
    @Test public void simulatedFixesOnlyReachActiveDemand() throws Exception {
        java.util.concurrent.atomic.AtomicInteger samples = new java.util.concurrent.atomic.AtomicInteger();
        LocationManager manager = app.getSystemService(LocationManager.class);
        LocationFeatures.INSTANCE.showDashboard(app, true, () -> {
            samples.incrementAndGet();
            return kotlin.Unit.INSTANCE;
        });
        for (int i = 0; i < 3; i++) {
            ShadowSystemClock.advanceBy(Duration.ofSeconds(30));
            Location fix = new Location(LocationManager.GPS_PROVIDER);
            fix.setLatitude(18); fix.setLongitude(-66); fix.setAccuracy(5);
            fix.setTime(System.currentTimeMillis());
            fix.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
            shadowOf(manager).simulateLocation(fix);
            ShadowLooper.idleMainLooper();
        }
        assertEquals(3, samples.get());
        LocationFeatures.INSTANCE.showDashboard(app, false, null);
        Location fix = new Location(LocationManager.GPS_PROVIDER);
        fix.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
        shadowOf(manager).simulateLocation(fix);
        ShadowLooper.idleMainLooper();
        assertEquals(3, samples.get());
        assertNull(LocationFeatures.INSTANCE.dashboardLocation());
    }
    @Test public void actualSettingsSelectorPersists() {
        ActivityController<SettingsActivity> settings = Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        Spinner spinner = settings.get().findViewById(R.id.gps_interval);
        assertEquals(5, spinner.getCount());
        spinner.setSelection(4);
        ShadowLooper.idleMainLooper();
        assertEquals(120, LocationFeatures.INSTANCE.gpsInterval(app));
        settings.pause().stop().destroy();
    }
}
