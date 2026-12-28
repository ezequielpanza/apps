package com.chezteam.devicelink;

import android.app.Application;
import android.os.Bundle;
import android.view.View;
import android.widget.Spinner;
import androidx.appcompat.widget.SwitchCompat;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.android.controller.ActivityController;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 32)
public class SettingsNavigationTest {
    private Application app;
    @Before public void setup() {
        app = RuntimeEnvironment.getApplication();
        ConnectionState.INSTANCE.setEnabled(app, false);
    }
    @After public void cleanup() { DeviceSocketTransport.INSTANCE.stop(null); }

    @Test public void allCategoriesNavigateBackAndPreserveSelections() {
        ActivityController<SettingsActivity> c = Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        SettingsActivity a = c.get();
        int[] nav = {R.id.nav_connection,R.id.nav_sensors,R.id.nav_voice,R.id.nav_control,R.id.nav_rules,R.id.nav_diagnostics,R.id.nav_about};
        int[] groups = {R.id.group_connection,R.id.group_sensors,R.id.group_voice,R.id.group_control,R.id.group_rules,R.id.group_diagnostics,R.id.group_about};
        for (int i=0;i<nav.length;i++) {
            assertEquals(View.VISIBLE,a.findViewById(R.id.category_menu).getVisibility());
            a.findViewById(nav[i]).performClick();
            assertEquals(View.VISIBLE,a.findViewById(groups[i]).getVisibility());
            assertEquals(View.GONE,a.findViewById(R.id.category_menu).getVisibility());
            if (nav[i] == R.id.nav_sensors) {
                Spinner timeout = a.findViewById(R.id.gps_disconnect_timeout);
                timeout.setSelection(3);
                org.robolectric.shadows.ShadowLooper.idleMainLooper();
            }
            a.onBackPressed();
        }
        a.findViewById(R.id.nav_sensors).performClick();
        assertEquals(60,LocationFeatures.INSTANCE.gpsDisconnectTimeout(app));
        Bundle state = new Bundle();
        c.pause().saveInstanceState(state).stop().destroy();
        ActivityController<SettingsActivity> restored = Robolectric.buildActivity(SettingsActivity.class).create(state).start().resume().visible();
        assertEquals(View.VISIBLE,restored.get().findViewById(R.id.group_sensors).getVisibility());
        assertEquals(3,((Spinner)restored.get().findViewById(R.id.gps_disconnect_timeout)).getSelectedItemPosition());
        restored.pause().stop().destroy();
    }

    @Test public void connectionSwitchesRemainBoundToExistingPreferences() {
        ActivityController<SettingsActivity> c = Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        c.get().findViewById(R.id.nav_connection).performClick();
        SwitchCompat wifi = c.get().findViewById(R.id.wifi_only);
        assertEquals(NetworkGate.INSTANCE.wifiOnly(app),wifi.isChecked());
        assertFalse(((SwitchCompat)c.get().findViewById(R.id.connection_enabled)).isChecked());
        c.get().findViewById(R.id.settings_back).performClick();
        assertEquals(View.VISIBLE,c.get().findViewById(R.id.category_menu).getVisibility());
        c.pause().stop().destroy();
    }
}
