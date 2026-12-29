package com.chezteam.devicelink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.SystemClock
import org.json.JSONObject
import kotlin.math.*

/** Registers only sensors needed by locally enabled rules while the service runs. */
object TravelSensors : SensorEventListener {
    private val registered=mutableSetOf<Int>()
    private val last=mutableMapOf<Int,Long>()
    private var app:Context?=null
    private var battery:BroadcastReceiver?=null
    private var network:ConnectivityManager.NetworkCallback?=null
    private val main=android.os.Handler(android.os.Looper.getMainLooper())
    private fun wants(c:Context,key:String)=TravelEvents.enabled(c,key) && TravelEvents.rules(c).any { it.optString("kind")==key }
    fun reconcile(c:Context) {
        app=c.applicationContext
        val manager=c.getSystemService(SensorManager::class.java)
        val desired=TravelEvents.kinds.filter { it.sensor!=0 && wants(c,it.key) }.map { it.sensor }.toSet()
        for(type in registered.toList()) if(type !in desired) {
            manager.getDefaultSensor(type)?.let { manager.unregisterListener(this,it) };registered.remove(type);last.remove(type)
        }
        for(type in desired) if(type !in registered) {
            val sensor=manager.getDefaultSensor(type) ?: continue
            if(manager.registerListener(this,sensor,SensorManager.SENSOR_DELAY_NORMAL,main)) registered.add(type)
        }
        val needBattery=wants(c,"battery_alarm") || TravelEvents.enabled(c,"charger")
        if(needBattery && battery==null) {
            val receiver=object:BroadcastReceiver() {
                override fun onReceive(context:Context,intent:Intent) {
                    val level=intent.getIntExtra(BatteryManager.EXTRA_LEVEL,-1)
                    val scale=intent.getIntExtra(BatteryManager.EXTRA_SCALE,-1)
                    if(level>=0 && scale>0) TravelEvents.scalar(context,"battery_alarm",level*100.0/scale,System.currentTimeMillis())
                    val plugged=intent.getIntExtra(BatteryManager.EXTRA_PLUGGED,-1)
                    if(plugged>=0) TravelEvents.edge(context,"charger",if(plugged==0) "desconectado" else "conectado",JSONObject())
                }
            }
            try { c.registerReceiver(receiver,IntentFilter(Intent.ACTION_BATTERY_CHANGED));battery=receiver } catch (_:Exception) {}
        } else if(!needBattery && battery!=null) {
            runCatching { c.unregisterReceiver(battery) };battery=null
        }
        val cm=c.getSystemService(ConnectivityManager::class.java)
        if(TravelEvents.enabled(c,"connectivity") && network==null) {
            val callback=object:ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(n:Network,caps:NetworkCapabilities) { main.post {
                    val online=caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                    val type=when {caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)->"wifi"
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)->"celular";else->"otra"}
                    TravelEvents.edge(c,"connectivity",if(online) "$type:${n.networkHandle}" else "offline",JSONObject().put("transport",type))
                } }
                override fun onLost(n:Network) { main.post { TravelEvents.edge(c,"connectivity","offline",JSONObject()) } }
            }
            try { cm.registerDefaultNetworkCallback(callback);network=callback } catch (_:Exception) {}
        } else if(!TravelEvents.enabled(c,"connectivity") && network!=null) {
            runCatching { cm.unregisterNetworkCallback(network!!) };network=null
        }
    }
    override fun onSensorChanged(event:SensorEvent) {
        val c=app ?: return
        if(event.accuracy==SensorManager.SENSOR_STATUS_UNRELIABLE) return
        val t=event.timestamp;val type=event.sensor.type
        if(t<=0 || t-(last[type] ?: 0)<1_000_000_000L) return
        last[type]=t
        val now=System.currentTimeMillis()-(SystemClock.elapsedRealtimeNanos()-t)/1_000_000
        when(type) {
            Sensor.TYPE_PRESSURE -> TravelEvents.scalar(c,"pressure",event.values[0].toDouble(),now,t)
            Sensor.TYPE_AMBIENT_TEMPERATURE -> TravelEvents.scalar(c,"temperature",event.values[0].toDouble(),now,t)
            Sensor.TYPE_GYROSCOPE -> {
                val rate=Math.toDegrees(sqrt(event.values.take(3).sumOf { it.toDouble()*it }))
                TravelEvents.scalar(c,"rotation",rate,now,t)
            }
            Sensor.TYPE_ROTATION_VECTOR -> {
                val matrix=FloatArray(9)
                runCatching { SensorManager.getRotationMatrixFromVector(matrix,event.values) }.getOrNull() ?: return
                val tilt=Math.toDegrees(acos(matrix[8].toDouble().coerceIn(-1.0,1.0)))
                TravelEvents.scalar(c,"tilt",tilt,now,t)
            }
        }
    }
    override fun onAccuracyChanged(sensor:Sensor?,accuracy:Int) {}
    fun stop(c:Context) {
        val manager=c.getSystemService(SensorManager::class.java)
        manager.unregisterListener(this);registered.clear();last.clear()
        battery?.let { runCatching { c.unregisterReceiver(it) } };battery=null
        network?.let { runCatching { c.getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) } };network=null
        app=null;TravelEvents.stopped()
    }
}
