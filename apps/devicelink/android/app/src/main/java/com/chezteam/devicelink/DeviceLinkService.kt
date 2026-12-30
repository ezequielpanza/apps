package com.chezteam.devicelink

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class DeviceLinkService : Service() {
    private val timerHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val timerTick = object : Runnable {
        override fun run() {
            if (!running) return
            RemoteGpsConnection.check()
            if(ticks % 5==0) {
                LinkEvents.observe(this@DeviceLinkService)
                AudioEnvironment.observeVolumes(this@DeviceLinkService)
            }
            EventSender.tickLocal(this@DeviceLinkService)
            RecurringTimers.tick(this@DeviceLinkService)
            TravelEvents.tick(this@DeviceLinkService)
            RouteTracker.tick(this@DeviceLinkService)
            if (++ticks % 5 == 0) { LocationFeatures.refresh(this@DeviceLinkService); TravelSensors.reconcile(this@DeviceLinkService) }
            if (ticks % 30 == 0 && DeviceSocketTransport.status() == "Conectado")
                EventSender.send(this@DeviceLinkService) {}
            if(!ConnectionState.enabled(this@DeviceLinkService) && !LocationFeatures.hasLocalDemand(this@DeviceLinkService)) {
                stopSelf();return
            }
            timerHandler.postDelayed(this, 1000L)
        }
    }
    private var started = false
    @Volatile private var running = true
    private var ticks = 0

    override fun onCreate() {
        super.onCreate()
        PoiStore.reconcile(this)
        NetworkGate.init(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        TripAutomation.reconcile(this)
        val location = LocationFeatures.permission(this) && (TravelEvents.needsGps(this) || RouteTracker.hasDemand(this) || TripAutomation.needsService(this) || listOf("continuous_gps", "gps", "speed", "geofences", "speed_alarms").any { LocationFeatures.enabled(this, it) })
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            var types = if (android.os.Build.VERSION.SDK_INT >= 34) android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
            if (location) types = types or android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            try { startForeground(NOTIFICATION_ID, notification(), types); TripAutomation.locationForegroundAllowed=location }
            catch (_: SecurityException) {
                TripAutomation.locationForegroundAllowed=false
                GpsHealth.record(this,"Android rechazó servicio de ubicación",org.json.JSONObject().put("error","SecurityException"))
                startForeground(NOTIFICATION_ID, notification(), if (android.os.Build.VERSION.SDK_INT >= 34) android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
                AppLog.append(this, "Abrí DeviceLink para reactivar la ubicación")
            }
        } else { startForeground(NOTIFICATION_ID, notification()); TripAutomation.locationForegroundAllowed=location }
        if (!ConnectionState.enabled(this) && !LocationFeatures.hasLocalDemand(this)) {
            stopSelf(); return START_NOT_STICKY
        }
        if (!started) {
            started = true
            LocationFeatures.serviceStarted(this)
            timerHandler.removeCallbacks(timerTick)
            timerHandler.post(timerTick)
        }
        TravelSensors.reconcile(this)
        if (ConnectionState.enabled(this) && DeviceCredentialStore.read(this) != null)
            DeviceSocketTransport.start(this)
        return START_STICKY
    }


    private fun notification() : android.app.Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "DeviceLink", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Mantiene la comunicación con ChatGPT activa"
        })
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_lightning)
            .setContentTitle("DeviceLink activo")
            .setContentText(if (TripAutomation.armed(this)) "Seguimiento automático armado" else if (LocationFeatures.enabled(this, "continuous_gps") && LocationFeatures.permission(this)) "GPS continuo activado · Esperando comandos" else "Esperando comandos de ChatGPT")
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
        TripAutomation.locationForegroundAllowed=false
        TripAutomation.resetEvidence()
        TravelSensors.stop(this)
        LocationFeatures.serviceStopped(this)
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "devicelink_active"
        private const val NOTIFICATION_ID = 104

        fun start(context: Context) {
            TransportSettings.migrate(context)
            if (LocationFeatures.hasLocalDemand(context) ||
                (ConnectionState.enabled(context) && DeviceCredentialStore.read(context) != null)) {
                try { ContextCompat.startForegroundService(context, Intent(context, DeviceLinkService::class.java)) }
                catch (e: RuntimeException) { AppLog.append(context, "Android impidió iniciar el servicio: ${e.javaClass.simpleName}. Abrí DeviceLink para reintentarlo.") }
            }
        }
    }
}
