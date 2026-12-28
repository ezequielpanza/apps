package com.chezteam.devicelink

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.view.View
import android.widget.*
import androidx.appcompat.widget.SwitchCompat
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId

/** Local consent and Android permissions remain controlled on the device. */
class SettingsPanels(private val a: SettingsActivity) {
    private fun dp(v:Int)=(v*a.resources.displayMetrics.density).toInt()
    private fun label(parent:LinearLayout,text:String,size:Float=14f) {
        parent.addView(TextView(a).apply { this.text=text;textSize=size;setTextColor(a.getColor(R.color.dl_text));setPadding(0,dp(6),0,dp(6)) })
    }
    private fun button(parent:LinearLayout,text:String,action:()->Unit) {
        parent.addView(Button(a).apply { this.text=text;minHeight=dp(48);setOnClickListener { action() } })
    }
    private fun toggle(parent:LinearLayout,text:String,value:Boolean,change:(Boolean)->Unit) {
        parent.addView(SwitchCompat(a).apply {
            this.text=text;minHeight=dp(48);isChecked=value;setOnCheckedChangeListener { _,v -> change(v) }
        })
    }
    fun control() {
        val p=a.findViewById<LinearLayout>(R.id.control_panel);p.removeAllViews()
        label(p,"Funciones autorizadas en este teléfono",18f)
        for(f in AndroidControl.features) {
            val card=LinearLayout(a).apply {
                orientation=LinearLayout.VERTICAL;setPadding(dp(12),dp(8),dp(12),dp(12));setBackgroundResource(R.drawable.dl_row)
            }
            p.addView(card,LinearLayout.LayoutParams(-1,-2).apply { bottomMargin=dp(8) })
            toggle(card,f.title,AndroidControl.enabled(a,f.key)) { value ->
                if(value && f.key=="apps") {
                    AlertDialog.Builder(a).setTitle("Autorizar apertura de aplicaciones")
                        .setMessage("Elegí las aplicaciones permitidas en este teléfono.")
                        .setPositiveButton("Elegir") { _,_-> AndroidControl.enable(a,f.key,true);chooseApps();control() }
                        .setNegativeButton("Cancelar") { _,_-> control() }.setOnCancelListener { control() }.show()
                } else AndroidControl.enable(a,f.key,value)
            }
            label(card,f.explanation)
            val permission=when(f.key) {
                "alarm","timer" -> Manifest.permission.SET_ALARM
                "volume" -> Manifest.permission.MODIFY_AUDIO_SETTINGS
                else -> null
            }
            if(permission!=null) {
                val granted=a.checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED
                label(card,if(granted) "Permiso normal de Android · concedido" else "Permiso de Android · no concedido")
                if(!granted) button(card,"Abrir ajustes de la aplicación") {
                    a.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+a.packageName)))
                }
            }
            if(f.key=="apps") button(card,"Elegir aplicaciones permitidas") { chooseApps() }
        }
        toggle(p,"Permitir ajustes y seguimiento por MCP",RemoteSettings.allowed(a)) { RemoteSettings.setAllowed(a,it) }
        label(p,"Autoriza cambios de ajustes y control de rutas desde el dispositivo vinculado. Los permisos y la lista de aplicaciones siempre se eligen aquí.")
    }
    private fun chooseApps() {
        val apps=AndroidControl.launchable(a).filter { it.first!=a.packageName }
        val selected=AndroidControl.allowed(a).toMutableSet()
        AlertDialog.Builder(a).setTitle("Aplicaciones permitidas")
            .setMultiChoiceItems(apps.map { it.second }.toTypedArray(),apps.map { it.first in selected }.toBooleanArray()) { _,i,on ->
                if(on) selected.add(apps[i].first) else selected.remove(apps[i].first)
            }.setPositiveButton("Guardar") { _,_-> AndroidControl.setAllowed(a,selected) }.setNegativeButton("Cancelar",null).show()
    }
    private fun <T> choose(title:String, items:List<T>, describe:(T)->String, selected:T, action:(T)->Unit) {
        AlertDialog.Builder(a).setTitle(title).setSingleChoiceItems(items.map(describe).toTypedArray(),items.indexOf(selected)) { d,i ->
            action(items[i]);d.dismiss();routes()
        }.setNegativeButton("Cancelar",null).show()
    }
    private fun input(title:String, initial:String, action:(String)->Unit) {
        val field=EditText(a).apply { setText(initial);setSelectAllOnFocus(true) }
        val dialog=AlertDialog.Builder(a).setTitle(title).setView(field).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
        dialog.setOnShowListener { dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try { action(field.text.toString());dialog.dismiss();routes() }
            catch(e:Exception) { field.error=e.message ?: "Valor inválido" }
        } };dialog.show()
    }
    private fun safe(action:()->Unit) {
        try { action();routes() } catch(e:Exception) { Toast.makeText(a,e.message ?: "No se pudo completar",Toast.LENGTH_LONG).show() }
    }
    private var duration:Long
        get()=RouteTracker.durationMinutes(a)
        set(value) { RouteTracker.saveDuration(a,value,null) }
    private var deadline:Long?
        get()=RouteTracker.deadline(a)
        set(value) { RouteTracker.saveDuration(a,duration,value) }
    private val routeLabels=mutableMapOf<String,TextView>()
    private var routeStates=""
    fun refreshRoutes() {
        val items=RouteTracker.routes(a)
        val state=items.joinToString { it.id+it.state }
        if(state!=routeStates) { routes();return }
        for(r in items) routeLabels[r.id]?.text=routeSummary(r)
    }
    private fun routeSummary(r:RouteTracker.Route):String {
        val (count,ack)=RouteTracker.stats(a,r.id)
        return "${r.id.take(8)} · ${r.state} · ${Instant.ofEpochMilli(r.started)}\nPuntos $count · pendientes ${count-ack} · confirmados $ack\nEvento: ${RouteTracker.eventState(a,r.id)}"
    }
    fun routes() {
        routeLabels.clear()
        routeStates=RouteTracker.routes(a).joinToString { it.id+it.state }
        val p=a.findViewById<LinearLayout>(R.id.route_panel);p.removeAllViews()
        val o=RouteTracker.options(a)
        fun save(v:RouteTracker.Options) { RouteTracker.saveOptions(a,v) }
        label(p,"Seguimiento local · "+(RouteTracker.active(a)?.state ?: "inactivo"),18f)
        label(p,"Ambos usa tiempo O distancia. La distancia es desplazamiento entre puntos válidos, con margen de precisión.")
        button(p,"Modo · "+o.mode) { choose("Modo",listOf("time","distance","both"),{ when(it) {"time"->"Tiempo";"distance"->"Distancia";else->"Ambos"} },o.mode) { save(o.copy(mode=it)) } }
        button(p,"Intervalo · ${o.seconds} s") {
            choose("Tiempo",listOf(60L,300L,600L,1800L,0L),{if(it==0L) "Personalizado" else "${it/60} min"},o.seconds) {
                if(it==0L) input("Segundos (60–86400)",o.seconds.toString()) { s -> save(o.copy(seconds=s.toLong())) } else save(o.copy(seconds=it))
            }
        }
        button(p,"Distancia · ${o.meters.toInt()} m") {
            choose("Distancia",listOf(100.0,500.0,1000.0,5000.0,0.0),{if(it==0.0) "Personalizada" else "${it.toInt()} m"},o.meters) {
                if(it==0.0) input("Metros (100–100000)",o.meters.toString()) { s -> save(o.copy(meters=s.toDouble())) } else save(o.copy(meters=it))
            }
        }
        button(p,"Entrega · "+o.policy) {
            choose("Entrega",listOf("local","query","auto"),{when(it) {"local"->"Solo local";"query"->"A pedido de MCP";else->"Automática por WSS"}},o.policy) { save(o.copy(policy=it)) }
        }
        toggle(p,"Evento por lote en ChatGPT",o.notify) { save(o.copy(notify=it)) }
        label(p,"Solo al enviar a nube. Máximo un evento cada 15 min por ruta. Requiere una suscripción de Work.")
        button(p,deadline?.let { "Límite · "+Instant.ofEpochMilli(it) } ?: "Duración · $duration min") {
            choose("Duración",listOf(15L,60L,240L,1440L,0L,-1L),{ when(it) {0L->"Personalizada";-1L->"Fecha y hora local";else->"$it min"} },duration) {
                when(it) {
                    0L -> input("Minutos (1–10080)",duration.toString()) { s -> val n=s.toLong();require(n in 1..10080);duration=n;deadline=null }
                    -1L -> input("Fecha local AAAA-MM-DDTHH:mm","") { s ->
                        val t=LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
                        require(t>System.currentTimeMillis() && t-System.currentTimeMillis()<=604800000);deadline=t
                    }
                    else -> {duration=it;deadline=null}
                }
            }
        }
        val active=RouteTracker.active(a)
        if(active==null) button(p,"Iniciar seguimiento") { safe { RouteTracker.start(a,o,deadline ?: (System.currentTimeMillis()+duration*60000)) } }
        for(r in RouteTracker.routes(a)) {
            val summary=TextView(a).apply {
                text=routeSummary(r);textSize=16f;setTextColor(a.getColor(R.color.dl_text))
                setPadding(0,dp(6),0,dp(6))
            }
            p.addView(summary);routeLabels[r.id]=summary
            RouteTracker.points(a,r.id).lastOrNull()?.let { label(p,"Último punto · ${Instant.ofEpochMilli(it.measured)} · ${it.lat}, ${it.lon} · ±${it.accuracy.toInt()} m") }
            if(r.state=="active") button(p,"Pausar") { safe { RouteTracker.change(a,r.id,"paused") } }
            if(r.state=="paused") button(p,"Reanudar") { safe { RouteTracker.change(a,r.id,"active") } }
            if(r.state!="ended") button(p,"Finalizar") { safe { RouteTracker.change(a,r.id,"ended") } }
            if(r.options.policy!="local") button(p,"Sincronizar puntos") { safe { RouteTracker.requestSync(a,r.id) } }
            button(p,"Exportar CSV") { a.exportRoute(r.id) }
            if(r.state=="ended") button(p,"Borrar copia local") {
                AlertDialog.Builder(a).setTitle("Borrar ruta local")
                    .setMessage("Se borrarán también los puntos pendientes de esta ruta. Esta acción es irreversible.")
                    .setPositiveButton("Borrar") { _,_-> safe { RouteTracker.delete(a,r.id) } }.setNegativeButton("Cancelar",null).show()
            }
        }
        val perHour=3600.0/o.seconds
        val last=RouteTracker.active(a)?.let { RouteTracker.points(a,it.id).lastOrNull() }
        val bytes=last?.json()?.toString()?.toByteArray(Charsets.UTF_8)?.size
        label(p,if(o.mode=="time") "Estimación: %.1f puntos/h con señal disponible.".format(java.util.Locale.getDefault(),perHour)
            else "Estimación: depende del movimiento y la precisión.")
        if(bytes!=null) label(p,"Último punto serializado: $bytes bytes. Excluye lote, ACK, TLS y red.")
        label(p,"GPS se activa solo durante el seguimiento. El consumo de batería depende del dispositivo y no se ha medido.")
        label(p,"Copia local sin vencimiento automático. Nube: 30 días desde recepción, con limpieza al consultar o recibir puntos. Los pendientes se conservan hasta confirmar o borrar explícitamente.")
    }
}
