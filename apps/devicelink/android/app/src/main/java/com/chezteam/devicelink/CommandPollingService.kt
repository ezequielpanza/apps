package com.chezteam.devicelink

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.text.DateFormat
import java.util.Date
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

class CommandPollingService : Service() {
    private var wakeLock: android.os.PowerManager.WakeLock? = null
    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val timerHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val timerTick = object : Runnable {
        override fun run() {
            if (!running) return
            RecurringTimers.tick(this@CommandPollingService)
            if (++ticks % 5 == 0) LocationFeatures.refresh(this@CommandPollingService)
            if (ticks % 30 == 0 && TransportSettings.websocket(this@CommandPollingService) && DeviceSocketTransport.status() == "Conectado")
                EventSender.send(this@CommandPollingService) {}
            timerHandler.postDelayed(this, 1000L)
        }
    }
    private var polling: ScheduledFuture<*>? = null
    private var started = false
    private var failures = 0
    @Volatile private var running = true
    private var ticks = 0

    override fun onCreate() {
        super.onCreate()
        NetworkGate.init(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val location = LocationFeatures.permission(this) && listOf("continuous_gps", "gps", "speed", "geofences", "speed_alarms").any { LocationFeatures.enabled(this, it) }
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            var types = if (android.os.Build.VERSION.SDK_INT >= 34) android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
            if (location) types = types or android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            try { startForeground(NOTIFICATION_ID, notification(), types) }
            catch (_: SecurityException) {
                startForeground(NOTIFICATION_ID, notification(), if (android.os.Build.VERSION.SDK_INT >= 34) android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
                AppLog.append(this, "Abrí DeviceLink para reactivar la ubicación")
            }
        } else startForeground(NOTIFICATION_ID, notification())
        if (!ConnectionState.enabled(this)) { stopSelf(); return START_NOT_STICKY }
        if (!started && DeviceCredentialStore.read(this) != null) {
            started = true
            LocationFeatures.serviceStarted(this)
            wakeLock = getSystemService(android.os.PowerManager::class.java).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "DeviceLink:receive").apply { setReferenceCounted(false) }
            timerHandler.removeCallbacks(timerTick)
            timerHandler.post(timerTick)
            if (TransportSettings.websocket(this)) {
                CommandPollScheduler.cancel(this)
                DeviceSocketTransport.start(this)
            } else schedulePoll(0)
        }
        return START_STICKY
    }


    private fun schedulePoll(delay: Long) {
        if (!running || scheduler.isShutdown || !ConnectionState.enabled(this)) return
        polling = scheduler.schedule({ poll() }, delay, TimeUnit.SECONDS)
    }
    private fun poll() {
        if (!ConnectionState.enabled(this) || TransportSettings.websocket(this)) return
        if (NetworkGate.wifiOnly(this) && !NetworkGate.wifiAvailable(this)) {
            ConnectionState.status(this, "Esperando Wi-Fi con Internet")
            schedulePoll(5)
            return
        }
        wakeLock?.acquire(40_000L)
        EventSender.checkCommands(this) { result ->
            releasePollLock()
            if (!running) return@checkCommands
            if (result == "No se pudo consultar DeviceLink") {
                failures = (failures + 1).coerceAtMost(8)
                timerHandler.post { LiveSession.cancel(this) }
                ConnectionState.status(this, "Sin conexión")
            }
            else if (result == "Sin comandos pendientes" && !LiveSession.active) { failures = 0; ConnectionState.status(this, "Esperando conexión") }
            else if (LiveSession.active) ConnectionState.status(this, "Conectado")
            else ConnectionState.status(this, "Esperando conexión")
            if (result != "No se pudo consultar DeviceLink") failures = 0
            schedulePoll(DeviceHttp.retrySeconds(failures, ConnectionState.interval(this)))
            if (result != "Sin comandos pendientes") {
                val stamp = DateFormat.getTimeInstance(DateFormat.MEDIUM).format(Date())
                AppLog.append(this, "[$stamp] Recepción automática: $result")
            }
        }
    }

    @Synchronized private fun releasePollLock() {
        try { wakeLock?.let { if (it.isHeld) it.release() } } catch (_: RuntimeException) { }
    }

    private fun notification() : android.app.Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "DeviceLink", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Mantiene la comunicación con ChatGPT activa"
        })
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_lightning)
            .setContentTitle("DeviceLink activo")
            .setContentText(if (LocationFeatures.enabled(this, "continuous_gps") && LocationFeatures.permission(this)) "GPS continuo activado · Esperando comandos" else "Esperando comandos de ChatGPT")
            .setOngoing(true)
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        ConnectionState.status(this, if (ConnectionState.enabled(this)) "Esperando conexión" else "Desconectado")
        running = false
        DeviceSocketTransport.stop()
        timerHandler.removeCallbacks(timerTick)
        LiveSession.cancel(this)
        VoiceOutput.shutdown()
        LocationFeatures.serviceStopped(this)
        polling?.cancel(true)
        scheduler.shutdownNow()
        releasePollLock(); wakeLock = null
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "devicelink_active"
        private const val NOTIFICATION_ID = 104

        fun start(context: Context) {
            if (ConnectionState.enabled(context) && DeviceCredentialStore.read(context) != null) {
                ContextCompat.startForegroundService(context, Intent(context, CommandPollingService::class.java))
            }
        }
    }
}
