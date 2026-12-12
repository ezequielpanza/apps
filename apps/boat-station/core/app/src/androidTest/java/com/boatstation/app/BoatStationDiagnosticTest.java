package com.boatstation.app;

import android.app.Activity;
import android.app.Application;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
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
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public final class BoatStationDiagnosticTest {
    private static final long READY_TIMEOUT_MS=30_000;
    private static final String APP_URL="https://appassets.androidplatform.net/assets/index.html";
    private final AtomicReference<DiagnosticSnapshot> snapshot=new AtomicReference<>(new DiagnosticSnapshot("(navigation not observed)","(document not evaluated)","(no console messages)",0));
    private final AtomicReference<String> lastInputState=new AtomicReference<>("(no Android input attempted)");
    private final AtomicReference<String> lastEvaluation=new AtomicReference<>("(no WebView evaluation yet)");
    private volatile String lastStep="test setup";

    @Test public void visibleDiagnosticUiRespondsToMenuResizeAndCollapseTouches() throws Exception {
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        Handler ui=new Handler(Looper.getMainLooper());
        Context context=instrumentation.getTargetContext();
        Application application=(Application)context.getApplicationContext();
        AtomicBoolean activityResumed=new AtomicBoolean(false);
        Application.ActivityLifecycleCallbacks lifecycle=new Application.ActivityLifecycleCallbacks(){
            @Override public void onActivityCreated(Activity a,Bundle b){}
            @Override public void onActivityStarted(Activity a){}
            @Override public void onActivityResumed(Activity a){if(a instanceof BoatStationActivity)activityResumed.set(true);}
            @Override public void onActivityPaused(Activity a){if(a instanceof BoatStationActivity)activityResumed.set(false);}
            @Override public void onActivityStopped(Activity a){}
            @Override public void onActivitySaveInstanceState(Activity a,Bundle b){}
            @Override public void onActivityDestroyed(Activity a){if(a instanceof BoatStationActivity)activityResumed.set(false);}
        };
        application.registerActivityLifecycleCallbacks(lifecycle);
        Activity activity=null;
        try {
            activity=instrumentation.startActivitySync(new Intent(context,BoatStationActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            final Activity targetActivity=activity;
            WebView webView=findWebViewOnUi(ui,targetActivity);
            assertNotNull("Boat Station WebView was not created; "+diagnostics(),webView);
            configureConsoleCapture(ui,webView);
            prepareScreen(ui,targetActivity,context);
            lastStep="verify resumed, unlocked and focused app window before readiness baseline";
            InputState beforeBaseline=awaitSafeInputState(ui,targetActivity,context,webView,activityResumed);
            if(!beforeBaseline.safe)throw new AssertionError(failure("refusing readiness baseline before the Boat Station window is safely focused; "+beforeBaseline.describe("coordinates not yet applicable")));
            lastInputState.set(beforeBaseline.describe("safe pre-baseline window check"));

            lastStep="wait for diagnostic document availability";
            JSONObject ready=awaitReady(ui,webView);
            lastStep="verify ready state and disabled-module placeholders";
            assertTrue(failure("diagnostic entry point did not load"),ready.optBoolean("diagnostic"));
            assertFalse(failure("module runtime started"),ready.optBoolean("runtime",true));
            assertEquals(failure("expected visible module cards"),9,ready.optInt("cards"));
            assertEquals(failure("module JavaScript was fetched"),0,ready.optInt("modules"));
            String placeholder=ready.optString("placeholder");
            assertTrue(failure("diagnostic card placeholder is missing expected text: "+placeholder),placeholder.contains("Módulo detenido para diagnóstico")&&placeholder.contains("ni se muestran lecturas"));
            logPass("ready: HTTPS, nueve tarjetas, runtime=false, módulos=0");

            lastStep="scroll visible cards using Android swipe";
            double initialScroll=ready.optDouble("scrollY",Double.NaN);
            assertTrue(failure("readiness baseline did not contain a finite scrollY value"),Double.isFinite(initialScroll));
            injectSwipe(instrumentation,ui,targetActivity,context,webView,activityResumed,.78f,.28f);
            double scrolled=awaitScrollChanged(ui,webView,initialScroll,3_000);
            assertTrue(failure("Android swipe did not scroll visible cards (before="+initialScroll+", after="+scrolled+")"),scrolled>initialScroll);
            logPass("scroll: window.scrollY "+initialScroll+" -> "+scrolled);
            injectSwipe(instrumentation,ui,targetActivity,context,webView,activityResumed,.25f,.80f);

            lastStep="tap hamburger menu with Android touch";
            JSONObject menu=rect(ui,webView,"document.querySelector('#menuBtn')");
            injectTouch(instrumentation,ui,targetActivity,context,webView,activityResumed,menu,0);
            assertTrue(failure("real Android tap did not open hamburger menu"),evaluate(ui,webView,"String(document.querySelector('#menuSheet').classList.contains('open'))",1_000).contains("true"));
            logPass("hamburger menu: opened by sendPointerSync tap");
            evaluate(ui,webView,"document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));'closed'",1_000);

            lastStep="drag visible card height handle with Android touch";
            evaluate(ui,webView,"document.querySelector('#cards>.card .resize-handle').scrollIntoView({block:'center'});'visible'",1_000);
            JSONObject handle=rect(ui,webView,"document.querySelector('#cards>.card .resize-handle')");
            double before=Double.parseDouble(evaluate(ui,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            injectTouch(instrumentation,ui,targetActivity,context,webView,activityResumed,handle,70);
            double after=Double.parseDouble(evaluate(ui,webView,"parseFloat(document.querySelector('#cards>.card .page').style.getPropertyValue('--page-content-height')).toString()",1_000));
            assertTrue(failure("Android drag did not visibly resize card (before="+before+", after="+after+")"),after>=before+30);
            logPass("resize: content height "+before+" -> "+after);

            lastStep="tap visible card collapse control with Android touch";
            evaluate(ui,webView,"document.querySelector('#cards>.card [data-collapse-module]').scrollIntoView({block:'center'});'visible'",1_000);
            JSONObject collapse=rect(ui,webView,"document.querySelector('#cards>.card [data-collapse-module]')");
            injectTouch(instrumentation,ui,targetActivity,context,webView,activityResumed,collapse,0);
            assertTrue(failure("real Android tap did not collapse visible card"),evaluate(ui,webView,"String(document.querySelector('#cards>.card').classList.contains('collapsed'))",1_000).contains("true"));
            logPass("collapse: first card collapsed by sendPointerSync tap");
        } finally {
            if(activity!=null){Activity finishing=activity;instrumentation.runOnMainSync(finishing::finish);}
            application.unregisterActivityLifecycleCallbacks(lifecycle);
        }
    }

    private void prepareScreen(Handler ui,Activity activity,Context context)throws Exception{
        KeyguardManager keyguard=(KeyguardManager)context.getSystemService(Context.KEYGUARD_SERVICE);
        AtomicReference<CountDownLatch> dismissed=new AtomicReference<>(new CountDownLatch(1));
        runOnUi(ui,()->{
            if(Build.VERSION.SDK_INT>=27){activity.setShowWhenLocked(true);activity.setTurnScreenOn(true);}
            activity.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON|android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
            if(keyguard!=null&&keyguard.isKeyguardLocked())keyguard.requestDismissKeyguard(activity,new KeyguardManager.KeyguardDismissCallback(){
                @Override public void onDismissSucceeded(){dismissed.get().countDown();}
                @Override public void onDismissCancelled(){dismissed.get().countDown();}
                @Override public void onDismissError(){dismissed.get().countDown();}
            });else dismissed.get().countDown();
        },3_000);
        dismissed.get().await(5,TimeUnit.SECONDS);
    }

    private InputState awaitSafeInputState(Handler ui,Activity activity,Context context,WebView webView,AtomicBoolean resumed)throws Exception{
        long deadline=SystemClock.elapsedRealtime()+5_000;InputState state=null;
        while(SystemClock.elapsedRealtime()<deadline){state=captureInputState(ui,activity,context,webView,resumed.get());if(state.safe)return state;Thread.sleep(Math.min(100,Math.max(1,deadline-SystemClock.elapsedRealtime())));}
        return state==null?captureInputState(ui,activity,context,webView,resumed.get()):state;
    }

    private InputState captureInputState(Handler ui,Activity activity,Context context,WebView webView,boolean resumed)throws Exception{
        AtomicReference<InputState> result=new AtomicReference<>();
        runOnUi(ui,()->{
            int[] location=new int[2];webView.getLocationOnScreen(location);Rect global=new Rect();boolean hasVisibleRect=webView.getGlobalVisibleRect(global);Rect frame=new Rect();activity.getWindow().getDecorView().getWindowVisibleDisplayFrame(frame);
            View decor=activity.getWindow().getDecorView();KeyguardManager keyguard=(KeyguardManager)context.getSystemService(Context.KEYGUARD_SERVICE);PowerManager power=(PowerManager)context.getSystemService(Context.POWER_SERVICE);
            boolean unlocked=keyguard==null||!keyguard.isKeyguardLocked(),interactive=power==null||power.isInteractive();
            Object decorToken=decor.getWindowToken(),webViewToken=webView.getWindowToken();
            boolean attached=decor.isAttachedToWindow()&&webView.isAttachedToWindow()&&webViewToken!=null&&webViewToken.equals(decorToken);
            boolean visible=hasVisibleRect&&webView.isShown()&&webView.getVisibility()==View.VISIBLE&&global.width()>40&&global.height()>40;
            boolean activityFocus=activity.hasWindowFocus(),decorFocus=decor.hasWindowFocus(),webViewFocus=webView.hasWindowFocus();
            boolean focused=activityFocus&&decorFocus&&webViewFocus;
            boolean safe=resumed&&unlocked&&interactive&&attached&&visible&&focused;
            result.set(new InputState(location[0],location[1],webView.getWidth(),webView.getHeight(),webView.getScale(),global,frame,safe,resumed,unlocked,interactive,attached,visible,activityFocus,decorFocus,webViewFocus,activity.getWindow().getAttributes().type,decorToken!=null));
        },3_000);
        return result.get();
    }

    private JSONObject awaitReady(Handler ui,WebView webView)throws Exception{
        final long deadline=SystemClock.elapsedRealtime()+READY_TIMEOUT_MS;String state="(no successful document evaluation yet)";
        while(true){long remaining=deadline-SystemClock.elapsedRealtime();if(remaining<=0)break;
            state=evaluate(ui,webView,"JSON.stringify({readyState:document.readyState,url:location.href,diagnostic:window.__bsDiagnosticMode===true,runtime:window.__bsModuleRuntimeStarted===true,cards:document.querySelectorAll('#cards>.card').length,placeholder:document.querySelector('#cards .placeholder')?.textContent||'',modules:performance.getEntriesByType('resource').filter(x=>x.name.includes('/modules/')).length,scrollY:window.scrollY})",Math.min(2_000,remaining));
            if(state!=null){JSONObject current=new JSONObject(state);String url=current.optString("url",snapshot.get().url);if(!url.isEmpty()&&!("about:blank".equals(url))&&!url.startsWith(APP_URL))throw new AssertionError(failure("unexpected WebView document origin: "+url));if(!"about:blank".equals(url)&&current.optString("readyState").equals("complete")&&current.optBoolean("diagnostic")&&current.optInt("cards")==9)return current;}
            remaining=deadline-SystemClock.elapsedRealtime();if(remaining<=0)break;Thread.sleep(Math.min(200,remaining));
        }
        throw new AssertionError(failure("diagnostic document did not become ready before monotonic deadline; last state="+state));
    }

    private String evaluate(Handler ui,WebView webView,String js,long timeoutMs)throws Exception{
        AtomicReference<String> raw=new AtomicReference<>();AtomicReference<Throwable> dispatchError=new AtomicReference<>();
        CountDownLatch uiEntered=new CountDownLatch(1),callbackArrived=new CountDownLatch(1);AtomicBoolean entered=new AtomicBoolean(false),callback=new AtomicBoolean(false);
        lastEvaluation.set("queued: uiEntered=false, webViewCallback=false");
        boolean queued=ui.post(()->{
            entered.set(true);lastEvaluation.set("uiEntered=true, webViewCallback=false");uiEntered.countDown();
            try{
                webView.evaluateJavascript(js,value->{
                    raw.set(value);callback.set(true);lastEvaluation.set("uiEntered=true, webViewCallback=true");
                    callbackArrived.countDown();
                    try{updateUrl(String.valueOf(webView.getUrl()));if(value!=null){Object decoded=new JSONTokener(value).nextValue();if(decoded instanceof String){String text=(String)decoded;JSONObject doc=new JSONObject(text);if(doc.has("readyState")||doc.has("url"))updateDocument(text);}}}
                    catch(Exception diagnosticOnly){lastEvaluation.set("uiEntered=true, webViewCallback=true, diagnosticSnapshotError="+diagnosticOnly);}
                });
            }catch(Throwable error){dispatchError.set(error);lastEvaluation.set("uiEntered=true, evaluateJavascript threw "+error);callbackArrived.countDown();}
        });
        if(!queued)throw new IllegalStateException("Could not queue WebView evaluation; "+evaluationDiagnostics());
        long deadline=SystemClock.elapsedRealtime()+timeoutMs;
        if(!uiEntered.await(Math.max(1,deadline-SystemClock.elapsedRealtime()),TimeUnit.MILLISECONDS)){
            lastEvaluation.set("BLOCK: uiEntered=false, webViewCallback=false after "+timeoutMs+" ms");
            throw new TimeoutException("Main thread did not enter WebView evaluation within "+timeoutMs+" ms; "+evaluationDiagnostics());
        }
        long remaining=deadline-SystemClock.elapsedRealtime();
        if(remaining<=0||!callbackArrived.await(Math.max(1,remaining),TimeUnit.MILLISECONDS)){
            lastEvaluation.set("FIRST BLOCK: uiEntered="+entered.get()+", webViewCallback=false after "+timeoutMs+" ms");
            throw new TimeoutException("UI thread entered evaluateJavascript but its WebView callback did not arrive within "+timeoutMs+" ms; "+evaluationDiagnostics());
        }
        Throwable error=dispatchError.get();if(error!=null)throw new IllegalStateException("evaluateJavascript threw on UI thread; "+evaluationDiagnostics(),error);
        String value=raw.get();if(value==null)return null;Object decoded=new JSONTokener(value).nextValue();if(decoded==null||decoded==JSONObject.NULL)return null;return decoded instanceof String?(String)decoded:String.valueOf(decoded);
    }

    private double awaitScrollChanged(Handler ui,WebView webView,double initial,long timeoutMs)throws Exception{
        long deadline=SystemClock.elapsedRealtime()+timeoutMs;double latest=initial;
        while(true){long remaining=deadline-SystemClock.elapsedRealtime();if(remaining<=0)break;
            String state=evaluate(ui,webView,"JSON.stringify({scrollY:window.scrollY,readyState:document.readyState,url:location.href})",Math.min(1_000,remaining));
            if(state!=null){JSONObject sample=new JSONObject(state);latest=sample.optDouble("scrollY",initial);if(latest>initial)return latest;}
            remaining=deadline-SystemClock.elapsedRealtime();if(remaining<=0)break;Thread.sleep(Math.min(100,remaining));
        }
        throw new AssertionError(failure("physical Android swipe did not change scrollY within "+timeoutMs+" ms (before="+initial+", last="+latest+")"));
    }

    private void configureConsoleCapture(Handler ui,WebView webView)throws Exception{
        runOnUi(ui,()->webView.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView view,int progress){updateUrl(String.valueOf(view.getUrl()));updateProgress(progress);}
            @Override public boolean onConsoleMessage(ConsoleMessage message){DiagnosticSnapshot old=snapshot.get();String line=message.messageLevel()+" "+message.sourceId()+":"+message.lineNumber()+" "+message.message();String lines=old.console+"\n"+line;if(lines.length()>6000)lines=lines.substring(lines.length()-6000);snapshot.set(new DiagnosticSnapshot(old.url,old.document,lines,old.progress));return true;}
        }),3_000);
    }

    private void injectSwipe(android.app.Instrumentation instrumentation,Handler ui,Activity activity,Context context,WebView webView,AtomicBoolean resumed,float startFraction,float endFraction)throws Exception{
        lastStep="scroll visible cards using Android swipe";InputState state=awaitSafeInputState(ui,activity,context,webView,resumed);Rect r=state.visibleRect;float x=r.centerX(),startY=r.top+r.height()*startFraction,endY=r.top+r.height()*endFraction;String coords="swipe start=("+x+","+startY+") end=("+x+","+endY+") visible="+r;
        verifyPath(state,x,startY,x,endY,coords);lastInputState.set(state.describe(coords));sendSwipe(instrumentation,x,startY,endY,state);
    }
    private void injectTouch(android.app.Instrumentation instrumentation,Handler ui,Activity activity,Context context,WebView webView,AtomicBoolean resumed,JSONObject rectCss,int distanceCss)throws Exception{
        InputState state=awaitSafeInputState(ui,activity,context,webView,resumed);double viewportWidth=Double.parseDouble(evaluate(ui,webView,"String(window.innerWidth)",1_000));double viewportHeight=Double.parseDouble(evaluate(ui,webView,"String(window.innerHeight)",1_000));
        float sx=state.width/(float)viewportWidth,sy=state.height/(float)viewportHeight;
        float x=state.x+(float)(rectCss.optDouble("x")+rectCss.optDouble("width")/2)*sx,y=state.y+(float)(rectCss.optDouble("y")+rectCss.optDouble("height")/2)*sy,endY=y+distanceCss*sy;
        String coords="target css="+rectCss+", viewport="+viewportWidth+"x"+viewportHeight+", scale="+sx+"x"+sy+", path=("+x+","+y+")->("+x+","+endY+")";
        verifyPath(state,x,y,x,endY,coords);lastInputState.set(state.describe(coords));sendTouch(instrumentation,x,y,endY,distanceCss!=0,state);
    }
    private void verifyPath(InputState state,float x1,float y1,float x2,float y2,String coords){int margin=12;Rect v=state.visibleRect,f=state.windowFrame;
        if(!state.safe||x1<v.left+margin||x1>v.right-margin||x2<v.left+margin||x2>v.right-margin||y1<v.top+margin||y1>v.bottom-margin||y2<v.top+margin||y2>v.bottom-margin||x1<f.left+margin||x1>f.right-margin||x2<f.left+margin||x2>f.right-margin||y1<f.top+margin||y1>f.bottom-margin||y2<f.top+margin||y2>f.bottom-margin)
            throw new AssertionError(failure("refusing sendPointerSync because target path is outside safe visible window; "+state.describe(coords)));
    }
    private static void sendSwipe(android.app.Instrumentation instrumentation,float x,float fromY,float toY,InputState state){long down=SystemClock.uptimeMillis();try{instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,fromY,0));for(int i=1;i<=6;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+35L*i,MotionEvent.ACTION_MOVE,x,fromY+(toY-fromY)*i/6f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+250,MotionEvent.ACTION_UP,x,toY,0));}catch(SecurityException rejected){throw new AssertionError("Android rejected swipe injection; "+state.describe("coordinates="+x+","+fromY+" to "+x+","+toY),rejected);}}
    private static void sendTouch(android.app.Instrumentation instrumentation,float x,float y,float endY,boolean drag,InputState state){long down=SystemClock.uptimeMillis();try{instrumentation.sendPointerSync(MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0));if(drag)for(int i=1;i<=5;i++)instrumentation.sendPointerSync(MotionEvent.obtain(down,down+40L*i,MotionEvent.ACTION_MOVE,x,y+(endY-y)*i/5f,0));instrumentation.sendPointerSync(MotionEvent.obtain(down,SystemClock.uptimeMillis()+60,MotionEvent.ACTION_UP,x,endY,0));}catch(SecurityException rejected){throw new AssertionError("Android rejected touch injection; "+state.describe("coordinates="+x+","+y+" to "+x+","+endY),rejected);}}

    private WebView findWebViewOnUi(Handler ui,Activity activity)throws Exception{AtomicReference<WebView> found=new AtomicReference<>();runOnUi(ui,()->found.set(findWebView(activity.getWindow().getDecorView())),3_000);return found.get();}
    private JSONObject rect(Handler ui,WebView webView,String expression)throws Exception{return new JSONObject(evaluate(ui,webView,"(function(){const r=("+expression+").getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height,viewportWidth:innerWidth,viewportHeight:innerHeight})})()",2_000));}
    private double number(Handler ui,WebView webView,String expression)throws Exception{return Double.parseDouble(evaluate(ui,webView,"String("+expression+")",1_000));}
    private static void runOnUi(Handler ui,Runnable action,long timeoutMs)throws Exception{CountDownLatch latch=new CountDownLatch(1);if(!ui.post(()->{try{action.run();}finally{latch.countDown();}}))throw new IllegalStateException("Could not queue operation on main thread");if(!latch.await(timeoutMs,TimeUnit.MILLISECONDS))throw new TimeoutException("Main thread did not complete operation within "+timeoutMs+" ms");}
    private synchronized void updateUrl(String url){DiagnosticSnapshot old=snapshot.get();snapshot.set(new DiagnosticSnapshot(url,old.document,old.console,old.progress));}
    private synchronized void updateDocument(String document){DiagnosticSnapshot old=snapshot.get();snapshot.set(new DiagnosticSnapshot(old.url,document,old.console,old.progress));}
    private synchronized void updateProgress(int progress){DiagnosticSnapshot old=snapshot.get();snapshot.set(new DiagnosticSnapshot(old.url,old.document,old.console,progress));}
    private void logPass(String message){System.out.println("BOAT_STATION_DIAGNOSTIC PASS "+message);}
    private String evaluationDiagnostics(){return "evaluation="+lastEvaluation.get()+", "+diagnostics();}
    private String diagnostics(){DiagnosticSnapshot d=snapshot.get();return "step="+lastStep+", URL="+d.url+", document="+d.document+", console="+d.console+", input="+lastInputState.get();}
    private String failure(String message){return message+"; "+evaluationDiagnostics();}
    private static WebView findWebView(View view){if(view instanceof WebView)return(WebView)view;if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++){WebView found=findWebView(group.getChildAt(i));if(found!=null)return found;}}return null;}

    private static final class InputState{
        final int x,y,width,height,windowType;final float scale;final Rect visibleRect,windowFrame;final boolean safe,resumed,unlocked,interactive,attached,visible,activityFocus,decorFocus,webViewFocus,windowToken;
        InputState(int x,int y,int width,int height,float scale,Rect visibleRect,Rect windowFrame,boolean safe,boolean resumed,boolean unlocked,boolean interactive,boolean attached,boolean visible,boolean activityFocus,boolean decorFocus,boolean webViewFocus,int windowType,boolean windowToken){this.x=x;this.y=y;this.width=width;this.height=height;this.scale=scale;this.visibleRect=new Rect(visibleRect);this.windowFrame=new Rect(windowFrame);this.safe=safe;this.resumed=resumed;this.unlocked=unlocked;this.interactive=interactive;this.attached=attached;this.visible=visible;this.activityFocus=activityFocus;this.decorFocus=decorFocus;this.webViewFocus=webViewFocus;this.windowType=windowType;this.windowToken=windowToken;}
        String describe(String coordinates){return "resumed="+resumed+", unlocked="+unlocked+", screenInteractive="+interactive+", attached="+attached+", visible="+visible+", focus(activity/decor/webView)="+activityFocus+"/"+decorFocus+"/"+webViewFocus+", windowType="+windowType+", windowToken="+windowToken+", webViewScreenOrigin=("+x+","+y+"), webViewSize="+width+"x"+height+", webViewScale="+scale+", visibleRect="+visibleRect+", windowVisibleFrame="+windowFrame+", "+coordinates;}
    }
    private static final class DiagnosticSnapshot{final String url,document,console;final int progress;DiagnosticSnapshot(String url,String document,String console,int progress){this.url=url;this.document=document;this.console=console;this.progress=progress;}}
}
