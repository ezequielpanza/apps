package com.chezteam.devicelink

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/** Coalesce authenticated reconnects during flapping. Only one forced retry per minute. */
object PendingWake {
    private val main=Handler(Looper.getMainLooper())
    private var last=-1L
    private var initial=true
    private var pending:Runnable?=null
    fun connected(c:Context) {
        val app=c.applicationContext
        main.post {
            pending?.let { main.removeCallbacks(it) };pending=null
            val now=SystemClock.elapsedRealtime()
            val delay=if(last<0) 0 else (60000-(now-last)).coerceAtLeast(0)
            val task=Runnable {
                pending=null
                if(ConnectionState.enabled(app) && DeviceSocketTransport.status()=="Conectado") {
                    // The first connection after process start must drain persisted work.
                    // Reserve the reconnect throttle for subsequent transitions.
                    if(initial) initial=false else last=SystemClock.elapsedRealtime()
                    EventSender.reconnected(app,true)
                    TravelEvents.wake(app)
                    RouteSync.wake(app)
                }
            }
            if(delay==0L) task.run() else {pending=task;main.postDelayed(task,delay)}
        }
    }
}
