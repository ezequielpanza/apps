package com.boatstation.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

@RunWith(AndroidJUnit4.class)
public final class BoatStationStartupTest {

    @Test public void batteryModuleAssetIsPlainJavaScript() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        try(InputStream input=context.getAssets().open("modules/batteries-clean.js")) {
            byte[] prefix=new byte[7];
            int count=input.read(prefix);
            assertTrue("Battery module asset is missing",count>0);
            String start=new String(prefix,0,count,StandardCharsets.UTF_8);
            assertTrue("Battery module asset is compressed or corrupted: "+start,start.startsWith("import "));
        }
    }

    @Test public void seedUpgradeFixture() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        BatteryChartHistoryStore store=new BatteryChartHistoryStore(context,"boat_station_battery_chart_history.db");
        JSONObject row=new JSONObject().put("time",1_796_875_200_000L).put("voltage",13.37)
                .put("origin","estimated").put("testMarker","upgrade-fixture");
        assertTrue(store.appendObserved(row.toString()));
        assertTrue("Fixture must be waiting in the persistent FIFO queue",
                store.queueStatus().optInt("pending", 0) == 1);
        assertTrue(new java.io.File(context.getDatabasePath("boat_station_battery_chart_history.db").getPath()).exists());
        store.close();
    }

    @Test public void verifyUpgradeFixtureSurvivesUpdate() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertTrue("SQLite history database disappeared during package update",context.getDatabasePath("boat_station_battery_chart_history.db").exists());
        BatteryChartHistoryStore store=new BatteryChartHistoryStore(context,"boat_station_battery_chart_history.db");
        JSONObject restored=store.rows(1_796_875_200_000L,1_796_875_200_000L,5).getJSONObject(0);
        assertTrue(restored.getLong("time")==1_796_875_200_000L);
        assertTrue("Row fields changed during update", "upgrade-fixture".equals(restored.getString("testMarker")));
        assertTrue("Pending FIFO row was lost or marked confirmed during update",
                store.queueStatus().optInt("pending", 0) == 1);
        assertTrue("Pending queue no longer contains the fixture",
                store.pendingRows(5).getJSONObject(0).optString("testMarker").equals("upgrade-fixture"));
        store.close();
    }

    @Test public void startupShowsServerModules() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Context context=instrumentation.getTargetContext();
        Intent intent=new Intent(context,BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity activity=instrumentation.startActivitySync(intent);
        assertNotNull(activity);
        WebView webView=findWebView(activity.getWindow().getDecorView());
        assertNotNull("Boat Station WebView was not created",webView);
        AtomicReference<String> result=new AtomicReference<>("0");
        AtomicReference<String> pageState=new AtomicReference<>("unavailable");
        int cardCount=0;
        long deadline=System.currentTimeMillis()+60_000;
        while(System.currentTimeMillis()<deadline&&cardCount<5) {
            CountDownLatch latch=new CountDownLatch(1);
            instrumentation.runOnMainSync(()->webView.evaluateJavascript(
                    "document.querySelectorAll('#cards > .card').length.toString()",
                    value->{result.set(value==null?"0":value.replaceAll("[^0-9]",""));latch.countDown();}));
            latch.await(1,TimeUnit.SECONDS);
            try { cardCount=Integer.parseInt(result.get()); } catch(Exception ignored) { cardCount=0; }
            if(cardCount<5)Thread.sleep(250);
        }
        if(cardCount<5) {
            CountDownLatch latch=new CountDownLatch(1);
            instrumentation.runOnMainSync(()->webView.evaluateJavascript(
                    "JSON.stringify({url:location.href,readyState:document.readyState,title:document.title,body:document.body?.innerText?.slice(0,500),hasCards:!!document.getElementById('cards'),boatStation:typeof window.BoatStation,scriptCount:document.scripts.length})",
                    value->{pageState.set(value==null?"null":value);latch.countDown();}));
            latch.await(2,TimeUnit.SECONDS);
        }
        activity.finish();
        assertTrue("Server page opened without rendering its modules (cards="+cardCount+", page="+pageState.get()+")",cardCount>=5);
    }

    private static WebView findWebView(View view) {
        if(view instanceof WebView)return (WebView)view;
        if(view instanceof ViewGroup)for(int i=0;i<((ViewGroup)view).getChildCount();i++) {
            WebView found=findWebView(((ViewGroup)view).getChildAt(i));
            if(found!=null)return found;
        }
        return null;
    }
}
