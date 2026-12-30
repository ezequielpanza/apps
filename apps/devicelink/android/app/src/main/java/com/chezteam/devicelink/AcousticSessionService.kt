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
        val gates=mutableMapOf<String,AcousticAnalysis.Gate>()
        val audio=getSystemService(AudioManager::class.java)
        val buf=ShortArray(320)
        var ttsUntil=0L
        var nextRules=0L
        var rules=emptyList<JSONObject>()
        var nextFrame=0L
        try {
            if(audio.mode!=AudioManager.MODE_NORMAL || audio.activeRecordingConfigurations.isNotEmpty()) {
                state="Otra aplicación usa el micrófono";return
            }
            val min=AudioRecord.getMinBufferSize(16000,AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT)
            require(min>0)
            val rec=AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,maxOf(min,4096))
            recorder=rec
            check(rec.state==AudioRecord.STATE_INITIALIZED)
            rec.startRecording()
            while(running.get() && SystemClock.elapsedRealtime()<deadline && allowed(this)) {
                val checkAt=SystemClock.elapsedRealtime()
                if(checkAt>=nextRules) {
                    rules=TravelEvents.rules(this).filter { it.optString("kind") in AudioEnvironment.acousticKeys && TravelEvents.activeRule(this,it) }
                    nextRules=checkAt+500
                    if(rules.isEmpty()) break
                    gates.keys.retainAll(rules.map { it.getString("id") }.toSet())
                }
                if(audio.mode!=AudioManager.MODE_NORMAL ||
                    audio.activeRecordingConfigurations.any { it.clientAudioSessionId!=rec.audioSessionId }) {
                    state="Detenido por llamada u otro audio";break
                }
                val n=rec.read(buf,0,buf.size,AudioRecord.READ_BLOCKING)
                val now=SystemClock.elapsedRealtime()
                if(n<0) { state="Captura no disponible";break }
                val silenced=Build.VERSION.SDK_INT>=29 && rec.activeRecordingConfiguration?.isClientSilenced==true
                if(VoiceOutput.busy()) ttsUntil=now+700
                if(silenced || now<ttsUntil || n<2) {
                    state=if(silenced) "Entrada silenciada por Android" else "En pausa durante TTS"
                    gates.values.forEach { it.reset() };buf.fill(0);continue
                }
                if(now<nextFrame) { buf.fill(0);continue }
                nextFrame=now+100
                val frame=AcousticAnalysis.frame(buf,n);buf.fill(0)
                state=if(frame.valid) "Analizando localmente" else "Sin señal válida"
                if(!frame.valid) { gates.values.forEach { it.reset() };continue }
                for(r in rules) {
                    val id=r.getString("id");val kind=r.getString("kind")
                    val gate=gates.getOrPut(id) { AcousticAnalysis.Gate() }
                    if(gate.update(kind,frame,now,r.getDouble("threshold"),r.optDouble("hysteresis",3.0),
                            r.optLong("durationSeconds",1)*1000)) {
                        DeviceSignals.recordTransition(this,kind,"any",System.currentTimeMillis(),
                            JSONObject().put("dbfs",frame.dbfs).put("estimated",kind.startsWith("voice_")))
                    }
                }
            }
        } catch (_:Exception) { state="Captura no disponible" }
        finally {
            buf.fill(0)
            runCatching { recorder?.stop() };runCatching { recorder?.release() };recorder=null
            running.set(false)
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
