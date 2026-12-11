package com.boatstation.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public final class BoatStationDiagnosticTest {
    @Test public void visibleDiagnosticUiRespondsToMenuResizeAndCollapseTouches() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Context context=instrumentation.getTargetContext();
        Activity activity=instrumentation.startActivitySync(new Intent(context,BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            WebView webView=findWebView(activity.getWindow().getDecorView());
            assertNotNull("Boat Station WebView was not created",webView);
            JSONObject ready=null;String state="WebView page has not loaded";long readyDeadline=System.currentTimeMillis()+30_000;
            do {
                try {
                    state=evaluate(instrumentation,webView,"JSON.stringify({diagnostic:window.__bsDiagnosticMode,runtime:window.__bsModuleRuntimeStarted,cards:document.querySelectorAll('#cards>.card').length,placeholder:document.querySelector('#cards .placeholder')?.textContent,modules:performance.getEntriesByType('resource').filter(x=>x.name.includes('/modules/')).length})",2_000);
                    JSONObject candidate=new JSONObject(state);
                    if(candidate.optBoolean("diagnostic")&&candidate.optInt("cards")==9){ready=candidate;break;}
                } catch(Exception ignored) { }
                Thread.sleep(200);
            } while(System.currentTimeMillis()<readyDeadline);
            assertNotNull("Diagnostic UI failed to become ready: "+state,ready);
            assertTrue("Diagnostic entry point did not load",ready.optBoolean("diagnostic"));
            assertFalse("A module runtime was started",ready.optBoolean("runtime",true));
            assertEquals("Expected visible module cards",9,ready.optInt("cards"));
            assertEquals("No module JavaScript may be fetched",0,ready.optInt("modules"));
            assertTrue("Cards must clearly identify disabled modules",ready.optString("placeholder").contains("no se muestran lecturas"));

            JSONObject menu=rect(instrumentation,webView,"document.querySelector('#menuBtn')");
            touch(instrumentation,webView,menu,false,0);
            assertTrue("Real Android tap did not open hamburger menu",evaluate(instrumentation,webView,"String(document.querySelector('#menuSheet').classList.contains('open'))",1_000).contains("true"));
            evaluate(instrumentation,webView,"document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));'closed'",1_000);

            JSONObject handle=rect(instrumentation,webView,"document.querySelector('#cards>.card .resize-handle')");
            double before=Double.parseDouble(evaluate(instrumentation,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            touch(instrumentation,webView,handle,true,70);
            double after=Double.parseDouble(evaluate(instrumentation,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            assertTrue("Real drag did not resize visible card (before="+before+", after="+after+")",after>=before+30);

            JSONObject collapse=rect(instrumentation,webView,"document.querySelector('#cards>.card [data-collapse-module]')");
            touch(instrumentation,webView,collapse,false,0);
            assertTrue("Real Android tap did not collapse visible card",evaluate(instrumentation,webView,"String(document.querySelector('#cards>.card').classList.contains('collapsed'))",1_000).contains("true"));
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }

    private static WebView findWebView(android.view.View view){if(view instanceof WebView)return(WebView)view;if(view instanceof android.view.ViewGroup){android.view.ViewGroup group=(android.view.ViewGroup)view;for(int i=0;i<group.getChildCount();i++){WebView found=findWebView(group.getChildAt(i));if(found!=null)return found;}}return null;}
    private static String evaluate(android.app.Instrumentation instrumentation,WebView webView,String js,long timeoutMs)throws Exception{AtomicReference<String> result=new AtomicReference<>("null");CountDownLatch latch=new CountDownLatch(1);instrumentation.runOnMainSync(()->webView.evaluateJavascript(js,value->{result.set(value==null?"null":value);latch.countDown();}));assertTrue("Diagnostic WebView stopped responding",latch.await(timeoutMs,TimeUnit.MILLISECONDS));Object value=new JSONTokener(result.get()).nextValue();return value instanceof String?(String)value:String.valueOf(value);}
    private static JSONObject rect(android.app.Instrumentation instrumentation,WebView webView,String expression)throws Exception{return new JSONObject(evaluate(instrumentation,webView,"(function(){const r=("+expression+").getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height})})()",2_000));}
    private static void touch(android.app.Instrumentation instrumentation,WebView webView,JSONObject rect,boolean drag,int distance){int[] location=new int[2];webView.getLocationOnScreen(location);float scale=webView.getScale(),x=location[0]+(float)(rect.optDouble("x")+rect.optDouble("width")/2)*scale,y=location[1]+(float)(rect.optDouble("y")+rect.optDouble("height")/2)*scale;long down=SystemClock.uptimeMillis();instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0));if(drag)for(int i=1;i<=4;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+40L*i,MotionEvent.ACTION_MOVE,x,y+distance*i/4f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+60,MotionEvent.ACTION_UP,x,y+(drag?distance:0),0));}
}
