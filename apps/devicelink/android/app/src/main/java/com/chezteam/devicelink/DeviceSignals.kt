package com.chezteam.devicelink

import android.Manifest
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.ContextCompat
import org.json.JSONObject

/** Public Android signals only. All registrations are scoped to locally enabled rules. */
object DeviceSignals : SensorEventListener {
    val keys=setOf("bluetooth_connected","bluetooth_disconnected","audio_output","audio_started",
        "audio_stopped","steps","activity_change","screen_on","screen_off")
    private val bt=setOf("bluetooth_connected","bluetooth_disconnected")
    private val audio=setOf("audio_output","audio_started","audio_stopped")
    private val screen=setOf("screen_on","screen_off")
    private val main=Handler(Looper.getMainLooper())
    private var app:Context?=null
    private var receiver:BroadcastReceiver?=null
    private var audioDevices:AudioDeviceCallback?=null
    private var playback:AudioManager.AudioPlaybackCallback?=null
    private var output:Map<Int,String>?=null
    private var playing:Boolean?=null
    private var screenState:Boolean?=null
    private var activityState:String?=null
    private val connected=mutableSetOf<Int>() // ephemeral Android object hashes, never persisted or transmitted
    private val activityListeners=mutableListOf<Any>()
    private var stepsRegistered=false

