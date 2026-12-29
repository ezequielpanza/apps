package com.chezteam.devicelink;

import android.Manifest;
import android.app.Application;
import android.location.LocationManager;
import android.os.SystemClock;
import android.widget.Spinner;
import java.time.Duration;
import org.json.JSONObject;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowLooper;
import org.robolectric.shadows.ShadowSystemClock;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=32)
public class RemoteGpsConnectionTest {
    private Application app;
    private LocationManager manager;
    @Before public void setup() {
        app=RuntimeEnvironment.getApplication();
        shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION);
        manager=app.getSystemService(LocationManager.class);
        shadowOf(manager).setProviderEnabled(LocationManager.GPS_PROVIDER,true);
        app.getSharedPreferences(EventSender.PREFS,0).edit().clear().commit();
        ConnectionState.INSTANCE.setEnabled(app,false);
        RemoteGpsConnection.INSTANCE.cloudDisabled(app);
        LocationFeatures.INSTANCE.setEnabled(app,"gps",true);
        LocationFeatures.INSTANCE.setEnabled(app,"speed",true);
        ShadowLooper.idleMainLooper();
        ConnectionState.INSTANCE.setEnabled(app,true);
        TripAutomation.INSTANCE.setLocationForegroundAllowed(true);
        LocationFeatures.INSTANCE.serviceStarted(app);
        RemoteGpsConnection.INSTANCE.authenticated(app);
        ShadowLooper.idleMainLooper();
    }
    @After public void cleanup() {
        TripAutomation.INSTANCE.setLocationForegroundAllowed(false);
        ConnectionState.INSTANCE.setEnabled(app,false);
        RemoteGpsConnection.INSTANCE.cloudDisabled(app);
        LocationFeatures.INSTANCE.serviceStopped(app);
        LocationFeatures.INSTANCE.showDashboard(app,false,null);
        ShadowLooper.idleMainLooper();
    }
    private int listeners() { return shadowOf(manager).getLocationUpdateListeners(LocationManager.GPS_PROVIDER).size(); }
    private void advance(int seconds) { ShadowSystemClock.advanceBy(Duration.ofSeconds(seconds)); }
    private void point(String id, String type) throws Exception {
        LocationFeatures.INSTANCE.command(app,id,type,new JSONObject().put("timeoutSeconds",120));
        ShadowLooper.idleMainLooper();
    }
    @Test public void windowUsesFirstLossAndMonotonicDeadline() throws Exception {
        RemoteConnectionWindow w=new RemoteConnectionWindow();
        w.timeout(30000);
        w.lost(100); assertEquals(-1,w.deadline()); // failed initial connects do not start a window
        assertFalse(w.authenticate(1000)); w.lost(2000); w.lost(12000);
        assertEquals(32000,w.deadline());
        assertFalse(w.authenticate(31999)); // reconnect before deadline
        w.lost(40000); assertTrue(w.authenticate(70000)); // at deadline expires
        w.lost(80000); w.timeout(5000);
        assertFalse(w.expire(84999)); assertTrue(w.expire(85000));
        w.lost(90000); assertEquals(-1,w.deadline());
    }
    @Test public void pingFailureAndSocketFailureStartOneWindow() throws Exception {
        assertFalse(RemoteConnectionWindow.pongExpired(75000,0,30));
        assertTrue(RemoteConnectionWindow.pongExpired(75001,0,30));
        // Exercise the same failure handler used by WebSocket onFailure/onClosed.
        Class<?> transport=DeviceSocketTransport.class;
        for (String name:new String[]{"app","authenticated"}) {
            java.lang.reflect.Field f=transport.getDeclaredField(name); f.setAccessible(true);
            if (name.equals("app")) f.set(null,app); else f.setBoolean(null,true);
        }
        java.lang.reflect.Field generation=transport.getDeclaredField("generation");
        generation.setAccessible(true);
        java.lang.reflect.Method failed=transport.getDeclaredMethod("failed",long.class,Integer.class);
        failed.setAccessible(true); failed.invoke(DeviceSocketTransport.INSTANCE,generation.getLong(null),null);
        java.lang.reflect.Field worker=transport.getDeclaredField("worker");worker.setAccessible(true);
        ((java.util.concurrent.ExecutorService)worker.get(null)).submit(()->{}).get();
        LocationFeatures.INSTANCE.setGpsDisconnectTimeout(app,5);
        point("pending","get_location"); assertEquals(1,listeners());
        advance(5); RemoteGpsConnection.INSTANCE.check(); assertEquals(0,listeners());
        DeviceSocketTransport.INSTANCE.stop(null);
        ((java.util.concurrent.ExecutorService)worker.get(null)).submit(()->{}).get();
    }
    @Test public void pointSurvivesShortLossAndIsCancelledOnceAfterDeadline() throws Exception {
        LocationFeatures.INSTANCE.setGpsDisconnectTimeout(app,5);
        long ticket=RemoteGpsConnection.INSTANCE.ticket();
        point("point","get_location"); assertEquals(1,listeners());
        RemoteGpsConnection.INSTANCE.disconnected(app);
        advance(4); RemoteGpsConnection.INSTANCE.authenticated(app); ShadowLooper.idleMainLooper();
        assertEquals(1,listeners()); assertTrue(RemoteGpsConnection.INSTANCE.allowed(ticket));
        RemoteGpsConnection.INSTANCE.disconnected(app); advance(3);
        RemoteGpsConnection.INSTANCE.disconnected(app); // failed reconnect must not restart timer
        advance(2); RemoteGpsConnection.INSTANCE.check();
        assertEquals(0,listeners()); assertFalse(RemoteGpsConnection.INSTANCE.allowed(ticket));
        RemoteGpsConnection.INSTANCE.authenticated(app); ShadowLooper.idleMainLooper();
        assertEquals(0,listeners()); assertFalse(RemoteGpsConnection.INSTANCE.allowed(ticket));
        point("new","get_speed"); assertEquals(1,listeners());
    }
    @Test public void physicalNetworkLossStartsDeadlineWithoutRepeatedResets() throws Exception {
        LocationFeatures.INSTANCE.setGpsDisconnectTimeout(app,5);
        point("network","get_location");
        Class<?> transport=DeviceSocketTransport.class;
        android.net.Network network=org.robolectric.shadows.ShadowNetwork.newInstance(77);
        java.lang.reflect.Field bound=transport.getDeclaredField("bound"); bound.setAccessible(true); bound.set(null,network);
        java.lang.reflect.Field appField=transport.getDeclaredField("app"); appField.setAccessible(true); appField.set(null,app);
        java.lang.reflect.Field auth=transport.getDeclaredField("authenticated"); auth.setAccessible(true); auth.setBoolean(null,true);
        java.lang.reflect.Field worker=transport.getDeclaredField("worker");worker.setAccessible(true);
        java.util.concurrent.ExecutorService executor=(java.util.concurrent.ExecutorService)worker.get(null);
        DeviceSocketTransport.INSTANCE.networkLost(network); executor.submit(()->{}).get();
        advance(3); DeviceSocketTransport.INSTANCE.networkLost(network); executor.submit(()->{}).get();
        assertEquals(1,listeners()); advance(2); RemoteGpsConnection.INSTANCE.check(); assertEquals(0,listeners());
        DeviceSocketTransport.INSTANCE.stop(null); executor.submit(()->{}).get();
        java.lang.reflect.Field sender=EventSender.class.getDeclaredField("executor");sender.setAccessible(true);
        ((java.util.concurrent.ExecutorService)sender.get(null)).submit(()->{}).get();
        org.json.JSONArray jobs=new org.json.JSONArray(app.getSharedPreferences(EventSender.PREFS,0).getString("requested_event_jobs","[]"));
        int count=0;
        for(int i=0;i<jobs.length();i++) {
            JSONObject job=jobs.getJSONObject(i);
            if ("network".equals(job.optString("id"))) {
                count++; assertEquals("error",job.getJSONObject("response").getString("phase"));
            }
        }
        assertEquals(1,count);
    }
    @Test public void shorterPointTimeoutAndGeofenceRemainIndependent() throws Exception {
        LocationFeatures.INSTANCE.setEnabled(app,"geofences",true); ShadowLooper.idleMainLooper();
        LocationFeatures.INSTANCE.command(app,"fence","set_geofence",new JSONObject()
            .put("latitude",18).put("longitude",-66).put("radiusMeters",100));
        ShadowLooper.idleMainLooper();
        LocationFeatures.INSTANCE.command(app,"short","get_location",new JSONObject().put("timeoutSeconds",5));
        ShadowLooper.idleMainLooper(); RemoteGpsConnection.INSTANCE.disconnected(app);
        advance(6); LocationFeatures.INSTANCE.refresh(app);
        assertEquals(1,listeners()); // geofence remains active
        advance(25); RemoteGpsConnection.INSTANCE.check();
        assertEquals(1,listeners());
        LocationFeatures.INSTANCE.setEnabled(app,"geofences",false); ShadowLooper.idleMainLooper();
        assertEquals(0,listeners());
    }
    @Test public void liveStopsAndLocalMonitoringSurvivesBackgroundAndCloudOff() throws Exception {
        LocationFeatures.INSTANCE.setGpsDisconnectTimeout(app,5);
        LocationFeatures.INSTANCE.setEnabled(app,"continuous_gps",true);
        ShadowLooper.idleMainLooper();
        LiveSession.INSTANCE.start(app,"live",new JSONObject().put("fields",new org.json.JSONArray().put("speed")).put("durationSeconds",120));
        assertTrue(LiveSession.INSTANCE.getActive());
        ActivityController<MainActivity> main=Robolectric.buildActivity(MainActivity.class).create().start().resume();
        main.pause().stop().destroy();
        RemoteGpsConnection.INSTANCE.disconnected(app); advance(5); RemoteGpsConnection.INSTANCE.check();
        assertFalse(LiveSession.INSTANCE.getActive()); assertEquals(1,listeners());
        ConnectionState.INSTANCE.setEnabled(app,false); RemoteGpsConnection.INSTANCE.cloudDisabled(app);
        assertTrue(LocationFeatures.INSTANCE.hasLocalDemand(app)); assertEquals(1,listeners());
        LocationFeatures.INSTANCE.setEnabled(app,"continuous_gps",false); ShadowLooper.idleMainLooper();
        assertEquals(0,listeners());
    }
    @Test public void settingChangeUsesOriginalLossAndCannotReviveExpiredDemand() throws Exception {
        assertEquals(30,LocationFeatures.INSTANCE.gpsDisconnectTimeout(app));
        point("speed","get_speed");
        RemoteGpsConnection.INSTANCE.disconnected(app); advance(10);
        LocationFeatures.INSTANCE.setGpsDisconnectTimeout(app,15);
        assertEquals(1,listeners());
        advance(5); LocationFeatures.INSTANCE.setGpsDisconnectTimeout(app,120);
        assertEquals(0,listeners());
        assertEquals(120,LocationFeatures.INSTANCE.gpsDisconnectTimeout(app));
        RemoteGpsConnection.INSTANCE.authenticated(app); ShadowLooper.idleMainLooper();
        assertEquals(0,listeners());
    }
    @Test public void cloudOffCancelsRemoteButKeepsLocalRulesAndVisibleGps() throws Exception {
        LocationFeatures.INSTANCE.setEnabled(app,"speed_alarms",true); ShadowLooper.idleMainLooper();
        LocationFeatures.INSTANCE.command(app,"rule","set_speed_alarm",new JSONObject().put("comparison","above").put("thresholdKmh",50));
        ShadowLooper.idleMainLooper();
        point("point","get_location");
        LocationFeatures.INSTANCE.showDashboard(app,true,null);
        ConnectionState.INSTANCE.setEnabled(app,false); RemoteGpsConnection.INSTANCE.cloudDisabled(app);
        assertTrue(LocationFeatures.INSTANCE.hasLocalDemand(app)); assertEquals(1,listeners());
        LocationFeatures.INSTANCE.showDashboard(app,false,null); assertEquals(1,listeners());
        LocationFeatures.INSTANCE.setEnabled(app,"speed_alarms",false); ShadowLooper.idleMainLooper();
        assertEquals(0,listeners());
    }
    @Test public void actualSettingsPersistsAllTimeouts() throws Exception {
        ActivityController<SettingsActivity> settings=Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        Spinner selector=settings.get().findViewById(R.id.gps_disconnect_timeout);
        assertEquals(5,selector.getCount()); assertEquals(2,selector.getSelectedItemPosition());
        long[] seconds={5,15,30,60,120};
        for (int i=0;i<seconds.length;i++) {
            selector.setSelection(i); ShadowLooper.idleMainLooper();
            assertEquals(seconds[i],LocationFeatures.INSTANCE.gpsDisconnectTimeout(app));
        }
        settings.pause().stop().destroy();
    }
}
