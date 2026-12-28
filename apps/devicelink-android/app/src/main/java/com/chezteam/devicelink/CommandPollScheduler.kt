package com.chezteam.devicelink

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock

object CommandPollScheduler {
    private const val REQUEST_CODE = 1034
    private const val REGULAR_DELAY_MS = 15 * 60 * 1000L
    private const val INITIAL_DELAY_MS = 30 * 1000L

    fun ensureScheduled(context: Context) = schedule(context, REGULAR_DELAY_MS)

    fun scheduleSoon(context: Context) = schedule(context, INITIAL_DELAY_MS)

    fun scheduleNext(context: Context) = schedule(context, REGULAR_DELAY_MS)

    private fun schedule(context: Context, delayMs: Long) {
        if (!ConnectionState.enabled(context) || TransportSettings.websocket(context) || DeviceCredentialStore.read(context) == null) return
        val alarm = context.getSystemService(AlarmManager::class.java)
        alarm.setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + delayMs,
            pendingIntent(context)
        )
    }

    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java).cancel(pendingIntent(context))
    }

    private fun pendingIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context,
        REQUEST_CODE,
        Intent(context, CommandPollReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
}
