package com.chezteam.devicelink;

import android.content.pm.PackageInfo;
import android.hardware.*;
import android.location.Location;
import android.os.SystemClock;
import android.view.View;
import android.widget.TextView;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.shadows.ShadowSensor;
import org.robolectric.shadows.ShadowSensorManager;
import org.robolectric.util.ReflectionHelpers;
import org.json.JSONObject;
import java.util.concurrent.atomic.AtomicInteger;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=32)
public class VersionSensorsTest {
    @Test public void packageVersionIsReadFromPackageManager() throws Exception {
        android.app.Application app=RuntimeEnvironment.getApplication();
        PackageInfo p=app.getPackageManager().getPackageInfo(app.getPackageName(),0);
        JSONObject v=AppVersion.INSTANCE.read(app);
        Assert.assertTrue(v.getBoolean("known"));
        Assert.assertEquals(p.versionName,v.getString("versionName"));
        Assert.assertEquals(p.getLongVersionCode(),v.getLong("versionCode"));
        Assert.assertEquals("android_package_manager",v.getString("source"));
        Assert.assertEquals(java.time.Instant.ofEpochMilli(p.lastUpdateTime).toString(),v.getString("lastUpdatedAt"));
        Assert.assertTrue(v.has("readAt"));
    }
    private Sensor add(SensorManager m,int type) {
        Sensor s=ShadowSensor.newInstance(type);
        Shadows.shadowOf(m).addSensor(s);return s;
    }
    private void emit(SensorManager m,Sensor s,float... values) {
        SensorEvent e=ShadowSensorManager.createSensorEvent(values.length,s.getType());
        ReflectionHelpers.setField(e,"sensor",s);
        e.timestamp=SystemClock.elapsedRealtimeNanos();
        e.accuracy=SensorManager.SENSOR_STATUS_ACCURACY_HIGH;
        System.arraycopy(values,0,e.values,0,values.length);
        Shadows.shadowOf(m).sendSensorEventToListeners(e,s);
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
    }
    @Test public void dashboardSharesSensorsAndStopsWithoutSending() throws Exception {
        android.app.Application app=RuntimeEnvironment.getApplication();
        ConnectionState.INSTANCE.setEnabled(app,false);
        SensorManager m=app.getSystemService(SensorManager.class);
        Sensor pressure=add(m,Sensor.TYPE_PRESSURE);
        Sensor gyro=add(m,Sensor.TYPE_GYROSCOPE);
        Sensor temp=add(m,Sensor.TYPE_AMBIENT_TEMPERATURE);
        Sensor rotation=add(m,Sensor.TYPE_ROTATION_VECTOR);
        ActivityController<MainActivity> ctl=Robolectric.buildActivity(MainActivity.class).create().start().resume().visible();
        MainActivity a=ctl.get();
        AtomicInteger count=new AtomicInteger();
        SensorEventListener extra=new SensorEventListener() {
            public void onSensorChanged(SensorEvent e){count.incrementAndGet();}
            public void onAccuracyChanged(Sensor s,int v){}
        };
        SensorHub.INSTANCE.update(a,extra,java.util.Collections.singleton(Sensor.TYPE_PRESSURE),SensorManager.SENSOR_DELAY_NORMAL);
        Assert.assertEquals(1,Shadows.shadowOf(m).getListeners().size());
        emit(m,pressure,1012.5f);emit(m,gyro,1f,2f,3f);emit(m,temp,18f);emit(m,rotation,0f,0f,0f,1f);
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(2));
        Assert.assertEquals(1,count.get());
        Assert.assertTrue(((TextView)a.findViewById(R.id.pressure_data)).getText().toString().contains("hPa"));
        Assert.assertTrue(((TextView)a.findViewById(R.id.gyro_data)).getText().toString().contains("rad/s"));
        Assert.assertTrue(((TextView)a.findViewById(R.id.temperature_data)).getText().toString().contains("°C"));
        Assert.assertTrue(((TextView)a.findViewById(R.id.orientation_data)).getText().toString().contains("Orientación del dispositivo"));
        SensorDashboard dashboard=ReflectionHelpers.getField(a,"dashboard");
        app.getSharedPreferences(EventSender.PREFS,0).edit().putBoolean("feature_gps",true).commit();
        Location fix=new Location("gps");fix.setAltitude(1234);fix.setVerticalAccuracyMeters(3);
        fix.setBearing(42);fix.setSpeed(5);fix.setElapsedRealtimeNanos(SystemClock.elapsedRealtimeNanos());
        ReflectionHelpers.callInstanceMethod(dashboard,"renderExtra",
            ReflectionHelpers.ClassParameter.from(Location.class,fix),ReflectionHelpers.ClassParameter.from(boolean.class,true));
        Assert.assertTrue(((TextView)a.findViewById(R.id.altitude_data)).getText().toString().contains("1234"));
        Assert.assertTrue(((TextView)a.findViewById(R.id.bearing_data)).getText().toString().contains("42"));
        ReflectionHelpers.callInstanceMethod(dashboard,"renderExtra",
            ReflectionHelpers.ClassParameter.from(Location.class,fix),ReflectionHelpers.ClassParameter.from(boolean.class,false));
        Assert.assertTrue(((TextView)a.findViewById(R.id.altitude_data)).getText().toString().contains("Sin lectura reciente"));
        a.findViewById(R.id.sensor_inventory_toggle).performClick();
        Assert.assertEquals(View.VISIBLE,a.findViewById(R.id.sensor_inventory).getVisibility());
        ctl.pause().stop().destroy();
        SensorHub.INSTANCE.update(app,extra,java.util.Collections.emptySet(),SensorManager.SENSOR_DELAY_NORMAL);
        Assert.assertTrue(Shadows.shadowOf(m).getListeners().isEmpty());
        DeviceSocketTransport.INSTANCE.stop(null);
    }
}