    fun filters(key:String):Set<String> = when(key) {
        in bt -> setOf("any","headphones","car","speaker","other")
        "audio_output" -> setOf("any","headphones","speaker","other")
        "activity_change" -> setOf("any","still","moving")
        else -> setOf("any")
    }
    fun permissionFor(key:String):String? = when {
        key in bt && Build.VERSION.SDK_INT>=31 -> Manifest.permission.BLUETOOTH_CONNECT
        key in setOf("steps","activity_change") && Build.VERSION.SDK_INT>=29 -> Manifest.permission.ACTIVITY_RECOGNITION
        else -> null
    }
    fun permitted(c:Context,key:String):Boolean = permissionFor(key)?.let {
        ContextCompat.checkSelfPermission(c,it)==PackageManager.PERMISSION_GRANTED
    } ?: true
    fun available(c:Context,key:String):Boolean {
        val sm=c.getSystemService(SensorManager::class.java)
        return when(key) {
            in bt -> c.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH)
            "steps" -> sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)!=null
            "activity_change" -> sm.getDefaultSensor(Sensor.TYPE_STATIONARY_DETECT)!=null &&
                sm.getDefaultSensor(Sensor.TYPE_MOTION_DETECT)!=null
            else -> true
        }
    }
    private fun wants(c:Context,key:String)=TravelEvents.enabled(c,key) &&
        TravelEvents.rules(c).any { it.optString("kind")==key && TravelEvents.activeRule(c,it) }
    private fun prefs(c:Context)=c.getSharedPreferences("device_signals",Context.MODE_PRIVATE)
    private fun measured(ns:Long)=System.currentTimeMillis()-(SystemClock.elapsedRealtimeNanos()-ns)/1_000_000
    /** Rate limits and one-shot state survive process restarts. */
    internal fun recordTransition(c:Context,key:String,detail:String,at:Long,data:JSONObject=JSONObject(),stable:String?=null,onlyRule:String?=null) {
        if(!permitted(c,key) || !available(c,key) || !wants(c,key)) return
        for(r in TravelEvents.rules(c).filter { it.optString("kind")==key && (onlyRule==null || it.optString("id")==onlyRule) && TravelEvents.activeRule(c,it) }) {
            val filter=r.optString("edge","any")
            if(filter!="any" && filter!=detail) continue
            val id=r.getString("id");val p=prefs(c)
            if(!r.optBoolean("repeat",true) && p.getBoolean("done_$id",false)) continue
            val last=p.getLong("last_$id",0)
            if(last>0 && at>=last && at-last<r.optLong("cooldownSeconds",60)*1000) continue
            data.put("state",detail)
            if(TravelEvents.emit(c,key,id,at,JSONObject(data.toString()),stable?.let { "$it:$id" })) {
                p.edit().putLong("last_$id",at).putBoolean("done_$id",!r.optBoolean("repeat",true)).commit()
            }
        }
    }
    private fun type(d:AudioDeviceInfo):String=when(d.type) {
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES,AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_BLE_HEADSET,
        AudioDeviceInfo.TYPE_USB_HEADSET -> "headphones"
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "speaker"
        else -> "other"
    }
    private fun btType(d:BluetoothDevice):String=when(d.bluetoothClass?.majorDeviceClass) {
        BluetoothClass.Device.Major.AUDIO_VIDEO -> when(d.bluetoothClass?.deviceClass) {
            BluetoothClass.Device.AUDIO_VIDEO_CAR_AUDIO -> "car"
            BluetoothClass.Device.AUDIO_VIDEO_HEADPHONES,BluetoothClass.Device.AUDIO_VIDEO_WEARABLE_HEADSET,
            BluetoothClass.Device.AUDIO_VIDEO_HANDSFREE -> "headphones"
            else -> "other"
        }
        else -> "other"
    }
    private fun outputSet(c:Context):Map<Int,String> = c.getSystemService(AudioManager::class.java)
        .getDevices(AudioManager.GET_DEVICES_OUTPUTS).associate { it.id to type(it) }
    private fun updateAudio(c:Context) {
        val now=System.currentTimeMillis()
        if(wants(c,"audio_output")) {
            val next=runCatching { outputSet(c) }.getOrNull() ?: return
            val old=output;output=next
            if(old!=null && old!=next) {
                val changed=((next.filterKeys { it !in old }.values)+(old.filterKeys { it !in next }.values)).toSet()
                for(t in changed) recordTransition(c,"audio_output",t,now,JSONObject().put("availableTypes",next.values.distinct().joinToString(","))
                    .put("routeKnown",false))
            }
        }
        if(wants(c,"audio_started") || wants(c,"audio_stopped")) {
            val next=runCatching { c.getSystemService(AudioManager::class.java).isMusicActive }.getOrNull() ?: return
            val old=playing;playing=next
            if(old!=null && old!=next) recordTransition(c,if(next) "audio_started" else "audio_stopped","any",now)
        }
    }
    fun reconcile(c:Context) {
        app=c.applicationContext
        val needBt=bt.any { wants(c,it) && permitted(c,it) && available(c,it) }
        val needScreen=screen.any { wants(c,it) }
        if((needBt || needScreen) && receiver==null) {
            val f=IntentFilter()
            if(needBt) { f.addAction(BluetoothDevice.ACTION_ACL_CONNECTED);f.addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED) }
            if(needScreen) { f.addAction(Intent.ACTION_SCREEN_ON);f.addAction(Intent.ACTION_SCREEN_OFF) }
            val r=object:BroadcastReceiver() {
                override fun onReceive(context:Context,intent:Intent) {
                    val now=System.currentTimeMillis()
                    when(intent.action) {
                        Intent.ACTION_SCREEN_ON,Intent.ACTION_SCREEN_OFF -> {
                            val next=intent.action==Intent.ACTION_SCREEN_ON
                            val old=screenState;screenState=next
                            if(old!=null && old!=next) recordTransition(context,if(next) "screen_on" else "screen_off","any",now)
                        }
                        BluetoothDevice.ACTION_ACL_CONNECTED,BluetoothDevice.ACTION_ACL_DISCONNECTED -> {
                            if(!bt.any { permitted(context,it) }) return
                            @Suppress("DEPRECATION")
                            val d=intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE) ?: return
                            runCatching {
                                val identity=d.hashCode()
                                val on=intent.action==BluetoothDevice.ACTION_ACL_CONNECTED
                                val changed=if(on) connected.add(identity) else { connected.remove(identity);true }
                                if(changed) {
                                    val t=btType(d)
                                    val name=runCatching { d.name?.take(80) }.getOrNull()
                                    val data=JSONObject().put("type",t)
                                    if(name!=null) data.put("name",name)
                                    recordTransition(context,if(on) "bluetooth_connected" else "bluetooth_disconnected",t,now,data)
                                }
                            }
                        }
                    }
                }
            }
            try {
                ContextCompat.registerReceiver(c,r,f,ContextCompat.RECEIVER_EXPORTED);receiver=r
                if(needScreen) screenState=c.getSystemService(PowerManager::class.java).isInteractive
            } catch (_:Exception) {}
        }
        // Rebuild filters when the set of requested broadcasts changes.
        val mask=(if(needBt) 1 else 0)+(if(needScreen) 2 else 0)
        if(mask!=receiverMask) {
            receiver?.let { runCatching { c.unregisterReceiver(it) } };receiver=null
            receiverMask=mask
            if(mask!=0) { reconcile(c);return }
            connected.clear();screenState=null
        }
        val needAudio=audio.any { wants(c,it) }
        val am=c.getSystemService(AudioManager::class.java)
        var initializeAudio=false
        if(needAudio) {
            if(audioDevices==null && wants(c,"audio_output")) {
                val cb=object:AudioDeviceCallback() {
                    override fun onAudioDevicesAdded(addedDevices:Array<out AudioDeviceInfo>) { app?.let { updateAudio(it) } }
                    override fun onAudioDevicesRemoved(removedDevices:Array<out AudioDeviceInfo>) { app?.let { updateAudio(it) } }
                }
                runCatching { am.registerAudioDeviceCallback(cb,main);audioDevices=cb;initializeAudio=true }
            }
            if(playback==null && (wants(c,"audio_started") || wants(c,"audio_stopped"))) {
                val cb=object:AudioManager.AudioPlaybackCallback() {
                    override fun onPlaybackConfigChanged(configs:MutableList<AudioPlaybackConfiguration>) { app?.let { updateAudio(it) } }
                }
                runCatching { am.registerAudioPlaybackCallback(cb,main);playback=cb;initializeAudio=true }
            }
            if(initializeAudio) updateAudio(c)
        }
        if(!wants(c,"audio_output")) {
            audioDevices?.let { runCatching { am.unregisterAudioDeviceCallback(it) } };audioDevices=null;output=null
        }
        if(!wants(c,"audio_started") && !wants(c,"audio_stopped")) {
            playback?.let { runCatching { am.unregisterAudioPlaybackCallback(it) } };playback=null;playing=null
        }
        val wantSteps=wants(c,"steps") && permitted(c,"steps") && available(c,"steps")
        val types=if(wantSteps) setOf(Sensor.TYPE_STEP_COUNTER) else emptySet()
        val active=SensorHub.update(c,this,types,SensorManager.SENSOR_DELAY_NORMAL)
        if(stepsRegistered && !wantSteps) prefs(c).edit().remove("steps_active").commit()
        stepsRegistered=Sensor.TYPE_STEP_COUNTER in active
        val wantActivity=wants(c,"activity_change") && permitted(c,"activity_change") && available(c,"activity_change")
        if(wantActivity && activityListeners.isEmpty()) registerActivity(c)
        if(!wantActivity && activityListeners.isNotEmpty()) unregisterActivity(c)
    }
    private var receiverMask=0
    private fun registerActivity(c:Context) {
        val sm=c.getSystemService(SensorManager::class.java)
        for((type,state) in listOf(Sensor.TYPE_STATIONARY_DETECT to "still",Sensor.TYPE_MOTION_DETECT to "moving")) {
            val sensor=sm.getDefaultSensor(type) ?: continue
            fun accept(ns:Long) {
                val old=activityState;activityState=state
                if(old!=null && old!=state) recordTransition(c,"activity_change",state,measured(ns))
            }
            if(sensor.reportingMode==Sensor.REPORTING_MODE_ONE_SHOT) {
                val listener=object:TriggerEventListener() {
                    override fun onTrigger(e:TriggerEvent) {
                        if(e.values.isNotEmpty() && e.values[0]>0) accept(e.timestamp)
                        main.post { if(activityListeners.contains(this)) runCatching { sm.requestTriggerSensor(this,sensor) } }
                    }
                }
                if(runCatching { sm.requestTriggerSensor(listener,sensor) }.getOrDefault(false)) activityListeners.add(listener)
            } else {
                val listener=object:SensorEventListener {
                    internal fun stepBucket(count:Long,base:Long,threshold:Long):Long =
        if(count<base || threshold<=0) 0 else (count-base)/threshold
    override fun onSensorChanged(e:SensorEvent) { if(e.values.isNotEmpty() && e.values[0]>0) accept(e.timestamp) }
                    override fun onAccuracyChanged(s:Sensor?,accuracy:Int) {}
                }
                if(runCatching { sm.registerListener(listener,sensor,SensorManager.SENSOR_DELAY_NORMAL,main) }.getOrDefault(false))
                    activityListeners.add(listener)
            }
        }
    }
    private fun unregisterActivity(c:Context) {
        val sm=c.getSystemService(SensorManager::class.java)
        for(l in activityListeners) when(l) {
            is SensorEventListener -> runCatching { sm.unregisterListener(l) }
            is TriggerEventListener -> for(t in listOf(Sensor.TYPE_STATIONARY_DETECT,Sensor.TYPE_MOTION_DETECT))
                sm.getDefaultSensor(t)?.let { runCatching { sm.cancelTriggerSensor(l,it) } }
        }
        activityListeners.clear();activityState=null
    }
    internal fun stepBucket(count:Long,base:Long,threshold:Long):Long =
        if(count<base || threshold<=0) 0 else (count-base)/threshold
    override fun onSensorChanged(e:SensorEvent) {
        val c=app ?: return
        if(e.sensor.type!=Sensor.TYPE_STEP_COUNTER || e.values.isEmpty() || !permitted(c,"steps")) return
        val value=e.values[0].toDouble()
        if(!value.isFinite() || value<0 || e.timestamp<=0) return
        val count=value.toLong()
        val boot=runCatching { Settings.Global.getInt(c.contentResolver,Settings.Global.BOOT_COUNT,-1) }.getOrDefault(-1)
        val p=prefs(c)
        for(r in TravelEvents.rules(c).filter { it.optString("kind")=="steps" && TravelEvents.activeRule(c,it) }) {
            val id=r.getString("id");val threshold=r.getLong("threshold").coerceAtLeast(1)
            val signature="${boot}:${threshold}"
            val old=p.getLong("step_last_$id",-1)
            if(!p.getBoolean("steps_active",false) || old<0 || count<old || p.getString("step_sig_$id","")!=signature) {
                p.edit().putLong("step_base_$id",count).putLong("step_last_$id",count)
                    .putString("step_sig_$id",signature).putLong("step_bucket_$id",0).commit()
                continue
            }
            val base=p.getLong("step_base_$id",count)
            val bucket=stepBucket(count,base,threshold)
            val previous=p.getLong("step_bucket_$id",0)
            if(bucket>previous) {
                recordTransition(c,"steps","any",measured(e.timestamp),JSONObject().put("steps",count-base)
                    .put("threshold",threshold), "steps:$id:$boot:$base:$bucket",id)
                p.edit().putLong("step_bucket_$id",bucket).commit()
            }
            p.edit().putLong("step_last_$id",count).commit()
        }
        p.edit().putBoolean("steps_active",true).commit()
    }
    override fun onAccuracyChanged(sensor:Sensor?,accuracy:Int) {}
    fun stop(c:Context) {
        receiver?.let { runCatching { c.unregisterReceiver(it) } };receiver=null;receiverMask=0
        val am=c.getSystemService(AudioManager::class.java)
        audioDevices?.let { runCatching { am.unregisterAudioDeviceCallback(it) } };audioDevices=null
        playback?.let { runCatching { am.unregisterAudioPlaybackCallback(it) } };playback=null
        SensorHub.update(c,this,emptySet(),SensorManager.SENSOR_DELAY_NORMAL)
        unregisterActivity(c)
        connected.clear();output=null;playing=null;screenState=null;stepsRegistered=false;app=null
    }
}
