package com.chezteam.devicelink

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

object AppNotifications {
    private const val CHANNEL = "devicelink_alerts"
    fun enabled(context: Context) = context.getSharedPreferences("devicelink", Context.MODE_PRIVATE).getBoolean("notifications_enabled", true)
    fun setEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences("devicelink", Context.MODE_PRIVATE).edit().putBoolean("notifications_enabled", enabled).apply()
    }
    fun show(context: Context, id: String, title: String, text: String) {
        if (!enabled(context)) return
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Mensajes y eventos", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Avisos de ChatGPT y temporizadores de DeviceLink"
            enableVibration(true)
        })
        val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        manager.notify(id, 200, NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_lightning).setContentTitle(title).setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text)).setContentIntent(open)
            .setAutoCancel(true).build())
    }
}
