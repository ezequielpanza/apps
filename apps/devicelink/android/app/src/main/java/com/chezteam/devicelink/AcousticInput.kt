package com.chezteam.devicelink

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.*
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/** Public input devices only. A preference is not proof of the actual route. */
object AcousticInput {
    private fun prefs(c:Context)=c.getSharedPreferences("acoustic_local",Context.MODE_PRIVATE)
    private val mac=Regex("(?i)([0-9a-f]{2}[:-]){5}[0-9a-f]{2}")
    fun label(d:AudioDeviceInfo):String = mac.replace(d.productName?.toString().orEmpty(),"dispositivo").take(80).ifBlank { type(d.type) }
    fun type(t:Int):String=when(t) {
        AudioDeviceInfo.TYPE_BUILTIN_MIC -> "Teléfono"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth HFP"
        AudioDeviceInfo.TYPE_BLE_HEADSET -> "Bluetooth BLE"
        AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Cable"
        AudioDeviceInfo.TYPE_USB_DEVICE,AudioDeviceInfo.TYPE_USB_HEADSET,AudioDeviceInfo.TYPE_USB_ACCESSORY -> "USB"
        else -> "Entrada"
    }
    private fun headset(t:Int)=t in setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO,AudioDeviceInfo.TYPE_BLE_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADSET,AudioDeviceInfo.TYPE_USB_DEVICE,AudioDeviceInfo.TYPE_USB_HEADSET,AudioDeviceInfo.TYPE_USB_ACCESSORY)
    fun bluetooth(t:Int)=t==AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t==AudioDeviceInfo.TYPE_BLE_HEADSET
    fun key(d:AudioDeviceInfo)="${d.type}|${label(d)}"
    fun inputs(c:Context):List<AudioDeviceInfo> = runCatching {
        c.getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_INPUTS)
            .filter { it.isSource && (it.type==AudioDeviceInfo.TYPE_BUILTIN_MIC || headset(it.type)) }
    }.getOrDefault(emptyList())
    fun selection(c:Context)=prefs(c).getString("input","auto") ?: "auto"
    fun fallback(c:Context)=prefs(c).getBoolean("phone_fallback",false)
    fun save(c:Context,key:String,fallback:Boolean) {
        require(key=="auto" || key=="phone" || inputs(c).any { this.key(it)==key })
        prefs(c).edit().putString("input",key).putBoolean("phone_fallback",fallback).commit()
    }
    fun canFallback(selection:String,allowed:Boolean,alreadyTried:Boolean,deviceType:Int)=
        selection=="auto" && allowed && !alreadyTried && deviceType!=AudioDeviceInfo.TYPE_BUILTIN_MIC
    data class Choice(val device:AudioDeviceInfo?,val fallback:Boolean)
    fun choose(devices:List<AudioDeviceInfo>,selection:String,allowFallback:Boolean):Choice {
        val phone=devices.firstOrNull { it.type==AudioDeviceInfo.TYPE_BUILTIN_MIC }
        if(selection=="phone") return Choice(phone,false)
        if(selection!="auto") return Choice(devices.firstOrNull { key(it)==selection },false)
        val external=devices.filter { headset(it.type) }.sortedBy { if(bluetooth(it.type)) 1 else 0 }.firstOrNull()
        return if(external!=null) Choice(external,false) else Choice(if(allowFallback) phone else null,allowFallback && phone!=null)
    }
    @Volatile var state="Sin sesión";internal set
    @Volatile var dbfs:Double?=null;internal set
    @Volatile var voiceState="Sin señal";internal set
    @Volatile var routedType:String?=null;private set
    @Volatile var routedName:String?=null;private set
    internal fun route(d:AudioDeviceInfo?) { routedType=d?.let { type(it.type) };routedName=d?.let { label(it) } }
    fun status(c:Context)=JSONObject().put("state",state).put("inputType",routedType ?: JSONObject.NULL)
        .put("voiceState",voiceState).put("dbfs",dbfs?.let { it as Any } ?: JSONObject.NULL)
        .put("inputName",routedName ?: JSONObject.NULL).put("phoneFallbackAllowed",fallback(c))
    fun btAllowed(c:Context)=Build.VERSION.SDK_INT<31 || c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED

    /** Own only the communication route requested by this session. */
    class Lease(private val c:Context) {
        private val am=c.getSystemService(AudioManager::class.java)
        private var ownsMode=false
        private var ownsRoute=false
        private var callback:AudioDeviceCallback?=null
        @Volatile var changed=false;private set
        fun watch() {
            callback=object:AudioDeviceCallback() {
                override fun onAudioDevicesAdded(addedDevices:Array<out AudioDeviceInfo>) { changed=true }
                override fun onAudioDevicesRemoved(removedDevices:Array<out AudioDeviceInfo>) { changed=true }
            }
            am.registerAudioDeviceCallback(callback,Handler(Looper.getMainLooper()))
        }
        fun prepare(d:AudioDeviceInfo):Int {
            if(!bluetooth(d.type)) return MediaRecorder.AudioSource.VOICE_RECOGNITION
            require(btAllowed(c)) { "Falta permiso de dispositivos cercanos" }
            require(Build.VERSION.SDK_INT>=31) { "Entrada Bluetooth requiere Android 12 o posterior" }
            require(am.mode==AudioManager.MODE_NORMAL && am.activeRecordingConfigurations.isEmpty()) { "Audio ocupado" }
            val comm=am.availableCommunicationDevices.firstOrNull { it.type==d.type &&
                (it.productName?.toString()==d.productName?.toString() || am.availableCommunicationDevices.count { x->x.type==d.type }==1) }
                ?: error("Auricular sin ruta de comunicación disponible")
            am.mode=AudioManager.MODE_IN_COMMUNICATION;ownsMode=true
            require(am.setCommunicationDevice(comm)) { "Android rechazó la ruta Bluetooth" }
            ownsRoute=true
            return MediaRecorder.AudioSource.VOICE_COMMUNICATION
        }
        fun available()=if(ownsMode) am.mode==AudioManager.MODE_IN_COMMUNICATION else am.mode==AudioManager.MODE_NORMAL
        fun close() {
            callback?.let { runCatching { am.unregisterAudioDeviceCallback(it) } };callback=null
            if(ownsRoute) runCatching { am.clearCommunicationDevice() }
            if(ownsMode) runCatching { if(am.mode==AudioManager.MODE_IN_COMMUNICATION) am.mode=AudioManager.MODE_NORMAL }
            ownsRoute=false;ownsMode=false;route(null)
        }
    }
}
