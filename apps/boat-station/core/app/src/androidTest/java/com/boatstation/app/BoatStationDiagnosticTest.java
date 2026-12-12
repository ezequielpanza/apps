package com.boatstation.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public final class BoatStationDiagnosticTest {
    private static final long READY_TIMEOUT_MS=30_000;
    private final StringBuilder console=new StringBuilder();
    private volatile String lastDocumentState="(not inspected yet)";
    private volatile String lastStep="test setup";

    @Test public void visibleDiagnosticUiRespondsToMenuResizeAndCollapseTouches() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Context context=instrumentation.getTargetContext();
        Activity activity=instrumentation.startActivitySync(new Intent(context,BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            WebView webView=findWebView(activity.getWindow().getDecorView());
            assertNotNull("Boat Station WebView was not created; "+diagnostics(instrumentation,null),webView);
            instrumentation.runOnMainSync(()->webView.setWebChromeClient(new WebChromeClient(){
                @Override public boolean onConsoleMessage(ConsoleMessage message){synchronized(console){if(console.length()>6000)console.delete(0,console.length()-3000);console.append(message.messageLevel()).append(" ").append(message.sourceId()).append(':').append(message.lineNumber()).append(" ").append(message.message()).append('\n');}return true;}
            }));

            lastStep="wait for diagnostic document availability";
            JSONObject ready=awaitReady(instrumentation,webView);
            assertTrue(failure("diagnostic entry point did not load",instrumentation,webView),ready.optBoolean("diagnostic"));
            assertFalse(failure("module runtime started",instrumentation,webView),ready.optBoolean("runtime",true));
            assertEquals(failure("expected visible module cards",instrumentation,webView),9,ready.optInt("cards"));
            assertEquals(failure("module JavaScript was fetched",instrumentation,webView),0,ready.optInt("modules"));
            assertTrue(failure("cards do not identify disabled modules",instrumentation,webView),ready.optString("placeholder").contains("no se muestran lecturas"));

            lastStep="scroll visible cards using Android swipe";
            double initialScroll=number(instrumentation,webView,"window.scrollY");
            swipe(instrumentation,webView,webView.getHeight()*0.78f,webView.getHeight()*0.28f);
            double scrolled=number(instrumentation,webView,"window.scrollY");
            assertTrue(failure("Android swipe did not scroll the visible cards (before="+initialScroll+", after="+scrolled+")",instrumentation,webView),scrolled>initialScroll);
            swipe(instrumentation,webView,webView.getHeight()*0.25f,webView.getHeight()*0.80f);

            lastStep="tap hamburger menu with Android touch";
            JSONObject menu=rect(instrumentation,webView,"document.querySelector('#menuBtn')");
            touch(instrumentation,webView,menu,false,0);
            assertTrue(failure("real Android tap did not open hamburger menu",instrumentation,webView),evaluate(instrumentation,webView,"String(document.querySelector('#menuSheet').classList.contains('open'))",1_000).contains("true"));
            evaluate(instrumentation,webView,"document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));'closed'",1_000);

            lastStep="drag visible card height handle with Android touch";
            JSONObject handle=rect(instrumentation,webView,"document.querySelector('#cards>.card .resize-handle')");
            double before=Double.parseDouble(evaluate(instrumentation,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            touch(instrumentation,webView,handle,true,70);
            double after=Double.parseDouble(evaluate(instrumentation,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            assertTrue(failure("Android drag did not visibly resize card (before="+before+", after="+after+")",instrumentation,webView),after>=before+30);

            lastStep="tap visible card collapse control with Android touch";
            JSONObject collapse=rect(instrumentation,webView,"document.querySelector('#cards>.card [data-collapse-module]')");
            touch(instrumentation,webView,collapse,false,0);
            assertTrue(failure("real Android tap did not collapse visible card",instrumentation,webView),evaluate(instrumentation,webView,"String(document.querySelector('#cards>.card').classList.contains('collapsed'))",1_000).contains("true"));
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }

    private JSONObject awaitReady(android.app.Instrumentation instrumentation,WebView webView)throws Exception{
        long deadline=SystemClock.elapsedRealtime()+READY_TIMEOUT_MS;
        String state="(no successful document evaluation yet)";
        while(SystemClock.elapsedRealtime()<deadline){
            try{
                state=evaluate(instrumentation,webView,"JSON.stringify({readyState:document.readyState,url:location.href,diagnostic:window.__bsDiagnosticMode===true,runtime:window.__bsModuleRuntimeStarted===true,cards:document.querySelectorAll('#cards>.card').length,placeholder:document.querySelector('#cards .placeholder')?.textContent||'',modules:performance.getEntriesByType('resource').filter(x=>x.name.includes('/modules/')).length})",2_000);
                lastDocumentState=state;
                JSONObject current=new JSONObject(state);
                if(current.optString("readyState").equals("complete")&&current.optBoolean("diagnostic")&&current.optInt("cards")==9)return current;
                if(current.has("url")&&!current.optString("url").startsWith("https://appassets.androidplatform.net/assets/index.html"))throw new AssertionError(failure("unexpected WebView document origin",instrumentation,webView));
            }catch(TimeoutException unavailable){
                lastDocumentState="evaluation callback timed out while waiting for document readiness";
            }
            Thread.sleep(200);
        }
        throw new AssertionError(failure("diagnostic document did not become ready before 30 second monotonic deadline; last state="+state,instrumentation,webView));
    }

    private String evaluate(android.app.Instrumentation instrumentation,WebView webView,String js,long timeoutMs)throws Exception{
        AtomicReference<String> result=new AtomicReference<>();CountDownLatch latch=new CountDownLatch(1);
        instrumentation.runOnMainSync(()->webView.evaluateJavascript(js,value->{result.set(value==null?"null":value);latch.countDown();}));
        if(!latch.await(timeoutMs,TimeUnit.MILLISECONDS))throw new TimeoutException("evaluateJavascript callback unavailable after "+timeoutMs+" ms; "+diagnostics(instrumentation,webView));
        Object value=new JSONTokener(result.get()).nextValue();return value instanceof String?(String)value:String.valueOf(value);
    }
    private String diagnostics(android.app.Instrumentation instrumentation,WebView webView){String url=webView==null?"(WebView unavailable)":String.valueOf(webView.getUrl());synchronized(console){return "step="+lastStep+", URL="+url+", document="+lastDocumentState+", console="+console;}}
    private String failure(String message,android.app.Instrumentation instrumentation,WebView webView){return message+"; "+diagnostics(instrumentation,webView);}
    private static WebView findWebView(android.view.View view){if(view instanceof WebView)return(WebView)view;if(view instanceof android.view.ViewGroup){android.view.ViewGroup group=(android.view.ViewGroup)view;for(int i=0;i<group.getChildCount();i++){WebView found=findWebView(group.getChildAt(i));if(found!=null)return found;}}return null;}
    private JSONObject rect(android.app.Instrumentation instrumentation,WebView webView,String expression)throws Exception{return new JSONObject(evaluate(instrumentation,webView,"(function(){const r=("+expression+").getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height})})()",2_000));}
    private double number(android.app.Instrumentation instrumentation,WebView webView,String expression)throws Exception{return Double.parseDouble(evaluate(instrumentation,webView,"String("+expression+")",1_000));}
    private static void swipe(android.app.Instrumentation instrumentation,WebView webView,float fromY,float toY){int[] p=new int[2];webView.getLocationOnScreen(p);float x=p[0]+webView.getWidth()/2f;long down=SystemClock.uptimeMillis();instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,p[1]+fromY,0));for(int i=1;i<=6;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+35L*i,MotionEvent.ACTION_MOVE,x,p[1]+fromY+(toY-fromY)*i/6f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+250,MotionEvent.ACTION_UP,x,p[1]+toY,0));}
    private static void touch(android.app.Instrumentation instrumentation,WebView webView,JSONObject rect,boolean drag,int distance){int[] location=new int[2];webView.getLocationOnScreen(location);float scale=webView.getScale(),x=location[0]+(float)(rect.optDouble("x")+rect.optDouble("width")/2)*scale,y=location[1]+(float)(rect.optDouble("y")+rect.optDouble("height")/2)*scale;long down=SystemClock.uptimeMillis();instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0));if(drag)for(int i=1;i<=4;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+40L*i,MotionEvent.ACTION_MOVE,x,y+distance*i/4f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+60,MotionEvent.ACTION_UP,x,y+(drag?distance:0),0));}
}
