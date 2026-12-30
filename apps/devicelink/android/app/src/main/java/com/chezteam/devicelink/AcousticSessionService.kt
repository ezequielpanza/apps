package com.chezteam.devicelink

import android.Manifest
import android.app.*
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/** Explicit, time-limited local session. Never restarted by Android or a remote command. */
class AcousticSessionService:Service() {
    private val running=AtomicBoolean(false)
    private var recorder:AudioRecord?=null
    private var worker:Thread?=null
    private var deadline=0L
    override fun onBind(intent:Intent?):IBinder?=null
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
        if(intent?.action==STOP) { stopSelf();return START_NOT_STICKY }
        val seconds=intent?.getLongExtra("seconds",0) ?: 0
        if(seconds !in setOf(60L,300L,900L,1800L,3600L) || !allowed(this) || !AudioEnvironment.acousticKeys.any { TravelEvents.enabled(this,it) }) {
            state="Sin sesión";stopSelf();return START_NOT_STICKY
        }
        if(!running.compareAndSet(false,true)) return START_NOT_STICKY
        try {
            val manager=getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL,"Sesión acústica",NotificationManager.IMPORTANCE_LOW))
            val stop=PendingIntent.getService(this,0,Intent(this,AcousticSessionService::class.java).setAction(STOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val open=PendingIntent.getActivity(this,1,Intent(this,SettingsActivity::class.java).putExtra("category","voice"),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val notification=Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_lightning)
                .setContentTitle("DeviceLink · micrófono activo").setContentText("Análisis acústico local temporal")
                .setContentIntent(open).setOngoing(true).addAction(Notification.Action.Builder(0,"Detener",stop).build()).build()
            if(Build.VERSION.SDK_INT>=30) startForeground(107,notification,android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(107,notification)
            deadline=SystemClock.elapsedRealtime()+seconds*1000
            state="Iniciando"
            worker=Thread({ capture() },"DeviceLink-acoustics").also { it.start() }
        } catch (_:Exception) { state="Android bloqueó el inicio";running.set(false);stopSelf() }
        return START_NOT_STICKY
    }
    private fun capture() {
        val detectors=mutableMapOf<String,VoiceActivity.Detector>()
        val gates=mutableMapOf<String,AcousticAnalysis.Gate>()
        val audio=getSystemService(AudioManager::class.java)
        val buf=ShortArray(320)
        var ttsUntil=0L
        var nextRules=0L
        var rules=emptyList<JSONObject>()
        var config=""
        var lease:AcousticInput.Lease?=null
        var forcePhone=false
        var failedRoute=false
        try {
            while(running.get() && SystemClock.elapsedRealtime()<deadline && allowed(this)) {
                val choice=AcousticInput.choose(AcousticInput.inputs(this),
                    if(forcePhone) "phone" else AcousticInput.selection(this),AcousticInput.fallback(this))
                val device=choice.device
                if(device==null) { state="Entrada seleccionada no disponible";break }
                if(audio.mode!=AudioManager.MODE_NORMAL || audio.activeRecordingConfigurations.isNotEmpty()) {
                    state="Otra aplicación usa el audio";break
                }
                val currentLease=AcousticInput.Lease(this);lease=currentLease
                val source=try {
                    currentLease.watch()
                    currentLease.prepare(device)
                } catch(e:Exception) {
                    currentLease.close();lease=null
                    if(AcousticInput.canFallback(AcousticInput.selection(this),AcousticInput.fallback(this),forcePhone,device.type)) {
                        forcePhone=true;continue
                    }
                    throw e
                }
                val min=AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)
                require(min>0)
                val rec=AudioRecord(source,16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,maxOf(min,4096))
                recorder=rec
                check(rec.state==AudioRecord.STATE_INITIALIZED)
                if(!rec.setPreferredDevice(device)) {
                    rec.release();recorder=null;currentLease.close();lease=null
                    if(AcousticInput.canFallback(AcousticInput.selection(this),AcousticInput.fallback(this),forcePhone,device.type)) {
                        forcePhone=true;continue
                    }
                    error("Android rechazó la entrada")
                }
                val routeChanged=java.util.concurrent.atomic.AtomicBoolean(false)
                val listener=android.media.AudioRouting.OnRoutingChangedListener { routeChanged.set(true) }
                rec.addOnRoutingChangedListener(listener,android.os.Handler(mainLooper))
                rec.startRecording()
                val routeDeadline=SystemClock.elapsedRealtime()+10000
                var confirmed=false
                failedRoute=false
                detectors.clear();gates.clear();config="";nextRules=0
                try {
                    while(running.get() && SystemClock.elapsedRealtime()<deadline && allowed(this)) {
                        val now=SystemClock.elapsedRealtime()
                        if(!currentLease.available() || audio.activeRecordingConfigurations.any { it.clientAudioSessionId!=rec.audioSessionId }) {
                            state="Detenido por llamada u otro audio";break
                        }
                        if(currentLease.changed && AcousticInput.inputs(this).none { it.id==device.id }) {
                            state="Entrada desconectada";failedRoute=true;break
                        }
                        val actual=rec.routedDevice
                        if(actual?.id==device.id) {
                            confirmed=true;AcousticInput.route(actual);routeChanged.set(false)
                        } else if(confirmed || now>=routeDeadline) {
                            state="Entrada desconectada o ruta rechazada";failedRoute=true;break
                        } else state="Esperando confirmación de entrada"
                        if(now>=nextRules) {
                            rules=TravelEvents.rules(this).filter { it.optString("kind") in AudioEnvironment.acousticKeys && TravelEvents.activeRule(this,it) }
                            nextRules=now+500
                            if(rules.isEmpty()) break
                            val signature=rules.sortedBy { it.getString("id") }.joinToString { it.toString() }+VoiceActivity.timing(this)
                            if(signature!=config) { detectors.clear();gates.clear();config=signature }
                        }
                        val n=rec.read(buf,0,buf.size,AudioRecord.READ_BLOCKING)
                        val measured=SystemClock.elapsedRealtime()
                        if(n<0) { state="Captura no disponible";break }
                        val silenced=Build.VERSION.SDK_INT>=29 && rec.activeRecordingConfiguration?.isClientSilenced==true
                        if(VoiceOutput.busy()) ttsUntil=measured+700
                        if(!confirmed || silenced || measured<ttsUntil || n<160) {
                            state=if(silenced) "Entrada silenciada por Android" else if(measured<ttsUntil) "En pausa durante TTS" else "Esperando entrada"
                            detectors.values.forEach { it.reset() };gates.values.forEach { it.reset() }
                            AcousticInput.dbfs=null;AcousticInput.voiceState="Sin señal";buf.fill(0);continue
                        }
                        val frame=AcousticAnalysis.frame(buf,n);buf.fill(0)
                        AcousticInput.dbfs=if(frame.valid) frame.dbfs else null
                        state=if(!frame.valid) "Sin señal válida" else if(choice.fallback || forcePhone) "Analizando · respaldo del teléfono" else "Analizando localmente"
                        if(!frame.valid) { AcousticInput.voiceState="Sin señal";detectors.values.forEach { it.reset() };gates.values.forEach { it.reset() };continue }
                        val vocal=rules.filter { it.optString("kind").startsWith("voice_") }
                        // One state machine per threshold/hysteresis pair, shared by start and end.
                        for((key,group) in vocal.groupBy { "${it.optDouble("threshold")}:${it.optDouble("hysteresis",3.0)}" }) {
                            val r=group.first()
                            val base=VoiceActivity.timing(this)
                            val on=maxOf(base.onsetMs,group.filter { it.optString("kind")=="voice_started" }.maxOfOrNull { it.optLong("durationSeconds",1).takeIf { v->v>1 }?.times(1000) ?: 0 } ?: 0)
                            val off=maxOf(base.offsetMs,group.filter { it.optString("kind")=="voice_ended" }.maxOfOrNull { it.optLong("durationSeconds",1).takeIf { v->v>1 }?.times(1000) ?: 0 } ?: 0)
                            val detector=detectors.getOrPut(key) { VoiceActivity.Detector(base.copy(onsetMs=on,offsetMs=off)) }
                            val edge=detector.update(frame,measured,r.getDouble("threshold"),r.optDouble("hysteresis",3.0))
                            if(edge!=null) {
                                VoiceActivity.measured(this,edge,System.currentTimeMillis(),frame.dbfs)
                                val kind=if(edge==VoiceActivity.Edge.START) "voice_started" else "voice_ended"
                                for(rule in group.filter { it.optString("kind")==kind })
                                    DeviceSignals.recordTransition(this,kind,"any",System.currentTimeMillis(),
                                        JSONObject().put("dbfs",frame.dbfs).put("estimated",true),onlyRule=rule.getString("id"))
                            }
                        }
                        AcousticInput.voiceState=if(vocal.isEmpty()) "Sin regla vocal" else if(detectors.values.any { it.speaking }) "Actividad vocal estimada" else "Sin actividad vocal estimada"
                        for(r in rules.filter { it.optString("kind").startsWith("ambient_") }) {
                            val id=r.getString("id");val kind=r.getString("kind")
                            if(gates.getOrPut(id) { AcousticAnalysis.Gate() }.update(kind,frame,measured,r.getDouble("threshold"),
                                r.optDouble("hysteresis",3.0),r.optLong("durationSeconds",1)*1000))
                                DeviceSignals.recordTransition(this,kind,"any",System.currentTimeMillis(),
                                    JSONObject().put("dbfs",frame.dbfs).put("estimated",false),onlyRule=id)
                        }
                    }
                } finally {
                    runCatching { rec.removeOnRoutingChangedListener(listener) }
                    runCatching { rec.stop() };runCatching { rec.release() };recorder=null
                    currentLease.close();lease=null;AcousticInput.dbfs=null
                }
                if(failedRoute && AcousticInput.canFallback(AcousticInput.selection(this),AcousticInput.fallback(this),forcePhone,device.type)) {
                    forcePhone=true;continue
                }
                break
            }
        } catch (e:Exception) { state=e.message?.take(100) ?: "Captura no disponible" }
        finally {
            buf.fill(0);runCatching { recorder?.stop() };runCatching { recorder?.release() };recorder=null
            lease?.close();AcousticInput.route(null);AcousticInput.dbfs=null;AcousticInput.voiceState="Sin señal";running.set(false)
            if(state=="Analizando localmente" || state=="Iniciando" || state=="En pausa durante TTS" || state=="Sin señal válida") state="Sin sesión"
            android.os.Handler(mainLooper).post { stopSelf() }
        }
    }
    override fun onDestroy() {
        running.set(false);runCatching { recorder?.stop() }
        state="Sin sesión";stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy()
    }
    companion object {
        private const val CHANNEL="acoustic_session"
        private const val STOP="com.chezteam.devicelink.STOP_ACOUSTIC"
        @Volatile var state="Sin sesión";private set
        fun allowed(c:Context):Boolean =
            ContextCompat.checkSelfPermission(c,Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED &&
            (Build.VERSION.SDK_INT<33 || ContextCompat.checkSelfPermission(c,Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED)
        /** Call only from a visible Activity after an explicit local click. */
        fun startVisible(c:Activity,seconds:Long) {
            require(allowed(c)) { "Se requiere micrófono y notificaciones" }
            require(seconds in setOf(60L,300L,900L,1800L,3600L))
            require(AudioEnvironment.acousticKeys.any { TravelEvents.enabled(c,it) }) { "Activá una regla acústica primero" }
            ContextCompat.startForegroundService(c,Intent(c,AcousticSessionService::class.java).putExtra("seconds",seconds))
        }
        fun stop(c:Context) { c.stopService(Intent(c,AcousticSessionService::class.java)) }
    }
}
