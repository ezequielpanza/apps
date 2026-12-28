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
    private val usageHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var usageRefresh: Runnable? = null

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
                handler.postDelayed(this, 5000)
            }
        }
        usageRefresh = refresh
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
