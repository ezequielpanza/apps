package com.boatstation.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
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
    private static final String APP_URL="https://appassets.androidplatform.net/assets/index.html";
    private final AtomicReference<DiagnosticSnapshot> snapshot=new AtomicReference<>(new DiagnosticSnapshot("(navigation not observed)","(document not evaluated)","(no console messages)",0));
    private volatile String lastStep="test setup";

    @Test public void visibleDiagnosticUiRespondsToMenuResizeAndCollapseTouches() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Handler ui=new Handler(Looper.getMainLooper());
        Context context=instrumentation.getTargetContext();
        Activity activity=instrumentation.startActivitySync(new Intent(context,BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            WebView webView=findWebViewOnUi(ui,activity);
            assertNotNull("Boat Station WebView was not created; "+diagnostics(),webView);
            configureConsoleCapture(ui,webView);

            lastStep="wait for diagnostic document availability";
            JSONObject ready=awaitReady(ui,webView);
            lastStep="verify ready state and disabled-module placeholders";
            assertTrue(failure("diagnostic entry point did not load"),ready.optBoolean("diagnostic"));
            assertFalse(failure("module runtime started"),ready.optBoolean("runtime",true));
            assertEquals(failure("expected visible module cards"),9,ready.optInt("cards"));
            assertEquals(failure("module JavaScript was fetched"),0,ready.optInt("modules"));
            String placeholder=ready.optString("placeholder");
            assertTrue(failure("diagnostic card placeholder is missing expected text: "+placeholder),placeholder.contains("Módulo detenido para diagnóstico")&&placeholder.contains("ni se muestran lecturas"));

            lastStep="scroll visible cards using Android swipe";
            ScreenGeometry screen=geometry(ui,webView);
            double initialScroll=number(ui,webView,"window.scrollY");
            swipe(instrumentation,screen,screen.height*.78f,screen.height*.28f);
            double scrolled=number(ui,webView,"window.scrollY");
            assertTrue(failure("Android swipe did not scroll visible cards (before="+initialScroll+", after="+scrolled+")"),scrolled>initialScroll);
            swipe(instrumentation,screen,screen.height*.25f,screen.height*.80f);

            lastStep="tap hamburger menu with Android touch";
            JSONObject menu=rect(ui,webView,"document.querySelector('#menuBtn')");
            touch(instrumentation,geometry(ui,webView),menu,false,0);
            assertTrue(failure("real Android tap did not open hamburger menu"),evaluate(ui,webView,"String(document.querySelector('#menuSheet').classList.contains('open'))",1_000).contains("true"));
            evaluate(ui,webView,"document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));'closed'",1_000);

            lastStep="drag visible card height handle with Android touch";
            JSONObject handle=rect(ui,webView,"document.querySelector('#cards>.card .resize-handle')");
            double before=Double.parseDouble(evaluate(ui,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            touch(instrumentation,geometry(ui,webView),handle,true,70);
            double after=Double.parseDouble(evaluate(ui,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            assertTrue(failure("Android drag did not visibly resize card (before="+before+", after="+after+")"),after>=before+30);

            lastStep="tap visible card collapse control with Android touch";
            JSONObject collapse=rect(ui,webView,"document.querySelector('#cards>.card [data-collapse-module]')");
            touch(instrumentation,geometry(ui,webView),collapse,false,0);
            assertTrue(failure("real Android tap did not collapse visible card"),evaluate(ui,webView,"String(document.querySelector('#cards>.card').classList.contains('collapsed'))",1_000).contains("true"));
        } finally { instrumentation.runOnMainSync(activity::finish); }
    }

    private JSONObject awaitReady(Handler ui,WebView webView)throws Exception{
        final long deadline=SystemClock.elapsedRealtime()+READY_TIMEOUT_MS;
        String state="(no successful document evaluation yet)";
        while(true){
            long remaining=deadline-SystemClock.elapsedRealtime();
            if(remaining<=0)break;
            try{
                state=evaluate(ui,webView,"JSON.stringify({readyState:document.readyState,url:location.href,diagnostic:window.__bsDiagnosticMode===true,runtime:window.__bsModuleRuntimeStarted===true,cards:document.querySelectorAll('#cards>.card').length,placeholder:document.querySelector('#cards .placeholder')?.textContent||'',modules:performance.getEntriesByType('resource').filter(x=>x.name.includes('/modules/')).length})",Math.min(2_000,remaining));
                if(state!=null){
                    JSONObject current=new JSONObject(state);
                    String url=current.optString("url",snapshot.get().url);
                    if(!url.isEmpty()&&!("about:blank".equals(url))&&!url.startsWith(APP_URL))throw new AssertionError(failure("unexpected WebView document origin: "+url));
                    if(!"about:blank".equals(url)&&current.optString("readyState").equals("complete")&&current.optBoolean("diagnostic")&&current.optInt("cards")==9)return current;
                }
            }catch(TimeoutException callbackUnavailable){
                lastStep="wait for diagnostic document: evaluateJavascript callback not available yet";
            }catch(Exception definitive){
                throw new AssertionError(failure("definitive diagnostic document evaluation error"),definitive);
            }
            remaining=deadline-SystemClock.elapsedRealtime();
            if(remaining<=0)break;
            Thread.sleep(Math.min(200,remaining));
        }
        throw new AssertionError(failure("diagnostic document did not become ready before 30 second monotonic deadline; last state="+state));
    }

    private String evaluate(Handler ui,WebView webView,String js,long timeoutMs)throws Exception{
        AtomicReference<String> raw=new AtomicReference<>();CountDownLatch latch=new CountDownLatch(1);
        boolean queued=ui.post(()->{
            webView.evaluateJavascript(js,value->{
                raw.set(value);
                String url=String.valueOf(webView.getUrl());updateUrl(url);
                if(value!=null){try{Object decoded=new JSONTokener(value).nextValue();if(decoded instanceof String){String text=(String)decoded;try{JSONObject doc=new JSONObject(text);if(doc.has("readyState")||doc.has("url"))updateDocument(text);}catch(Exception ignored){}}}catch(Exception ignored){}}
                latch.countDown();
            });
        });
        if(!queued)throw new IllegalStateException("Could not queue WebView evaluation on main thread; "+diagnostics());
        if(!latch.await(timeoutMs,TimeUnit.MILLISECONDS))throw new TimeoutException("evaluateJavascript callback absent after "+timeoutMs+" ms; "+diagnostics());
        String value=raw.get();if(value==null)return null;
        Object decoded=new JSONTokener(value).nextValue();if(decoded==null||decoded==JSONObject.NULL)return null;
        return decoded instanceof String?(String)decoded:String.valueOf(decoded);
    }

    private void configureConsoleCapture(Handler ui,WebView webView)throws Exception{
        runOnUi(ui,()->webView.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView view,int progress){updateUrl(String.valueOf(view.getUrl()));updateProgress(progress);}
            @Override public boolean onConsoleMessage(ConsoleMessage message){DiagnosticSnapshot old=snapshot.get();String line=message.messageLevel()+" "+message.sourceId()+":"+message.lineNumber()+" "+message.message();String lines=(old.console+"\n"+line);if(lines.length()>6000)lines=lines.substring(lines.length()-6000);snapshot.set(new DiagnosticSnapshot(old.url,old.document,lines,old.progress));return true;}
        }),3_000);
    }

    private WebView findWebViewOnUi(Handler ui,Activity activity)throws Exception{
        AtomicReference<WebView> found=new AtomicReference<>();runOnUi(ui,()->found.set(findWebView(activity.getWindow().getDecorView())),3_000);return found.get();
    }
    private ScreenGeometry geometry(Handler ui,WebView webView)throws Exception{
        AtomicReference<ScreenGeometry> result=new AtomicReference<>();runOnUi(ui,()->{int[] point=new int[2];webView.getLocationOnScreen(point);result.set(new ScreenGeometry(point[0],point[1],webView.getWidth(),webView.getHeight(),webView.getScale()));},3_000);return result.get();
    }
    private static void runOnUi(Handler ui,Runnable action,long timeoutMs)throws Exception{CountDownLatch latch=new CountDownLatch(1);if(!ui.post(()->{try{action.run();}finally{latch.countDown();}}))throw new IllegalStateException("Could not queue operation on main thread");if(!latch.await(timeoutMs,TimeUnit.MILLISECONDS))throw new TimeoutException("Main thread did not complete operation within "+timeoutMs+" ms");}
    private synchronized void updateUrl(String url){DiagnosticSnapshot old=snapshot.get();snapshot.set(new DiagnosticSnapshot(url,old.document,old.console,old.progress));}
    private synchronized void updateDocument(String document){DiagnosticSnapshot old=snapshot.get();snapshot.set(new DiagnosticSnapshot(old.url,document,old.console,old.progress));}
    private synchronized void updateProgress(int progress){DiagnosticSnapshot old=snapshot.get();snapshot.set(new DiagnosticSnapshot(old.url,old.document,old.console,progress));}
    private String diagnostics(){DiagnosticSnapshot value=snapshot.get();return "step="+lastStep+", URL="+value.url+", document="+value.document+", console="+value.console;}
    private String failure(String message){return message+"; "+diagnostics();}
    private static WebView findWebView(View view){if(view instanceof WebView)return(WebView)view;if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++){WebView found=findWebView(group.getChildAt(i));if(found!=null)return found;}}return null;}
    private JSONObject rect(Handler ui,WebView webView,String expression)throws Exception{return new JSONObject(evaluate(ui,webView,"(function(){const r=("+expression+").getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height})})()",2_000));}
    private double number(Handler ui,WebView webView,String expression)throws Exception{return Double.parseDouble(evaluate(ui,webView,"String("+expression+")",1_000));}
    private static void swipe(android.app.Instrumentation instrumentation,ScreenGeometry screen,float fromY,float toY){float x=screen.x+screen.width/2f;long down=SystemClock.uptimeMillis();instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,screen.y+fromY,0));for(int i=1;i<=6;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+35L*i,MotionEvent.ACTION_MOVE,x,screen.y+fromY+(toY-fromY)*i/6f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+250,MotionEvent.ACTION_UP,x,screen.y+toY,0));}
    private static void touch(android.app.Instrumentation instrumentation,ScreenGeometry screen,JSONObject rect,boolean drag,int distance){float x=screen.x+(float)(rect.optDouble("x")+rect.optDouble("width")/2)*screen.scale,y=screen.y+(float)(rect.optDouble("y")+rect.optDouble("height")/2)*screen.scale;long down=SystemClock.uptimeMillis();instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0));if(drag)for(int i=1;i<=4;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+40L*i,MotionEvent.ACTION_MOVE,x,y+distance*i/4f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+60,MotionEvent.ACTION_UP,x,y+(drag?distance:0),0));}
    private static final class ScreenGeometry{final int x,y,width,height;final float scale;ScreenGeometry(int x,int y,int width,int height,float scale){this.x=x;this.y=y;this.width=width;this.height=height;this.scale=scale;}}
    private static final class DiagnosticSnapshot{final String url,document,console;final int progress;DiagnosticSnapshot(String url,String document,String console,int progress){this.url=url;this.document=document;this.console=console;this.progress=progress;}}
}
