package com.chezteam.devicelink

import android.content.Intent
import android.os.Bundle
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.DateFormat
import java.util.Date

class MainActivity : AppCompatActivity() {
    private lateinit var dashboard: SensorDashboard
    private lateinit var pendingPanel:PendingEventsPanel
    private val usageHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var usageRefresh: Runnable? = null
    private var distanceKey: Pair<String,Long>? = null
    private var distanceValue: Double? = null
    private fun showTrip() {
        val all=RouteTracker.routes(this)
        val r=all.firstOrNull { it.state=="active" } ?: all.firstOrNull { it.state=="paused" }
        val title=findViewById<TextView>(R.id.current_trip_status)
        val metrics=findViewById<TextView>(R.id.current_trip_metrics)
        findViewById<android.view.View>(R.id.edit_current_trip).visibility=if(r==null) android.view.View.GONE else android.view.View.VISIBLE
        if(r==null) {
            title.text=if(TripAutomation.armed(this)) "Automático armado · esperando" else "Sin viaje activo"
            metrics.text=if(TripAutomation.armed(this)) "Iniciará al detectar movimiento válido." else "Seguimiento inactivo."
            distanceKey=null;return
        }
        title.text=(r.name?.let { "$it · " } ?: (DateFormat.getDateTimeInstance(DateFormat.SHORT,DateFormat.SHORT).format(Date(r.started))+" · ")) + (if(r.state=="active") "En curso" else "En pausa") +
            (if(r.autoStarted) " · automático" else " · manual") + (if(TripAutomation.armed(this)) " · auto armado" else "")
        val (count,ack)=RouteTracker.stats(this,r.id)
        val key=r.id to count
        if(key!=distanceKey) { distanceValue=RouteTracker.sampledDistance(this,r);distanceKey=key }
        val distance=distanceValue?.let { if(it>=1000) String.format(java.util.Locale.getDefault(),"≈ %.1f km",it/1000)
            else String.format(java.util.Locale.getDefault(),"≈ %.0f m",it) } ?: "Distancia no disponible"
        val duration="${((System.currentTimeMillis()-r.started).coerceAtLeast(0)/60000)} min desde inicio"
        metrics.text="$duration · $distance\n$count puntos · $ack sincronizados · ${count-ack} pendientes\nGPS · ${GpsHealth.display(this)}"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NetworkGate.init(this)
        setContentView(R.layout.activity_main)
        applySafePadding()
        val display = findViewById<TextView>(R.id.connection_indicator)
        val usage = findViewById<TextView>(R.id.data_usage)
        val handler = usageHandler
        val refresh = object : Runnable {
            override fun run() {
                display.text = when {
                    !ConnectionState.enabled(this@MainActivity) -> "Desconectado"
                    NetworkGate.wifiOnly(this@MainActivity) && !NetworkGate.wifiAvailable(this@MainActivity) -> "Esperando Wi-Fi con Internet"
                    else -> DeviceSocketTransport.status()
                } + "\n" + NetworkGate.status(this@MainActivity)
                usage.text = ConnectionState.sample(this@MainActivity)
                showTrip()
                pendingPanel.refresh()
                handler.postDelayed(this, 5000)
            }
        }
        usageRefresh = refresh
        findViewById<android.view.View>(R.id.current_trip_card).setOnClickListener {
            startActivity(Intent(this, SettingsActivity::class.java).putExtra("category","routes"))
        }
        findViewById<android.widget.ImageButton>(R.id.edit_current_trip).setOnClickListener {
            val r=RouteTracker.active(this) ?: RouteTracker.routes(this).firstOrNull { it.state=="paused" }
            if(r!=null) RouteNameDialog.show(this,r) { showTrip() }
        }
        pendingPanel=PendingEventsPanel(this)
        dashboard = SensorDashboard(this)
        findViewById<TextView>(R.id.version).text = "Versión ${BuildConfig.VERSION_NAME}"
        findViewById<android.widget.ImageButton>(R.id.menu).setOnClickListener {
            startActivity(Intent(this, SettingsActivity::class.java))
        }
        appendLog(if (DeviceCredentialStore.read(this) == null) "Sin vincular" else "Dispositivo vinculado")
        DeviceLinkService.start(this)
        handlePairing(intent)
    }

    @Deprecated("Android clock activity result")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        AndroidControl.clockResult(this, requestCode, resultCode)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handlePairing(intent)
    }

    override fun onResume() {
        super.onResume()
        AndroidControl.resumed(this)
        dashboard.start()
        if (LocationFeatures.enabled(this, "no_sleep")) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    override fun onStart() {
        super.onStart()
        usageRefresh?.let { usageHandler.post(it) }
    }

    override fun onStop() {
        usageRefresh?.let { usageHandler.removeCallbacks(it) }
        super.onStop()
    }

    override fun onPause() {
        AndroidControl.paused(this)
        dashboard.stop()
        super.onPause()
    }

    private fun handlePairing(intent: Intent?) {
        val token = intent?.data?.takeIf { it.scheme == "devicelink" && it.host == "pair" }?.getQueryParameter("token")
        if (!token.isNullOrBlank()) {
            DeviceCredentialStore.save(this, token)
            setIntent(Intent(this, MainActivity::class.java))
            appendLog("Dispositivo vinculado correctamente")
            DeviceLinkService.start(this)
        }
    }

    private fun appendLog(message: String) {
        val stamp = DateFormat.getTimeInstance(DateFormat.MEDIUM).format(Date())
        val line = "[$stamp] $message"
        AppLog.append(this, line)
    }

    private fun applySafePadding() {
        val root = findViewById<android.view.View>(R.id.root)
        val side = (20 * resources.displayMetrics.density).toInt()
        root.setPadding(side, side, side, side)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(side + bars.left, side + bars.top, side + bars.right, side + bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(root)
    }
}
