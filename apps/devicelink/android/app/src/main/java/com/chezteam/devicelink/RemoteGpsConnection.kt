package com.chezteam.devicelink

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/** Tracks authenticated socket loss. All GPS mutations run on the main looper. */
object RemoteGpsConnection {
    private val lock = Any()
    private val window = RemoteConnectionWindow()
    private val handler = Handler(Looper.getMainLooper())
    private var cleanupPending = false
    private var epoch = 0L
    private fun expiredLocked() { cleanupPending = true; epoch++ }
    private var app: Context? = null
    private val timeout = Runnable { check() }
    private fun seconds(c: Context) = LocationFeatures.gpsDisconnectTimeout(c)
    private fun scheduleLocked() {
        handler.removeCallbacks(timeout)
        val end = window.deadline()
        if (end >= 0) handler.postDelayed(timeout, (end - SystemClock.elapsedRealtime()).coerceAtLeast(0))
    }
    /** Called only after the authenticated WebSocket upgrade succeeds. */
    fun authenticated(c: Context) {
        synchronized(lock) {
            if (!ConnectionState.enabled(c)) return
            app = c.applicationContext
            window.timeout(seconds(c) * 1000)
            if (window.authenticate(SystemClock.elapsedRealtime())) expiredLocked()
            scheduleLocked()
            handler.post { check() }
        }
    }
    /** Called once when an authenticated socket is actually lost. */
    fun disconnected(c: Context) {
        synchronized(lock) {
            app = c.applicationContext
            window.timeout(seconds(c) * 1000)
            window.lost(SystemClock.elapsedRealtime())
            scheduleLocked()
        }
    }
    fun settingsChanged(c: Context) {
        // Honor an already elapsed deadline before applying a longer setting.
        check()
        synchronized(lock) {
            app = c.applicationContext
            window.timeout(seconds(c) * 1000)
            scheduleLocked()
        }
        check()
    }
    /** Main thread. Also called before GPS callbacks, so sleep cannot extend a deadline. */
    fun check() {
        val c: Context?
        val cancel: Boolean
        synchronized(lock) {
            if (window.expire(SystemClock.elapsedRealtime())) expiredLocked()
            cancel = cleanupPending
            cleanupPending = false
            c = app
            scheduleLocked()
        }
        if (cancel && c != null) cancelRemote(c, "Conexión WSS perdida durante el plazo GPS")
    }
    fun canSendLive(): Boolean = synchronized(lock) { !cleanupPending && window.connected() }
    fun ticket(): Long = synchronized(lock) { epoch }
    fun allowed(ticket: Long): Boolean {
        check()
        return synchronized(lock) { ticket == epoch && window.allowed(SystemClock.elapsedRealtime()) }
    }
    /** Cloud off is an explicit cancellation, with no grace period. Main thread. */
    fun cloudDisabled(c: Context) {
        synchronized(lock) {
            window.reset()
            epoch++
            cleanupPending = false
            handler.removeCallbacks(timeout)
        }
        cancelRemote(c, "Conexión con Cloud desactivada")
    }
    private fun cancelRemote(c: Context, reason: String) {
        LiveSession.abort(c, reason)
        LocationFeatures.cancelRemote(c, reason)
    }
}
