package com.chezteam.devicelink

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Button
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.SeekBar
import android.widget.Spinner
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class SettingsActivity : AppCompatActivity() {
    private var restoringVoice = false
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_settings)
        applySafePadding()
        NetworkGate.init(this)
        findViewById<androidx.appcompat.widget.SwitchCompat>(R.id.wifi_only).apply {
            isChecked = NetworkGate.wifiOnly(this@SettingsActivity)
            setOnCheckedChangeListener { _, value ->
                isEnabled = false
                stopService(Intent(this@SettingsActivity, CommandPollingService::class.java))
                this@SettingsActivity.findViewById<TextView>(R.id.network_status).text = "Cambiando modo de red"
                DeviceSocketTransport.stop {
                    NetworkGate.setWifiOnly(this@SettingsActivity, value) {
                        isEnabled = true
                        CommandPollingService.start(this@SettingsActivity)
                        this@SettingsActivity.findViewById<TextView>(R.id.network_status).text = NetworkGate.status(this@SettingsActivity)
                    }
                }
            }
        }
        findViewById<TextView>(R.id.network_status).text = NetworkGate.status(this)
        findViewById<Button>(R.id.android_control).setOnClickListener {
            startActivity(Intent(this, AndroidControlActivity::class.java))
        }
        findViewById<androidx.appcompat.widget.SwitchCompat>(R.id.connection_enabled).apply {
            isChecked = ConnectionState.enabled(this@SettingsActivity)
            setOnCheckedChangeListener { _, on ->
                ConnectionState.setEnabled(this@SettingsActivity, on)
                if (on) CommandPollingService.start(this@SettingsActivity)
                else {
                    DeviceSocketTransport.stop()
                    NetworkGate.cancelHttp()
                    stopService(Intent(this@SettingsActivity, CommandPollingService::class.java))
                    ConnectionState.status(this@SettingsActivity, "Desconectado")
                }
            }
        }
        findViewById<Spinner>(R.id.transport_mode).apply {
            val modes = listOf("Beat HTTP", "WebSocket exclusivo")
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_item, modes).apply {
                setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            }
            setSelection(if (TransportSettings.websocket(this@SettingsActivity)) 1 else 0)
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    val ws = position == 1
                    if (ws == TransportSettings.websocket(this@SettingsActivity)) return
                    if (ws && DeviceCredentialStore.read(this@SettingsActivity) == null) {
                        setSelection(0)
                        android.widget.Toast.makeText(this@SettingsActivity, "Vinculá primero con Beat HTTP", android.widget.Toast.LENGTH_LONG).show()
                        return
                    }
                    isEnabled = false
                    stopService(Intent(this@SettingsActivity, CommandPollingService::class.java))
                    DeviceSocketTransport.stop {
                        NetworkGate.setTransport(this@SettingsActivity, ws) {
                            isEnabled = true
                            CommandPollingService.start(this@SettingsActivity)
                        }
                    }
                }
            }
        }
        findViewById<Spinner>(R.id.ping_interval).apply {
            val seconds = listOf(30L,60L,120L,300L,600L)
            fun estimate(s: Long) = String.format(java.util.Locale.getDefault(), "%.2f KB/día", TransportSettings.estimatedKb(s))
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_item,
                seconds.map { "$it s · ${estimate(it)}" }).apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            setSelection(seconds.indexOf(TransportSettings.pingSeconds(this@SettingsActivity)).coerceAtLeast(0))
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    TransportSettings.setPing(this@SettingsActivity, seconds[position])
                    DeviceSocketTransport.pingChanged()
                    showPingEstimate()
                }
            }
        }
        showPingEstimate()
        findViewById<Spinner>(R.id.beat_interval).apply {
            val intervals = listOf(5L, 10L, 30L, 60L)
            fun estimate(seconds: Long): String {
                val number = java.text.NumberFormat.getNumberInstance().apply {
                    minimumFractionDigits = 2
                    maximumFractionDigits = 2
                }.format(BeatEstimate.kilobytesPerDay(seconds))
                return "$number KB/día"
            }
            fun showEstimate(seconds: Long) {
                this@SettingsActivity.findViewById<TextView>(R.id.beat_estimate).text =
                    "Seleccionado · ${estimate(seconds)} · Beat en 24 h continuas sin solicitudes"
            }
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_item,
                intervals.map { "$it segundos · ${estimate(it)}" }).apply {
                setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            }
            showEstimate(ConnectionState.interval(this@SettingsActivity))
            setSelection(intervals.indexOf(ConnectionState.interval(this@SettingsActivity)).coerceAtLeast(0))
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    ConnectionState.setInterval(this@SettingsActivity, intervals[position])
                    showEstimate(intervals[position])
                }
            }
        }
        findViewById<Spinner>(R.id.gps_interval).apply {
            val intervals = listOf(5L, 10L, 30L, 60L, 120L)
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_item,
                intervals.map { "$it segundos" }).apply {
                setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            }
            setSelection(intervals.indexOf(LocationFeatures.gpsInterval(this@SettingsActivity)).coerceAtLeast(0))
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    if (LocationFeatures.gpsInterval(this@SettingsActivity) != intervals[position])
                        LocationFeatures.setGpsInterval(this@SettingsActivity, intervals[position])
                }
            }
        }
        findViewById<androidx.appcompat.widget.SwitchCompat>(R.id.notifications).apply {
            isChecked = AppNotifications.enabled(this@SettingsActivity)
            setOnCheckedChangeListener { _, enabled ->
                AppNotifications.setEnabled(this@SettingsActivity, enabled)

            }
        }
        val controls = listOf(
            R.id.gps to "gps", R.id.speed to "speed", R.id.motion to "motion", R.id.heading to "heading", R.id.battery to "battery",
            R.id.voice to "voice", R.id.voice_silent to "voice_silent",
            R.id.continuous_gps to "continuous_gps", R.id.geofences to "geofences", R.id.speed_alarms to "speed_alarms",
            R.id.recurring_timers to "recurring_timers", R.id.no_sleep to "no_sleep"
        )
        for ((viewId, key) in controls) findViewById<androidx.appcompat.widget.SwitchCompat>(viewId).apply {
            isChecked = LocationFeatures.enabled(this@SettingsActivity, key)
            setOnCheckedChangeListener { _, value ->
                LocationFeatures.setEnabled(this@SettingsActivity, key, value)
                if (key == "no_sleep") applyNoSleep()
                CommandPollingService.start(this@SettingsActivity)
            }
        }
        findViewById<Button>(R.id.request_location).setOnClickListener {
            requestPermissions(arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION), 202)
        }
        findViewById<Button>(R.id.request_notifications).setOnClickListener {
            if (android.os.Build.VERSION.SDK_INT >= 33) {
                requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 201)
            } else {
                android.widget.Toast.makeText(this, "Android gestiona las notificaciones en Ajustes", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
        findViewById<Button>(R.id.voice_test).setOnClickListener {
            val result = VoiceOutput.speakLocal(this, "Prueba de voz de DeviceLink")
            android.widget.Toast.makeText(this, result, android.widget.Toast.LENGTH_SHORT).show()
        }
        configureVoiceControls()
        applyNoSleep()
        val linked = DeviceCredentialStore.read(this) != null
        findViewById<TextView>(R.id.connection_status).text =
            if (linked) "Estado: dispositivo vinculado" else "Estado: sin vincular"
        findViewById<Button>(R.id.pair).setOnClickListener {
            if (TransportSettings.websocket(this)) {
                android.widget.Toast.makeText(this, "Para vincular, elegí Beat HTTP primero", android.widget.Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            if (NetworkGate.wifiOnly(this)) {
                if (NetworkGate.wifiAvailable(this)) startActivity(Intent(this, WifiPairActivity::class.java))
                else android.widget.Toast.makeText(this, "Esperando Wi-Fi con Internet", android.widget.Toast.LENGTH_LONG).show()
            } else startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://devicelink-pair.ezequielpanza.chatgpt.site/pair")))
        }
    }

    private fun showPingEstimate() {
        val seconds = TransportSettings.pingSeconds(this)
        findViewById<TextView>(R.id.ping_estimate).text = String.format(java.util.Locale.getDefault(),
            "Estimación %.2f KB/día de tramas Ping/Pong en 24 h continuas. Excluye TLS, TCP/IP, conexión y reconexiones. No es consumo medido.",
            TransportSettings.estimatedKb(seconds))
    }
    private val networkHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val updateNetwork = object : Runnable {
        override fun run() {
            this@SettingsActivity.findViewById<TextView>(R.id.network_status).text = NetworkGate.status(this@SettingsActivity)
            findViewById<TextView>(R.id.transport_status).text = if (TransportSettings.websocket(this@SettingsActivity))
                "WebSocket · ${DeviceSocketTransport.status()}" else "Beat HTTP · ${ConnectionState.status(this@SettingsActivity)}"
            networkHandler.postDelayed(this, 3000)
        }
    }
    override fun onResume() {
        super.onResume()
        networkHandler.post(updateNetwork)
    }
    override fun onPause() {
        networkHandler.removeCallbacks(updateNetwork)
        super.onPause()
    }

    private fun configureVoiceControls() {
        val language = findViewById<Spinner>(R.id.voice_language)
        val voice = findViewById<Spinner>(R.id.voice_name)
        val speed = findViewById<SeekBar>(R.id.voice_rate)
        val speedValue = findViewById<TextView>(R.id.voice_rate_value)
        fun showRate(progress: Int) { speedValue.text = String.format(java.util.Locale.getDefault(), "%.1fx", 0.5f + progress / 10f) }
        speed.max = 15
        speed.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar, progress: Int, fromUser: Boolean) {
                showRate(progress)
                if (fromUser) VoiceOutput.saveRate(this@SettingsActivity, 0.5f + progress / 10f)
            }
            override fun onStartTrackingTouch(bar: SeekBar) = Unit
            override fun onStopTrackingTouch(bar: SeekBar) = Unit
        })
        fun loadVoices(languageTag: String, preferredName: String?) {
            val choices = VoiceOutput.choicesForLanguage(languageTag)
            val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, choices.map { it.label }).apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            voice.adapter = adapter
            val index = choices.indexOfFirst { it.name == preferredName }.takeIf { it >= 0 } ?: 0
            voice.setSelection(index, false)
            voice.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    if (!restoringVoice) VoiceOutput.saveSelection(this@SettingsActivity, languageTag, choices.getOrNull(position)?.name)
                }
            }
        }
        VoiceOutput.loadCatalog(this) { catalog ->
            restoringVoice = true
            speed.progress = ((catalog.rate - 0.5f) * 10f).toInt().coerceIn(0, 15); showRate(speed.progress)
            val labels = catalog.languages.map { it.second }
            language.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, labels).apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            val index = catalog.languages.indexOfFirst { it.first == catalog.selectedLanguageTag }.takeIf { it >= 0 } ?: 0
            language.setSelection(index, false)
            val selectedTag = catalog.languages.getOrNull(index)?.first.orEmpty()
            loadVoices(selectedTag, catalog.selectedVoiceName)
            language.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    val tag = catalog.languages.getOrNull(position)?.first ?: return
                    loadVoices(tag, if (tag == catalog.selectedLanguageTag) catalog.selectedVoiceName else null)
                    if (!restoringVoice) VoiceOutput.saveSelection(this@SettingsActivity, tag, VoiceOutput.choicesForLanguage(tag).firstOrNull()?.name)
                }
            }
            restoringVoice = false
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 202) {
            CommandPollingService.start(this)
            if (!LocationFeatures.permission(this)) android.widget.Toast.makeText(this, "GPS requiere ubicación precisa; revisá permisos de Android", android.widget.Toast.LENGTH_LONG).show()
        }
    }
    private fun applyNoSleep() {
        if (LocationFeatures.enabled(this, "no_sleep")) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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
