package com.chezteam.devicelink

import android.content.Intent
import android.content.SharedPreferences
import android.os.Bundle
import android.widget.TextView
import android.widget.PopupMenu
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.DateFormat
import java.util.Date

class MainActivity : AppCompatActivity() {
    private lateinit var console: TextView
    private lateinit var dashboard: SensorDashboard
    private val usageHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var usageRefresh: Runnable? = null
    private val logListener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ ->
        runOnUiThread { refreshConsole() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NetworkGate.init(this)
        setContentView(R.layout.activity_main)
        applySafePadding()
        console = findViewById(R.id.console)
        val display = findViewById<TextView>(R.id.connection_indicator)
        val usage = findViewById<TextView>(R.id.data_usage)
        val handler = usageHandler
        val refresh = object : Runnable {
            override fun run() {
                display.text = when {
                    !ConnectionState.enabled(this@MainActivity) -> "Desconectado"
                    NetworkGate.wifiOnly(this@MainActivity) && !NetworkGate.wifiAvailable(this@MainActivity) -> "Esperando Wi-Fi con Internet"
                    else -> ConnectionState.status(this@MainActivity)
                } + "\n" + NetworkGate.status(this@MainActivity)
                usage.text = ConnectionState.sample(this@MainActivity)
                handler.postDelayed(this, 5000)
            }
        }
        usageRefresh = refresh
        dashboard = SensorDashboard(this)
        findViewById<TextView>(R.id.version).text = "Versión ${BuildConfig.VERSION_NAME}"
        findViewById<android.widget.ImageButton>(R.id.menu).setOnClickListener { anchor ->
            PopupMenu(this, anchor).apply {
                menuInflater.inflate(R.menu.main_menu, menu)
                setOnMenuItemClickListener {
                    if (it.itemId == R.id.settings) {
                        startActivity(Intent(this@MainActivity, SettingsActivity::class.java))
                        true
                    } else false
                }
            }.show()
        }
        refreshConsole()
        appendLog(if (DeviceCredentialStore.read(this) == null) "Sin vincular" else "Dispositivo vinculado")
        CommandPollScheduler.ensureScheduled(this)
        CommandPollingService.start(this)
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
        AppLog.observe(this, logListener)
        refreshConsole()
    }

    override fun onStop() {
        usageRefresh?.let { usageHandler.removeCallbacks(it) }
        AppLog.stopObserving(this, logListener)
        super.onStop()
    }

    override fun onPause() {
        AndroidControl.paused(this)
        dashboard.stop()
        super.onPause()
    }

    private fun refreshConsole() {
        console.text = AppLog.read(this).joinToString("\n", postfix = "\n")
        val scroll = findViewById<android.widget.ScrollView>(R.id.console_scroll)
        scroll.post { scroll.fullScroll(android.view.View.FOCUS_DOWN) }
    }

    private fun handlePairing(intent: Intent?) {
        val token = intent?.data?.takeIf { it.scheme == "devicelink" && it.host == "pair" }?.getQueryParameter("token")
        if (!token.isNullOrBlank()) {
            DeviceCredentialStore.save(this, token)
            setIntent(Intent(this, MainActivity::class.java))
            appendLog("Dispositivo vinculado correctamente")
            CommandPollScheduler.scheduleSoon(this)
            CommandPollingService.start(this)
        }
    }

    private fun appendLog(message: String) {
        val stamp = DateFormat.getTimeInstance(DateFormat.MEDIUM).format(Date())
        val line = "[$stamp] $message"
        AppLog.append(this, line)
        refreshConsole()
    }

    private fun applySafePadding() {
        val root = findViewById<android.view.View>(R.id.root)
        val side = (20 * resources.displayMetrics.density).toInt()
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(side + bars.left, side + bars.top, side + bars.right, side + bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(root)
    }
}
