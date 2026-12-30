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
    fun detach() { refresh?.let { handler.removeCallbacks(it) };refresh=null }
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
        val status=label("Estado")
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
                status.text="Estado · ${AcousticSessionService.state}"
                handler.postDelayed(this,1000)
            }
        }
        refresh=task;handler.post(task)
    }
}
