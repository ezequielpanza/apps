package com.chezteam.devicelink;
import android.app.Application;
import android.widget.Spinner;
import java.io.IOException;
import java.net.URL;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.shadows.ShadowLooper;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=32)
public class TransportSettingsTest {
    private Application app;
    @Before public void setup() { app=RuntimeEnvironment.getApplication(); TransportSettings.INSTANCE.setWebsocket(app,false); }
    @After public void cleanup() { TransportSettings.INSTANCE.setWebsocket(app,false); DeviceSocketTransport.INSTANCE.stop(null); }
    @Test public void realSettingsAndEstimates() {
        ActivityController<SettingsActivity> c=Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        Spinner mode=c.get().findViewById(R.id.transport_mode), ping=c.get().findViewById(R.id.ping_interval);
        assertEquals(2,mode.getCount()); assertEquals(0,mode.getSelectedItemPosition());
        assertEquals(5,ping.getCount()); ping.setSelection(4); ShadowLooper.idleMainLooper();
        assertEquals(600,TransportSettings.INSTANCE.pingSeconds(app));
        for(long seconds:new long[]{30,60,120,300,600})
            assertEquals(16.0*86400/seconds/1000,TransportSettings.INSTANCE.estimatedKb(seconds),0.000001);
        c.pause().stop().destroy();
    }
    @Test public void commandIdsAreClaimedOnce() {
        assertTrue(CommandLedger.INSTANCE.claim(app,"test-command"));
        assertFalse(CommandLedger.INSTANCE.claim(app,"test-command"));
        assertTrue(CommandLedger.INSTANCE.claim(app,"another-command"));
    }
    @Test public void exclusiveModeRejectsHttpBeforeOpeningConnection() throws Exception {
        TransportSettings.INSTANCE.setWebsocket(app,true);
        try {
            NetworkGate.INSTANCE.withConnection(app,new URL("https://example.invalid"), c -> {throw new AssertionError("HTTP admitted");});
            fail("Expected blocked HTTP");
        } catch (Throwable e) {
            assertTrue(e instanceof IOException);
        }
        final String[] result={null};
        EventSender.INSTANCE.checkCommands(app, s -> {result[0]=s;return kotlin.Unit.INSTANCE;});
        assertEquals("Transporte WebSocket activo",result[0]);
    }
}
