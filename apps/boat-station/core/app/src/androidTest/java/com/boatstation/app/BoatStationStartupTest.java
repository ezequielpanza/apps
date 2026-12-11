package com.boatstation.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.view.ViewGroup;
import android.view.MotionEvent;
import android.os.SystemClock;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.ValueCallback;
import android.database.sqlite.SQLiteDatabase;
import android.content.ContentValues;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.json.JSONArray;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.CopyOnWriteArrayList;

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

    @Test public void startupWithEmptyHistoryRendersModules() throws Exception {
        android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        BatteryDiagnosticsStore diagnostics = BatteryDiagnosticsStore.get(context);
        try {
            assertTrue("Expected an empty diagnostics database",
                    diagnostics.countSamples(Long.MIN_VALUE, Long.MAX_VALUE) == 0L);
        } finally {
            diagnostics.close();
        }

        Activity activity = instrumentation.startActivitySync(
                new Intent(context, BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            WebView webView = findWebView(activity.getWindow().getDecorView());
            assertNotNull("Boat Station WebView was not created", webView);
            CopyOnWriteArrayList<String> console = new CopyOnWriteArrayList<>();
            instrumentation.runOnMainSync(() -> webView.setWebChromeClient(new WebChromeClient() {
                @Override public boolean onConsoleMessage(ConsoleMessage message) {
                    console.add(message.messageLevel() + ": " + message.message());
                    return true;
                }
            }));

            long deadline = System.currentTimeMillis() + 60_000;
            String state = "no JavaScript response";
            String menu = "menu not opened";
            while (System.currentTimeMillis() < deadline) {
                try {
                    state = evaluate(instrumentation, webView,
                            "JSON.stringify({ready:document.readyState,menuButton:!!document.querySelector('#menuBtn'),sheet:!!document.querySelector('#menuSheet'),cards:document.querySelectorAll('#cards > .card').length})",
                            1_000);
                    boolean opened = evaluate(instrumentation, webView,
                            "(function(){var b=document.querySelector('#menuBtn'),s=document.querySelector('#menuSheet');if(!b||!s)return false;b.click();return s.classList.contains('open')})()",
                            1_000).contains("true");
                    menu = opened ? "menuSheet opened after menuBtn click" : "menuSheet did not open after menuBtn click";
                    if (opened) return;
                } catch (AssertionError timeout) {
                    state = "JavaScript evaluation timed out: " + timeout.getMessage();
                } catch (Exception error) {
                    state = "JavaScript evaluation error: " + error;
                }
                Thread.sleep(500);
            }
            throw new AssertionError("Fresh startup menu check failed within 60s. state=" + state
                    + ", menu=" + menu + ", console=" + console);
        } finally {
            instrumentation.runOnMainSync(activity::finish);
        }
    }

    @Test public void mountedModuleCollapsesAndFreshSampleReplacesCachedReading() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Activity activity=instrumentation.startActivitySync(new Intent(instrumentation.getTargetContext(),BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            WebView webView=findWebView(activity.getWindow().getDecorView());
            assertNotNull("Boat Station WebView was not created",webView);
            CopyOnWriteArrayList<String> console=new CopyOnWriteArrayList<>();
            instrumentation.runOnMainSync(()->webView.setWebChromeClient(new WebChromeClient(){
                @Override public boolean onConsoleMessage(ConsoleMessage message){console.add(message.messageLevel()+": "+message.message());return true;}
            }));
            long deadline=System.currentTimeMillis()+30_000; String state="not ready";
            while(System.currentTimeMillis()<deadline){
                try {state=evaluate(instrumentation,webView,"JSON.stringify({ready:document.readyState,card:!!document.querySelector('#cards .card[data-id=batteries]'),toggle:!!document.querySelector('#cards .card[data-id=batteries] .collapse-toggle'),overview:!!document.querySelector('.battery-overview'),gpsFresh:!!document.querySelector('#cards .card[data-id=gps] [data-gps-freshness]')})",1_500);
                    JSONObject ready=new JSONObject(String.valueOf(new JSONTokener(state).nextValue()));
                    if(ready.optBoolean("card")&&ready.optBoolean("toggle")&&ready.optBoolean("overview")&&ready.optBoolean("gpsFresh"))break;
                } catch(Exception ignored) {} Thread.sleep(250);
            }
            if ("not ready".equals(state)) throw new AssertionError("WebView JavaScript/DOM did not respond within 30s; console="+console);
            JSONObject ready=new JSONObject(String.valueOf(new JSONTokener(state).nextValue()));
            assertTrue("Mounted battery module/collapse control did not appear: "+state+" console="+console,ready.optBoolean("toggle"));
            long oldTime=System.currentTimeMillis()-10*60_000L;
            evaluate(instrumentation,webView,"window.BoatStation.updateGPS({lat:18.0,lon:-66.0,time:"+oldTime+"});'sent'",2_000);
            String oldGps=evaluate(instrumentation,webView,"JSON.stringify({state:document.querySelector('#cards .card[data-id=gps] [data-gps-freshness]')?.dataset.gpsFreshness||'',lat:document.querySelector('#cards .card[data-id=gps] [data-gps-lat]')?.textContent||''})",2_000);
            JSONObject oldGpsState=new JSONObject(String.valueOf(new JSONTokener(oldGps).nextValue()));
            assertTrue("Cached GPS position was not marked stale: "+oldGps,oldGpsState.optString("state").equals("stale"));
            evaluate(instrumentation,webView,"window.BoatStation.updateBattery({id:'sample-fixture',name:'Muestra prueba',capacityAh:100,soc:68,remainingAh:68,voltage:13.11,current:0,time:"+oldTime+",connected:true});'sent'",2_000);
            String cached=evaluate(instrumentation,webView,"JSON.stringify({fresh:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.querySelector('.battery-mini-freshness')?.dataset.freshness||'',at:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.querySelector('.battery-mini-freshness')?.dataset.sampleAt||'',text:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.innerText||''})",2_000);
            JSONObject cachedState=new JSONObject(String.valueOf(new JSONTokener(cached).nextValue()));
            assertTrue("Cached measurement was not distinguished from a recent sample: "+cached,cachedState.optString("fresh").equals("stale")&&cachedState.optString("text").contains("13.11 V"));
            tapWebElement(instrumentation,webView,"#cards .card[data-id=batteries] .collapse-toggle");
            String collapsed=evaluate(instrumentation,webView,"JSON.stringify({collapsed:document.querySelector('#cards .card[data-id=batteries]')?.classList.contains('collapsed'),expanded:document.querySelector('#cards .card[data-id=batteries] .collapse-toggle')?.getAttribute('aria-expanded')})",2_000);
            JSONObject collapsedState=new JSONObject(String.valueOf(new JSONTokener(collapsed).nextValue()));
            assertTrue("Tap did not collapse mounted module: "+collapsed,collapsedState.optBoolean("collapsed")&&"false".equals(collapsedState.optString("expanded")));
            long freshTime=System.currentTimeMillis();
            evaluate(instrumentation,webView,"window.BoatStation.updateGPS({lat:18.01,lon:-66.01,time:"+freshTime+"});'sent'",2_000);
            String freshGps=evaluate(instrumentation,webView,"JSON.stringify({state:document.querySelector('#cards .card[data-id=gps] [data-gps-freshness]')?.dataset.gpsFreshness||'',lat:document.querySelector('#cards .card[data-id=gps] [data-gps-lat]')?.textContent||''})",2_000);
            JSONObject freshGpsState=new JSONObject(String.valueOf(new JSONTokener(freshGps).nextValue()));
            assertTrue("Fresh GPS fix did not update the visible position: "+freshGps,freshGpsState.optString("state").equals("fresh")&&!freshGpsState.optString("lat").isEmpty());
            evaluate(instrumentation,webView,"window.BoatStation.updateBattery({id:'sample-fixture',name:'Muestra prueba',capacityAh:100,soc:73,remainingAh:73,voltage:13.24,current:0,time:"+freshTime+",connected:true});'sent'",2_000);
            String fresh=evaluate(instrumentation,webView,"JSON.stringify({fresh:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.querySelector('.battery-mini-freshness')?.dataset.freshness||'',at:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.querySelector('.battery-mini-freshness')?.dataset.sampleAt||'',text:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.innerText||'',value:window.BoatStationBatteryState.exportRemoteState().batteries.find(x=>x.id==='sample-fixture')?.voltage})",2_000);
            JSONObject freshState=new JSONObject(String.valueOf(new JSONTokener(fresh).nextValue()));
            assertTrue("Second BMS sample did not replace cached reading: "+fresh,freshState.optString("fresh").equals("fresh")&&freshState.optDouble("value",0)==13.24&&freshState.optString("text").contains("13.24 V")&&freshState.optLong("at",0L)>cachedState.optLong("at",0L));
            tapWebElement(instrumentation,webView,"#cards .card[data-id=batteries] .collapse-toggle");
            String expanded=evaluate(instrumentation,webView,"JSON.stringify({collapsed:document.querySelector('#cards .card[data-id=batteries]')?.classList.contains('collapsed'),height:document.querySelector('#cards .card[data-id=batteries] .card-body')?.getBoundingClientRect().height||0,text:(()=>{const m=[...document.querySelectorAll('.battery-mini')].find(x=>x.querySelector('.battery-mini-head strong')?.textContent==='Muestra prueba');return m})()?.innerText||''})",2_000);
            JSONObject expandedState=new JSONObject(String.valueOf(new JSONTokener(expanded).nextValue()));
            assertTrue("Expanded battery card did not reveal updated reading: "+expanded, !expandedState.optBoolean("collapsed")&&expandedState.optDouble("height",0)>0&&expandedState.optString("text").contains("13.24 V"));
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }
    @Test public void seedUpgradeFixture() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        seedLegacyBatteryConfiguration(context);
        BatteryChartHistoryStore store=new BatteryChartHistoryStore(context,"boat_station_battery_chart_history.db");
        SQLiteDatabase db=store.getWritableDatabase();
        db.beginTransaction();
        try {
            long first=1_796_875_200_000L;
            ContentValues value=new ContentValues();
            for(int i=0;i<2_880;i++){
                long time=first+i*5_000L;
                JSONObject row=new JSONObject().put("time",time).put("soc",50).put("current",1.0)
                        .put("voltage",13.1).put("currentLast",1.0).put("origin","bms");
                value.clear();value.put("time_ms",time);value.put("row_json",row.toString());
                value.put("confirmed",i<2_800?1:0);value.put("origin","bms");
                db.insertOrThrow("chart_rows",null,value);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        JSONObject row=new JSONObject().put("time",1_796_875_200_000L-5_000L).put("voltage",13.37)
                .put("origin","estimated").put("testMarker","upgrade-fixture");
        assertTrue(store.appendObserved(row.toString()));
        assertTrue("Fixture must be waiting in the persistent FIFO queue",
                store.queueStatus().optInt("pending", 0) == 81);
        assertTrue(new java.io.File(context.getDatabasePath("boat_station_battery_chart_history.db").getPath()).exists());
        seedDiagnosticsDatabase(context);
        seedPreviousWebConfiguration(context);
        store.close();
    }

    @Test public void updatedAppMenuAndModulesAreReady() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Activity activity=instrumentation.startActivitySync(new Intent(
                instrumentation.getTargetContext(),BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            WebView webView=findWebView(activity.getWindow().getDecorView());
            assertNotNull("Boat Station WebView was not created after update",webView);
            CopyOnWriteArrayList<String> console=new CopyOnWriteArrayList<>();
            instrumentation.runOnMainSync(()->webView.setWebChromeClient(new WebChromeClient(){
                @Override public boolean onConsoleMessage(ConsoleMessage message){
                    console.add(message.messageLevel()+": "+message.message());return true;
                }
            }));

            long deadline=System.currentTimeMillis()+60_000;
            String observed="no JavaScript callback";
            JSONObject state=null;
            while(System.currentTimeMillis()<deadline){
                try {
                    String raw=evaluate(instrumentation,webView,
                            "JSON.stringify({url:location.href,title:document.title,readyState:document.readyState,menuButton:!!document.querySelector('#menuBtn'),menuSheet:!!document.querySelector('#menuSheet'),status:document.getElementById('startupStatus')?.textContent||'',modules:typeof window.BoatStation})",
                            1_000);
                    state=new JSONObject(String.valueOf(new JSONTokener(raw).nextValue()));
                    observed=state.toString();
                    if(state.optBoolean("menuButton")&&state.optBoolean("menuSheet")){
                        String clicked=evaluate(instrumentation,webView,
                                "(function(){var b=document.querySelector('#menuBtn'),s=document.querySelector('#menuSheet');b.click();return JSON.stringify({opened:s.classList.contains('open'),ready:(document.getElementById('startupStatus')?.textContent||'').includes('lista')})})()",
                                5_000);
                        state=new JSONObject(String.valueOf(new JSONTokener(clicked).nextValue()));
                        assertTrue("Updated menu did not open: "+state,state.optBoolean("opened"));
                        assertTrue("Updated modules did not reach ready state: "+state,state.optBoolean("ready"));
                        return;
                    }
                } catch(AssertionError timeout) {
                    observed="JavaScript callback timeout: "+timeout.getMessage();
                } catch(Exception error) {
                    observed="JavaScript inspection error: "+error;
                }
                Thread.sleep(500);
            }
            throw new AssertionError("Updated page did not expose menu within 60s. lastState="+observed+", console="+console);
        } finally {
            instrumentation.runOnMainSync(activity::finish);
        }
    }

    @Test public void verifyUpgradeFixtureSurvivesUpdate() throws Exception {
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertTrue("SQLite history database disappeared during package update",context.getDatabasePath("boat_station_battery_chart_history.db").exists());
        BatteryChartHistoryStore store=new BatteryChartHistoryStore(context,"boat_station_battery_chart_history.db");
        JSONObject restored=store.rows(1_796_875_195_000L,1_796_875_195_000L,5).getJSONObject(0);
        assertTrue(restored.getLong("time")==1_796_875_195_000L);
        assertTrue("Row fields changed during update", "upgrade-fixture".equals(restored.getString("testMarker")));
        assertTrue("Chart history changed during update",store.queueStatus().optInt("total",0)==2_881);
        assertTrue("Pending FIFO rows were lost or confirmed during update",
                store.queueStatus().optInt("pending", 0) == 81);
        assertTrue("Pending queue no longer contains the fixture",
                store.pendingRows(5).getJSONObject(0).optString("testMarker").equals("upgrade-fixture"));
        store.close();
        BatteryDiagnosticsStore diagnostics=BatteryDiagnosticsStore.get(context);
        assertTrue("Synthetic native BMS records changed during update",
                diagnostics.countSamples(Long.MIN_VALUE,Long.MAX_VALUE)==2_000L);
        diagnostics.close();
    }

    @Test public void startupWithA50SizedStateRendersModulesAndUpdatesBothBatteries() throws Exception {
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
        assertTrue("Old battery configuration was not restored",evaluate(instrumentation,webView,
                "window.BoatStationBatteryState.exportRemoteState().batteries.length.toString()",5_000).replace("\"","").equals("2"));
        evaluate(instrumentation,webView,"window.BoatStation.updateBattery({id:'1',name:'HSF5D0',capacityAh:296,soc:61,remainingAh:180.56,voltage:14.01,current:7,time:1796875201000,connected:true})",5_000);
        evaluate(instrumentation,webView,"window.BoatStation.updateBattery({id:'2',name:'HSFB46',capacityAh:296,soc:62,remainingAh:183.52,voltage:14.02,current:8,time:1796875202000,connected:true})",5_000);
        String updated="";long updateDeadline=System.currentTimeMillis()+10_000;
        do {updated=evaluate(instrumentation,webView,"JSON.stringify({b:window.BoatStationBatteryState.exportRemoteState().batteries.map(x=>({id:x.id,soc:x.soc,voltage:x.voltage,current:x.current,time:x.time})),text:document.querySelector('.battery-overview')?.textContent||''})",5_000);if(updated.contains("14.01 V")&&updated.contains("14.02 V"))break;Thread.sleep(250);} while(System.currentTimeMillis()<updateDeadline);
        assertTrue("HSF5D0 sample did not reach the live battery view: "+updated,updated.contains("14.01 V")&&updated.contains("+7 A"));
        assertTrue("HSFB46 sample did not reach the live battery view: "+updated,updated.contains("14.02 V")&&updated.contains("+8 A"));
        assertTrue("The live view did not update both BMS states: "+updated,updated.contains("61")&&updated.contains("62"));
        activity.finish();
        assertTrue("Server page opened without rendering its modules (cards="+cardCount+", page="+pageState.get()+")",cardCount>=5);
    }

    private static void seedLegacyBatteryConfiguration(Context context) throws Exception {
        JSONObject charge=new JSONObject().put("mode","lifepo4").put("cells",4).put("veFactor",0.0006);
        JSONObject a=new JSONObject().put("id",1).put("name","HSF5D0").put("address","00:11:22:33:44:51").put("capacityAh",296).put("bmsType","Humsienk").put("chargeCalculation",charge);
        JSONObject b=new JSONObject().put("id",2).put("name","HSFB46").put("address","00:11:22:33:44:52").put("capacityAh",296).put("bmsType","Humsienk").put("chargeCalculation",charge);
        JSONArray batteries=new JSONArray().put(a).put(b);
        JSONObject snapshot=new JSONObject().put("version",1).put("revision",7).put("bankName","Banco Chez").put("batteries",batteries);
        context.getSharedPreferences("boat_station",Context.MODE_PRIVATE).edit()
                .putString("battery_configs_v2",batteries.toString())
                .putString("battery_banks_v1",new JSONArray().put(new JSONObject().put("id",1).put("name","Banco Chez")).toString())
                .putString("battery_js_config_snapshot_v1",snapshot.toString()).commit();
    }

    private static void seedDiagnosticsDatabase(Context context) {
        BatteryDiagnosticsStore store=BatteryDiagnosticsStore.get(context);
        SQLiteDatabase db=store.getWritableDatabase();
        db.beginTransaction();
        try {
            ContentValues row=new ContentValues();
            long start=1_796_875_200_000L;
            for(int i=0;i<2_000;i++){
                row.clear();row.put("battery_id",(i&1)==0?"00:11:22:33:44:51":"00:11:22:33:44:52");
                row.put("battery_name",(i&1)==0?"HSF5D0":"HSFB46");row.put("bms_type","Humsienk");
                row.put("time_ms",start+i*10_000L);row.put("elapsed_ms",i*10_000L);row.put("voltage_v",13.2);
                row.put("current_a",(i&1)==0?7.0:8.0);row.put("soc_pct",61.0);row.put("remaining_ah",180.56);
                row.put("capacity_ah",296.0);row.put("connected",1);row.put("raw_frame_hex","A1B2C3D4");
                db.insertOrThrow("samples",null,row);
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction();store.close(); }
    }

    private static void seedPreviousWebConfiguration(Context context) throws Exception {
        androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().runOnMainSync(()->{
            WebView seed=new WebView(context);seed.getSettings().setDomStorageEnabled(true);
            seed.setWebViewClient(new WebViewClient(){@Override public void onPageFinished(WebView view,String url){
                String config="{bankName:'Banco Chez',batteries:[{id:'1',name:'HSF5D0',capacityAh:296,chargeCalculation:{mode:'lifepo4',cells:4,veFactor:0.0006}},{id:'2',name:'HSFB46',capacityAh:296,chargeCalculation:{mode:'lifepo4',cells:4,veFactor:0.0006}}]}";
                view.evaluateJavascript("localStorage.setItem('bs.batteries.current.v1',JSON.stringify("+config+"));localStorage.setItem('bs.ui.order',JSON.stringify(['gps','batteries','solar','batteryHistory','socCalculation','batteryStats','phone','seastate','seastateHistory']));localStorage.setItem('bs.ui.independentModules.v2','1');'ready'",null);
            }});
            seed.loadDataWithBaseURL("https://appassets.androidplatform.net/assets/index.html","<!doctype html><meta charset='utf-8'><body>fixture</body>","text/html","UTF-8",null);
        });
        Thread.sleep(1_500);
    }

    private static void tapWebElement(android.app.Instrumentation instrumentation,WebView webView,String selector) throws Exception {
        String raw=evaluate(instrumentation,webView,"(function(){var e=document.querySelector("+JSONObject.quote(selector)+");if(!e)return 'null';var r=e.getBoundingClientRect();return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})})()",2_000);
        Object parsed=new JSONTokener(raw).nextValue(); assertTrue("Tap target is missing: "+selector,parsed instanceof String);
        JSONObject point=new JSONObject((String)parsed); int[] origin=new int[2]; float[] scale={1f};
        instrumentation.runOnMainSync(()->{webView.getLocationOnScreen(origin);scale[0]=webView.getScale();});
        float x=origin[0]+(float)point.getDouble("x")*scale[0], y=origin[1]+(float)point.getDouble("y")*scale[0];
        long down=SystemClock.uptimeMillis();
        MotionEvent press=MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0);
        MotionEvent release=MotionEvent.obtain(down,down+80,MotionEvent.ACTION_UP,x,y,0);
        try {instrumentation.sendPointerSync(press);instrumentation.sendPointerSync(release);} finally {press.recycle();release.recycle();}
        Thread.sleep(250);
    }

    private static String evaluate(android.app.Instrumentation instrumentation,WebView webView,String js,long timeoutMs) throws Exception {
        AtomicReference<String> result=new AtomicReference<>("null");CountDownLatch latch=new CountDownLatch(1);
        instrumentation.runOnMainSync(()->webView.evaluateJavascript(js,value->{result.set(value==null?"null":value);latch.countDown();}));
        if(!latch.await(timeoutMs,TimeUnit.MILLISECONDS)) throw new java.util.concurrent.TimeoutException("WebView did not respond to JavaScript within "+timeoutMs+"ms");
        return result.get();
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
