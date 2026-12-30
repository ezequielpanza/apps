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
        exportId=savedInstanceState?.getString("exportId")
        exportFormat=savedInstanceState?.getString("exportFormat") ?: "csv"
        setContentView(R.layout.activity_settings)
        applySafePadding()
        panels=SettingsPanels(this)
        configureNavigation(savedInstanceState)
        NetworkGate.init(this)
        findViewById<androidx.appcompat.widget.SwitchCompat>(R.id.wifi_only).apply {
            isChecked = NetworkGate.wifiOnly(this@SettingsActivity)
            setOnCheckedChangeListener { _, value ->
                isEnabled = false
                this@SettingsActivity.findViewById<TextView>(R.id.network_status).text = "Cambiando modo de red"
                DeviceSocketTransport.stop {
                    NetworkGate.setWifiOnly(this@SettingsActivity, value) {
                        isEnabled = true
                        DeviceLinkService.start(this@SettingsActivity)
                        this@SettingsActivity.findViewById<TextView>(R.id.network_status).text = NetworkGate.status(this@SettingsActivity)
                    }
                }
            }
        }
        findViewById<TextView>(R.id.network_status).text = NetworkGate.status(this)
        panels.control()
        findViewById<androidx.appcompat.widget.SwitchCompat>(R.id.connection_enabled).apply {
            isChecked = ConnectionState.enabled(this@SettingsActivity)
            setOnCheckedChangeListener { _, on ->
                ConnectionState.setEnabled(this@SettingsActivity, on)
                if (on) DeviceLinkService.start(this@SettingsActivity)
                else {
                    RemoteGpsConnection.cloudDisabled(this@SettingsActivity)
                    DeviceSocketTransport.stop()
                    if (!LocationFeatures.hasLocalDemand(this@SettingsActivity))
                        stopService(Intent(this@SettingsActivity, DeviceLinkService::class.java))
                    ConnectionState.status(this@SettingsActivity, "Desconectado")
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
        findViewById<Spinner>(R.id.gps_disconnect_timeout).apply {
            val seconds = listOf(5L, 15L, 30L, 60L, 120L)
            adapter = ArrayAdapter(this@SettingsActivity, android.R.layout.simple_spinner_item,
                seconds.map { "$it segundos" }).apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            setSelection(seconds.indexOf(LocationFeatures.gpsDisconnectTimeout(this@SettingsActivity)).coerceAtLeast(0))
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent: AdapterView<*>?) = Unit
                override fun onItemSelected(parent: AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                    if (LocationFeatures.gpsDisconnectTimeout(this@SettingsActivity) != seconds[position])
                        LocationFeatures.setGpsDisconnectTimeout(this@SettingsActivity, seconds[position])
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
                if (!ConnectionState.enabled(this@SettingsActivity) && !LocationFeatures.hasLocalDemand(this@SettingsActivity))
                    stopService(Intent(this@SettingsActivity, DeviceLinkService::class.java))
                else DeviceLinkService.start(this@SettingsActivity)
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
            if (NetworkGate.wifiOnly(this)) {
                if (NetworkGate.wifiAvailable(this)) startActivity(Intent(this, WifiPairActivity::class.java))
                else android.widget.Toast.makeText(this, "Esperando Wi-Fi con Internet", android.widget.Toast.LENGTH_LONG).show()
            } else startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://devicelink-pair.ezequielpanza.chatgpt.site/pair")))
        }
    }

    private val poiPanel by lazy { PoiPanel(this,findViewById(R.id.group_poi)) }
    fun poiDocument(export:Boolean) {
        val intent=if(export) Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/geo+json").putExtra(Intent.EXTRA_TITLE,"DeviceLink-puntos.geojson")
        else Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        startActivityForResult(intent,if(export) 735 else 734)
    }
    private lateinit var panels: SettingsPanels
    private var exportId: String? = null
    private var exportFormat="csv"
    fun exportRoute(id:String) {
        androidx.appcompat.app.AlertDialog.Builder(this).setTitle("Exportar viaje")
            .setItems(arrayOf("CSV","GPX","GeoJSON")) { _,which ->
                exportId=id;exportFormat=listOf("csv","gpx","geojson")[which]
                val mime=when(exportFormat) { "gpx" -> "application/gpx+xml"; "geojson" -> "application/geo+json"; else -> "text/csv" }
                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime).putExtra(Intent.EXTRA_TITLE,"DeviceLink-$id.$exportFormat"),733)
            }.show()
    }
    @Deprecated("Document picker result")
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if(requestCode in 734..735) {
            if(resultCode==RESULT_OK) data?.data?.let { poiPanel.document(requestCode==735,it) }
            return
        }
        val id=exportId
        if(requestCode!=733 || resultCode!=RESULT_OK || id==null || data?.data==null) return
        runCatching {
            val route=RouteTracker.routes(this).firstOrNull { it.id==id } ?: error("Ruta inexistente")
            contentResolver.openOutputStream(data.data!!)?.bufferedWriter()?.use { w ->
                RouteExport.write(w,exportFormat,route,RouteTracker.points(this,id))
            } ?: error("No se pudo abrir el archivo")
        }.onFailure { android.widget.Toast.makeText(this,"No se pudo exportar",android.widget.Toast.LENGTH_LONG).show() }
        exportId=null
    }
    private val categories = listOf(
        Triple("routes", R.id.nav_routes, R.id.group_routes),
        Triple("poi", R.id.nav_poi, R.id.group_poi),
        Triple("connection", R.id.nav_connection, R.id.group_connection),
        Triple("sensors", R.id.nav_sensors, R.id.group_sensors),
        Triple("voice", R.id.nav_voice, R.id.group_voice),
        Triple("control", R.id.nav_control, R.id.group_control),
        Triple("rules", R.id.nav_rules, R.id.group_rules),
        Triple("diagnostics", R.id.nav_diagnostics, R.id.group_diagnostics),
        Triple("about", R.id.nav_about, R.id.group_about)
    )
    private val categoryTitles = mapOf(
        "connection" to "Conexión", "sensors" to "GPS y sensores", "voice" to "Voz y conversación",
        "poi" to "Puntos de interés", "routes" to "Seguimiento de ruta", "control" to "Control de Android", "rules" to "Funciones y eventos",
        "diagnostics" to "Diagnóstico", "about" to "Acerca de"
    )
    private var category: String? = null
    private fun configureNavigation(state: Bundle?) {
        categories.forEach { (key, nav, _) ->
            findViewById<android.view.View>(nav).setOnClickListener { showCategory(key) }
        }
        findViewById<android.view.View>(R.id.settings_back).setOnClickListener { showCategory(null) }
        findViewById<TextView>(R.id.about_version).text =
            "DeviceLink\nVersión ${BuildConfig.VERSION_NAME} · compilación ${BuildConfig.VERSION_CODE}"
        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (category != null) showCategory(null)
                else { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
            }
        })
        showCategory((state?.getString("category") ?: intent.getStringExtra("category"))?.takeIf { key -> categories.any { it.first == key } })
    }
    fun openRoutes() { showCategory("routes") }

    private fun showCategory(key: String?) {
        category = key
        if(key!="voice") AcousticPanel.detach()
        findViewById<android.view.View>(R.id.category_menu).visibility =
            if (key == null) android.view.View.VISIBLE else android.view.View.GONE
        categories.forEach { (name, _, group) ->
            findViewById<android.view.View>(group).visibility =
                if (name == key) android.view.View.VISIBLE else android.view.View.GONE
        }
        findViewById<android.view.View>(R.id.settings_back).visibility =
            if (key == null) android.view.View.GONE else android.view.View.VISIBLE
        findViewById<TextView>(R.id.settings_title).text = categoryTitles[key] ?: "Configuración"
        if (key == "voice") AcousticPanel.show(this,findViewById(R.id.acoustic_panel))
        if (key == "poi") poiPanel.show()
        if (key == "routes") panels.routes()
        if (key == "control") panels.control()
        if (key == "rules") panels.travel()
        if (key == "diagnostics") {
            findViewById<TextView>(R.id.diagnostic_status).text =
                "WebSocket · ${DeviceSocketTransport.status()}\n${NetworkGate.status(this)}\nGPS · ${GpsHealth.summary(this).optString("state")}"
            findViewById<TextView>(R.id.diagnostic_log).text =
                (AppLog.read(this).joinToString("\n") + "\nGPS\n" + GpsHealth.summary(this).getJSONArray("log").toString(2))
        }
        findViewById<android.widget.ScrollView>(R.id.settings_scroll).scrollTo(0, 0)
    }
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString("category", category)
        outState.putString("exportId",exportId);outState.putString("exportFormat",exportFormat)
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
            findViewById<TextView>(R.id.transport_status).text = "WebSocket · ${if (ConnectionState.enabled(this@SettingsActivity)) DeviceSocketTransport.status() else "Desconectado"}"
            if(category=="routes") panels.refreshRoutes()
            networkHandler.postDelayed(this, 3000)
        }
    }
    override fun onResume() {
        super.onResume()
        if (::panels.isInitialized) { if(category=="control") panels.control(); if(category=="routes") panels.routes() }
        if(category=="voice") AcousticPanel.show(this,findViewById(R.id.acoustic_panel))
        networkHandler.post(updateNetwork)
    }
    override fun onPause() {
        AcousticPanel.detach()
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
        if (requestCode == 241) {
            if(category=="voice") AcousticPanel.show(this,findViewById(R.id.acoustic_panel))
            return
        }
        if(requestCode==242) { if(category=="voice") AcousticPanel.show(this,findViewById(R.id.acoustic_panel));return }
        if (requestCode == 203) {
            panels.travel()
            return
        }
        if (requestCode == 202) {
            DeviceLinkService.start(this)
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
        root.setPadding(side, side, side, side)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(side + bars.left, side + bars.top, side + bars.right, side + bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(root)
    }
}
