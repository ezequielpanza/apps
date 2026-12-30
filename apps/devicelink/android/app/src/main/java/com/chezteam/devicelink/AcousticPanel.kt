package com.chezteam.devicelink

import android.Manifest
import android.app.AlertDialog
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.*

/** Visible, explicit local controls. Permission results never start capture. */
object AcousticPanel {
    private val handler=Handler(Looper.getMainLooper())
    private var refresh:Runnable?=null
    private var audioManager:android.media.AudioManager?=null
    private var deviceCallback:android.media.AudioDeviceCallback?=null
    fun detach() {
        refresh?.let { handler.removeCallbacks(it) };refresh=null
        deviceCallback?.let { cb -> runCatching { audioManager?.unregisterAudioDeviceCallback(cb) } }
        deviceCallback=null;audioManager=null
    }
    fun show(a:SettingsActivity,p:LinearLayout) {
        detach();p.removeAllViews()
        fun dp(n:Int)=(n*a.resources.displayMetrics.density).toInt()
        fun label(s:String,size:Float=14f):TextView=TextView(a).apply {
            text=s;textSize=size;setTextColor(a.getColor(R.color.dl_text));setPadding(0,dp(8),0,dp(8));p.addView(this)
        }
        fun button(s:String,action:()->Unit):Button=Button(a).apply {
            text=s;minHeight=dp(48);setOnClickListener { action() };p.addView(this)
        }
        label("Conversación",20f)
        label("Sesión acústica local opcional. Analiza nivel digital y actividad vocal estimada. No identifica personas ni guarda o envía audio.")
        label("Hey Chezy y conversación bidireccional no disponibles en esta versión. No se capturan ni transcriben frases.")
        label("Entrada de micrófono",18f)
        label("Android confirma la entrada efectiva al iniciar. Bluetooth necesita permiso de dispositivos cercanos y puede usar temporalmente el modo de comunicación.")
        var choices=emptyList<String>()
        val input=Spinner(a).apply {
            contentDescription="Entrada de micrófono";minimumHeight=dp(48);p.addView(this)
        }
        fun updateInputs() {
            val previous=choices.getOrNull(input.selectedItemPosition) ?: AcousticInput.selection(a)
            val devices=AcousticInput.inputs(a).filter { it.type!=android.media.AudioDeviceInfo.TYPE_BUILTIN_MIC }
            choices=listOf("auto","phone")+devices.map { AcousticInput.key(it) }
            val names=listOf("Automático · preferir auriculares","Micrófono del teléfono")+devices.map { "${AcousticInput.type(it.type)} · ${AcousticInput.label(it)}" }
            input.adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,names).apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            input.setSelection(choices.indexOf(previous).coerceAtLeast(0))
        }
        updateInputs()
        audioManager=a.getSystemService(android.media.AudioManager::class.java)
        deviceCallback=object:android.media.AudioDeviceCallback() {
            override fun onAudioDevicesAdded(devices:Array<out android.media.AudioDeviceInfo>) { updateInputs() }
            override fun onAudioDevicesRemoved(devices:Array<out android.media.AudioDeviceInfo>) { updateInputs() }
        }
        runCatching { audioManager?.registerAudioDeviceCallback(deviceCallback,handler) }
        val fallback=androidx.appcompat.widget.SwitchCompat(a).apply {
            text="Permitir respaldo al teléfono en automático";minHeight=dp(48);isChecked=AcousticInput.fallback(a);p.addView(this)
        }
        button("Guardar entrada") {
            try { AcousticInput.save(a,choices[input.selectedItemPosition],fallback.isChecked)
                Toast.makeText(a,"Entrada guardada para la próxima sesión",Toast.LENGTH_SHORT).show()
            } catch(e:Exception) { Toast.makeText(a,"Entrada no disponible",Toast.LENGTH_LONG).show() }
        }
        button("Permiso de auriculares Bluetooth") {
            if(android.os.Build.VERSION.SDK_INT>=31 && !AcousticInput.btAllowed(a))
                a.requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT),242)
            else Toast.makeText(a,"Permiso disponible",Toast.LENGTH_SHORT).show()
        }
        button("Condiciones de actividad vocal") {
            val timing=VoiceActivity.timing(a)
            val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),dp(8)) }
            fun field(title:String,v:Long):EditText {
                box.addView(TextView(a).apply { text=title })
                return EditText(a).apply { inputType=android.text.InputType.TYPE_CLASS_NUMBER;setText(v.toString());box.addView(this) }
            }
            val on=field("Inicio sostenido (ms)",timing.onsetMs)
            val off=field("Fin tras silencio estimado (ms)",timing.offsetMs)
            val dialog=AlertDialog.Builder(a).setTitle("Actividad vocal").setView(box).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
            dialog.setOnShowListener { dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try { VoiceActivity.saveTiming(a,on.text.toString().toLong(),off.text.toString().toLong());dialog.dismiss() }
                catch(e:Exception) { off.error="Inicio 100–2000 ms; fin 300–5000 ms" }
            } };dialog.show()
        }
        val status=label("Estado")
        val meter=label("Nivel")
        val diagnostic=label("Últimas transiciones")
        label("Duración máxima de captura")
        val seconds=listOf(60L,300L,900L,1800L,3600L)
        val duration=Spinner(a).apply {
            contentDescription="Duración de sesión acústica";minimumHeight=dp(48)
            adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,listOf("1 min","5 min","15 min","30 min","60 min")).apply { setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            setSelection(2);p.addView(this)
        }
        button("Permisos de la sesión") {
            val missing=buildList {
                if(a.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=android.content.pm.PackageManager.PERMISSION_GRANTED) add(Manifest.permission.RECORD_AUDIO)
                if(android.os.Build.VERSION.SDK_INT>=33 && a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) add(Manifest.permission.POST_NOTIFICATIONS)
            }
            if(missing.isEmpty()) Toast.makeText(a,"Permisos concedidos",Toast.LENGTH_SHORT).show()
            else AlertDialog.Builder(a).setTitle("Permisos locales")
                .setMessage("El micrófono analiza niveles durante una sesión visible. Las notificaciones permiten detenerla.")
                .setPositiveButton("Solicitar") { _,_-> a.requestPermissions(missing.toTypedArray(),241) }
                .setNegativeButton("Cancelar",null).show()
        }
        button("Iniciar sesión acústica") {
            if(!AcousticSessionService.allowed(a)) Toast.makeText(a,"Concedé los permisos primero",Toast.LENGTH_LONG).show()
            else AlertDialog.Builder(a).setTitle("Activar micrófono temporalmente")
                .setMessage("Se analizará audio en el teléfono mientras dure la sesión. Podés detenerla desde aquí o desde la notificación.")
                .setPositiveButton("Iniciar") { _,_->
                    try { AcousticSessionService.startVisible(a,seconds[duration.selectedItemPosition]) }
                    catch(e:Exception) { Toast.makeText(a,e.message ?: "Android bloqueó la sesión",Toast.LENGTH_LONG).show() }
                }.setNegativeButton("Cancelar",null).show()
        }
        button("Detener sesión acústica") { AcousticSessionService.stop(a) }
        label("Configurá los umbrales y avisos en Configuración > Funciones y eventos. Las reglas nuevas no activan el micrófono.")
        val task=object:Runnable {
            override fun run() {
                status.text="Estado · ${AcousticSessionService.state}\nEntrada · ${AcousticInput.routedName ?: "sin confirmar"} ${AcousticInput.routedType ?: ""}"
                meter.text="Nivel · ${AcousticInput.dbfs?.let { String.format(java.util.Locale.getDefault(),"%.1f dBFS",it) } ?: "sin señal"}\n${AcousticInput.voiceState}"
                val d=VoiceActivity.diagnostic(a)
                fun time(v:Long)=if(v>0) java.text.DateFormat.getTimeInstance().format(java.util.Date(v)) else "—"
                fun line(k:String):String {
                    val j=d.getJSONObject(k)
                    return "${time(j.optLong("measuredAt"))} · ${j.optString("dbfs")} dBFS · ACK ${time(j.optLong("cloudAckAt"))}"
                }
                diagnostic.text="Inicio · ${line("start")}\nFin · ${line("end")}\nCola total · ${d.optLong("pending")} · ACK confirma nube"
                handler.postDelayed(this,1000)
            }
        }
        refresh=task;handler.post(task)
    }
}
