package com.chezteam.devicelink;
import android.app.AlarmManager;
import android.app.Application;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import org.robolectric.shadows.ShadowNetwork;
import org.robolectric.shadows.ShadowNetworkCapabilities;
import org.robolectric.shadow.api.Shadow;
import org.json.JSONObject;
import android.widget.Spinner;
import android.widget.Button;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.shadows.ShadowLooper;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=32)
public class TransportSettingsTest {
    private Application app;
    @Before public void setup() {
        app=RuntimeEnvironment.getApplication();
        app.getSharedPreferences("transport_settings",0).edit().clear().commit();
        app.getSharedPreferences("connection_state",0).edit().clear().commit();
        ConnectionState.INSTANCE.setEnabled(app,false);
    }
    @After public void cleanup() { DeviceSocketTransport.INSTANCE.stop(null); }
    @Test public void migratesBothLegacyModesWithoutLosingOtherSettings() {
        for (boolean oldMode:new boolean[]{false,true}) {
            app.getSharedPreferences("transport_settings",0).edit().putBoolean("websocket",oldMode).putLong("ping_seconds",300).commit();
            app.getSharedPreferences("connection_state",0).edit().putLong("interval",10).putString("status","keep").commit();
            Intent old=new Intent().setClassName(app,"com.chezteam.devicelink.CommandPollReceiver");
            PendingIntent alarm=PendingIntent.getBroadcast(app,1034,old,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            app.getSystemService(AlarmManager.class).set(AlarmManager.RTC,System.currentTimeMillis()+60000,alarm);
            TransportSettings.INSTANCE.migrate(app);
            assertFalse(app.getSharedPreferences("transport_settings",0).contains("websocket"));
            assertFalse(app.getSharedPreferences("connection_state",0).contains("interval"));
            assertEquals(300,TransportSettings.INSTANCE.pingSeconds(app));
            assertEquals("keep",ConnectionState.INSTANCE.status(app));
            assertNull(PendingIntent.getBroadcast(app,1034,old,PendingIntent.FLAG_NO_CREATE|PendingIntent.FLAG_IMMUTABLE));
            TransportSettings.INSTANCE.migrate(app);
        }
    }
    @Test public void realSettingsAndPingEstimates() {
        ActivityController<SettingsActivity> c=Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        Spinner ping=c.get().findViewById(R.id.ping_interval);
        assertEquals(5,ping.getCount());
        ping.setSelection(4); ShadowLooper.idleMainLooper();
        assertEquals(600,TransportSettings.INSTANCE.pingSeconds(app));
        for(long seconds:new long[]{30,60,120,300,600})
            assertEquals(16.0*86400/seconds/1000,TransportSettings.INSTANCE.estimatedKb(seconds),0.000001);
        assertEquals("Desconectado",DeviceSocketTransport.INSTANCE.status());
        c.pause().stop().destroy();
    }
    @Test public void pairingRemainsAvailableWithoutHttpMode() {
        ActivityController<SettingsActivity> c=Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        c.get().findViewById(Button.class.cast(c.get().findViewById(R.id.pair)).getId()).performClick();
        Intent launched=shadowOf(c.get()).getNextStartedActivity();
        assertNotNull(launched);
        assertEquals(Intent.ACTION_VIEW,launched.getAction());
        assertEquals("https://devicelink-pair.ezequielpanza.chatgpt.site/pair",launched.getDataString());
        c.pause().stop().destroy();
    }
    @Test public void commandIdsAreClaimedOnce() {
        assertTrue(CommandLedger.INSTANCE.claim(app,"test-command"));
        assertFalse(CommandLedger.INSTANCE.claim(app,"test-command"));
        assertTrue(CommandLedger.INSTANCE.claim(app,"another-command"));
    }
    @Test public void wifiCallbacksRejectUnvalidatedAndRecover() {
        app.getSharedPreferences("network_gate",0).edit().putBoolean("wifi_only",true).commit();
        ConnectivityManager cm=app.getSystemService(ConnectivityManager.class);
        shadowOf(cm).setNetworkCallbacksEnabled(true);
        // Robolectric resets the system service between tests, while Kotlin objects can survive.
        try {
            java.lang.reflect.Field initialized=NetworkGate.class.getDeclaredField("initialized");
            initialized.setAccessible(true); initialized.setBoolean(null,false);
            java.lang.reflect.Field networks=NetworkGate.class.getDeclaredField("wifiNetworks");
            networks.setAccessible(true); ((java.util.Set<?>)networks.get(null)).clear();
        } catch (ReflectiveOperationException e) { throw new AssertionError(e); }
        NetworkGate.INSTANCE.init(app);
        java.util.List<ConnectivityManager.NetworkCallback> callbacks=new java.util.ArrayList<>(shadowOf(cm).getNetworkCallbacks());
        Network wifi=ShadowNetwork.newInstance(88);
        NetworkCapabilities valid=ShadowNetworkCapabilities.newInstance();
        ShadowNetworkCapabilities vc=Shadow.extract(valid);
        vc.addTransportType(NetworkCapabilities.TRANSPORT_WIFI);
        vc.addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        vc.addCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        for (ConnectivityManager.NetworkCallback callback:callbacks) callback.onCapabilitiesChanged(wifi,valid);
        assertEquals(wifi,NetworkGate.INSTANCE.wifiSocketNetwork(app));
        NetworkCapabilities captive=ShadowNetworkCapabilities.newInstance();
        ShadowNetworkCapabilities cc=Shadow.extract(captive);
        cc.addTransportType(NetworkCapabilities.TRANSPORT_WIFI);
        cc.addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        cc.removeCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        for (ConnectivityManager.NetworkCallback callback:callbacks) callback.onCapabilitiesChanged(wifi,captive);
        assertNull(NetworkGate.INSTANCE.wifiSocketNetwork(app));
        for (ConnectivityManager.NetworkCallback callback:callbacks) callback.onLost(wifi);
        assertNull(NetworkGate.INSTANCE.wifiSocketNetwork(app));
        for (ConnectivityManager.NetworkCallback callback:callbacks) callback.onCapabilitiesChanged(wifi,valid);
        assertEquals(wifi,NetworkGate.INSTANCE.wifiSocketNetwork(app));
        for (ConnectivityManager.NetworkCallback callback:callbacks) callback.onLost(wifi);
        for (ConnectivityManager.NetworkCallback callback:callbacks) cm.unregisterNetworkCallback(callback);
        app.getSharedPreferences("network_gate",0).edit().putBoolean("wifi_only",false).commit();
    }
    @Test public void noSocketMeansNoResultTransport() {
        try {
            DeviceSocketTransport.INSTANCE.request("result",new JSONObject());
            fail("Disconnected socket must reject requests");
        } catch (Exception expected) { assertNotNull(expected); }
    }
    @Test public void networkPolicyFailsClosedAndCloudPauseBlocksService() {
        assertTrue(NetworkPolicy.validWifi(true,false,true,true));
        assertFalse(NetworkPolicy.validWifi(false,false,true,true));
        assertFalse(NetworkPolicy.validWifi(true,true,true,true));
        assertFalse(NetworkPolicy.validWifi(true,false,true,false));
        app.getSharedPreferences("network_gate",0).edit().putBoolean("wifi_only",true).commit();
        assertTrue(NetworkGate.INSTANCE.wifiOnly(app));
        DeviceLinkService.Companion.start(app);
        assertNull(shadowOf(app).getNextStartedService());
        app.getSharedPreferences("network_gate",0).edit().putBoolean("wifi_only",false).commit();
    }
}
