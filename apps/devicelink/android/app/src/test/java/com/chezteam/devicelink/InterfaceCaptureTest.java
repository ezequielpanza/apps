package com.chezteam.devicelink;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import java.io.File;
import java.io.FileOutputStream;
import org.junit.*;
import org.junit.runner.RunWith;
import org.robolectric.*;
import org.robolectric.annotation.*;
import org.robolectric.android.controller.ActivityController;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=32, qualifiers="w393dp-h873dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class InterfaceCaptureTest {
    private void capture(Activity activity, String name) throws Exception {
        String dir = System.getenv("DEVICE_LINK_CAPTURE_DIR");
        File folder = new File(dir); folder.mkdirs();
        View root = activity.findViewById(android.R.id.content);
        root.dispatchApplyWindowInsets(new android.view.WindowInsets.Builder()
            .setInsets(android.view.WindowInsets.Type.systemBars(), android.graphics.Insets.of(0,72,0,72)).build());
        int width=1179, height=2490;
        root.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),
                     View.MeasureSpec.makeMeasureSpec(height,View.MeasureSpec.EXACTLY));
        root.layout(0,0,width,height);
        Bitmap bitmap = Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
        root.draw(new Canvas(bitmap));
        try (FileOutputStream stream = new FileOutputStream(new File(folder,name+".png"))) {
            bitmap.compress(Bitmap.CompressFormat.PNG,100,stream);
        }
        bitmap.recycle();
    }
    @Test public void captureRealActivities() throws Exception {
        Assume.assumeNotNull(System.getenv("DEVICE_LINK_CAPTURE_DIR"));
        ConnectionState.INSTANCE.setEnabled(RuntimeEnvironment.getApplication(),false);
        ActivityController<MainActivity> main=Robolectric.buildActivity(MainActivity.class).create().start().resume().visible();
        capture(main.get(),"dashboard");
        org.robolectric.Shadows.shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(
            android.Manifest.permission.ACCESS_FINE_LOCATION,android.Manifest.permission.ACCESS_COARSE_LOCATION);
        String route=RouteTracker.INSTANCE.start(main.get(),new RouteTracker.Options("time",300,500.0,"local",false),
            Long.MAX_VALUE,null,"stop",false);
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        main.get().findViewById(com.chezteam.devicelink.R.id.current_trip_card).performClick();
        main.pause().stop().restart().start().resume().visible();
        capture(main.get(),"dashboard-active");
        RouteTracker.INSTANCE.change(main.get(),route,"ended",false);
        main.pause().stop().destroy();
        ActivityController<SettingsActivity> settings=Robolectric.buildActivity(SettingsActivity.class).create().start().resume().visible();
        capture(settings.get(),"settings");
        for (String category:new String[]{"connection","sensors","voice","routes","diagnostics"}) {
            int id=settings.get().getResources().getIdentifier("nav_"+category,"id",settings.get().getPackageName());
            if (id != 0) {
                settings.get().findViewById(id).performClick();
                capture(settings.get(),category);
                settings.get().onBackPressed();
            }
        }
        settings.pause().stop().destroy();
        DeviceSocketTransport.INSTANCE.stop(null);
    }
}
