package com.chezteam.devicelink

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper

/** One Android listener per sensor, shared by the visible dashboard and active rules.
 * All subscriptions and callbacks run on the main looper.
 */
object SensorHub : SensorEventListener {
    private data class Subscription(val types:Set<Int>,val delay:Int)
    private val clients=mutableMapOf<SensorEventListener,Subscription>()
    private val active=mutableMapOf<Int,Int>()
    private val main=Handler(Looper.getMainLooper())
    private var manager:SensorManager?=null
    fun update(c:Context, client:SensorEventListener, types:Set<Int>, delay:Int):Set<Int> {
        check(Looper.myLooper()==Looper.getMainLooper())
        val m=c.applicationContext.getSystemService(SensorManager::class.java)
        manager=m
        if(types.isEmpty()) clients.remove(client) else clients[client]=Subscription(types,delay)
        val desired=mutableMapOf<Int,Int>()
        for(s in clients.values) for(t in s.types) desired[t]=minOf(desired[t] ?: Int.MAX_VALUE,s.delay)
        for((t,d) in active.toMap()) if(desired[t]!=d) {
            m.getDefaultSensor(t)?.let { m.unregisterListener(this,it) };active.remove(t)
        }
        for((t,d) in desired) if(t !in active) {
            val sensor=m.getDefaultSensor(t) ?: continue
            if(runCatching { m.registerListener(this,sensor,d,main) }.getOrDefault(false)) active[t]=d
        }
        return types.filter { it in active }.toSet()
    }
    override fun onSensorChanged(event:SensorEvent) {
        clients.toMap().filterValues { event.sensor.type in it.types }.keys.forEach { it.onSensorChanged(event) }
    }
    override fun onAccuracyChanged(sensor:Sensor,accuracy:Int) {
        clients.toMap().filterValues { sensor.type in it.types }.keys.forEach { it.onAccuracyChanged(sensor,accuracy) }
    }
}
