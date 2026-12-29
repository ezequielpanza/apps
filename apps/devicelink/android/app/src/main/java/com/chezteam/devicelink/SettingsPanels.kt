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
    private val expandedRoutes=mutableSetOf<String>()
    private val distanceCache=mutableMapOf<String,Pair<Long,Double?>>()
    private var routeStates=""
    private fun localDate(ms:Long):String = java.time.format.DateTimeFormatter
        .ofLocalizedDateTime(java.time.format.FormatStyle.SHORT)
        .withLocale(java.util.Locale.getDefault()).withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(ms))
    private fun elapsed(ms:Long):String {
        val minutes=(ms.coerceAtLeast(0)/60000)
        return if(minutes==0L) "<1 min" else if(minutes<60) "${minutes} min" else "${minutes/60} h ${minutes%60} min"
    }
    private fun distance(r:RouteTracker.Route,count:Long):String {
        val cached=distanceCache[r.id]
        val value=if(cached?.first==count) cached.second else RouteTracker.sampledDistance(a,r).also {
            distanceCache[r.id]=count to it
        }
        return value?.let { if(it>=1000) String.format(java.util.Locale.getDefault(),"≈ %.1f km",it/1000)
            else String.format(java.util.Locale.getDefault(),"≈ %.0f m",it) } ?: "dist. no disponible"
    }
    private fun routeSummary(r:RouteTracker.Route):String {
        val (count,ack)=RouteTracker.stats(a,r.id)
        val sync=if(r.options.policy=="local") "local" else "$ack/$count nube"
        val duration=when {
            r.state=="active" -> elapsed(System.currentTimeMillis()-r.started)
            r.endedAt>r.started -> elapsed(r.endedAt-r.started)
            else -> "dur. no disponible"
        }
        return "${localDate(r.started)} · $duration · ${distance(r,count)} · $count pts · $sync"
    }
    private fun historySummary(r:RouteTracker.Route):String {
        val (count,ack)=RouteTracker.stats(a,r.id)
        val date=java.time.format.DateTimeFormatter.ofPattern("dd/MM HH:mm",java.util.Locale.getDefault())
            .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(r.started))
        val mins=if(r.endedAt>r.started) (r.endedAt-r.started)/60000 else -1
        val duration=when { mins<0 -> "s/d";mins==0L -> "<1m";mins<60 -> "${mins}m";else -> "${mins/60}h${if(mins%60==0L) "" else (mins%60).toString().padStart(2,'0')}" }
        val km=distance(r,count).replace("dist. no disponible","s/d").replace(" ","")
        val sync=when { r.options.policy=="local" -> "local";ack==count && count>0 -> "✓";else -> "↑${count-ack}" }
        return "$date · $duration · $km · ${count}p · $sync"
    }
    fun refreshRoutes() {
        val items=RouteTracker.routes(a)
        val state=items.joinToString { it.id+it.state }
        if(state!=routeStates) { routes();return }
        for(r in items) routeLabels[r.id]?.let { view ->
            val value=if(r.state=="ended") historySummary(r) else routeSummary(r)
            if(view.text.toString()!=value) {
                view.text=value
                if(r.state=="ended") view.contentDescription=routeSummary(r)+" · Abrir detalle"
            }
        }
    }
    private fun icon(parent:LinearLayout,drawable:Int,description:String,action:()->Unit) {
        parent.addView(ImageButton(a).apply {
            setImageResource(drawable);contentDescription=description
            tooltipText=description
            setColorFilter(a.getColor(R.color.dl_text))
            val attrs=a.obtainStyledAttributes(intArrayOf(android.R.attr.selectableItemBackgroundBorderless))
            background=attrs.getDrawable(0);attrs.recycle()
            setPadding(dp(12),dp(12),dp(12),dp(12))
            setOnClickListener { action() }
        },LinearLayout.LayoutParams(dp(48),dp(48)))
    }
    private fun deleteRoute(r:RouteTracker.Route) {
        val (count,ack)=RouteTracker.stats(a,r.id)
        if(r.options.policy!="local" && count>ack) {
            AlertDialog.Builder(a).setTitle("Hay puntos pendientes")
                .setMessage("Sincronizá o exportá la ruta antes de borrar la copia local. Los puntos pendientes se conservan.")
                .setPositiveButton("Cerrar",null).show()
            return
        }
        AlertDialog.Builder(a).setTitle("Borrar copia local")
            .setMessage("Se borrará esta ruta del teléfono. La copia de la nube, si existe, se conserva.")
            .setPositiveButton("Borrar") { _,_-> safe { RouteTracker.delete(a,r.id) } }
            .setNegativeButton("Cancelar",null).show()
    }
    private fun routeCard(parent:LinearLayout):LinearLayout {
        val card=LinearLayout(a).apply {
            orientation=LinearLayout.VERTICAL;setPadding(dp(12),dp(8),dp(12),dp(8))
            setBackgroundResource(R.drawable.dl_row)
        }
        parent.addView(card,LinearLayout.LayoutParams(-1,-2).apply { bottomMargin=dp(8) })
        return card
    }
    private fun actions(parent:LinearLayout,r:RouteTracker.Route,history:Boolean) {
        val row=LinearLayout(a).apply { orientation=LinearLayout.HORIZONTAL;gravity=android.view.Gravity.CENTER_VERTICAL }
        parent.addView(row)
        if(!history) {
            if(r.state=="active") icon(row,R.drawable.trip_pause,"Pausar viaje") { safe { RouteTracker.change(a,r.id,"paused") } }
            if(r.state=="paused") icon(row,R.drawable.trip_play,"Reanudar viaje") { safe { RouteTracker.change(a,r.id,"active") } }
            icon(row,R.drawable.trip_stop,"Finalizar viaje") { safe { RouteTracker.change(a,r.id,"ended") } }
        }
        if(r.options.policy!="local") icon(row,R.drawable.trip_sync,"Sincronizar puntos") { safe { RouteTracker.requestSync(a,r.id) } }
        icon(row,R.drawable.trip_export,"Exportar CSV") { a.exportRoute(r.id) }
        if(history) icon(row,R.drawable.trip_delete,"Borrar copia local") { deleteRoute(r) }
    }
    fun routes() {
        routeLabels.clear()
        routeStates=RouteTracker.routes(a).joinToString { it.id+it.state }
        val p=a.findViewById<LinearLayout>(R.id.route_panel);p.removeAllViews()
        val o=RouteTracker.options(a)
        val endMode=TripAutomation.endMode(a)
        fun endLabel(m:String)=when(m) { "duration"->"Duración o fecha"; "manual"->"Solo al pulsar Finalizar"; else->"Detención sostenida" }
        val all=RouteTracker.routes(a)
        label(p,"Viaje activo",18f)
        val live=all.filter { it.state!="ended" }
        if(live.isEmpty()) label(p,if(TripAutomation.armed(a)) "Sin viaje · automático armado" else "Sin viaje activo")
        for(r in live) {
            val card=routeCard(p)
            label(card,if(r.state=="active") "En curso" else "En pausa",18f)
            val summary=TextView(a).apply { text=routeSummary(r);textSize=16f;setTextColor(a.getColor(R.color.dl_text)) }
            card.addView(summary);routeLabels[r.id]=summary
            RouteTracker.lastPoint(a,r.id)?.let { label(card,"Último punto · ${localDate(it.measured)} · ±${it.accuracy.toInt()} m") }
            label(card,"Cierre · "+endLabel(r.endMode))
            actions(card,r,false)
        }
        label(p,"Inicio de la ruta",18f)
        if(live.isEmpty()) button(p,"Ahora · iniciar un viaje") { safe {
            val limit=if(endMode=="duration") deadline ?: (System.currentTimeMillis()+duration*60000) else Long.MAX_VALUE
            RouteTracker.start(a,o,limit,endMode=endMode)
        } }
        else label(p,"Hay un viaje abierto. Finalizalo para iniciar otro.")
        fun conditionRow(title:String,checked:Boolean,change:(Boolean)->Unit,settings:()->Unit) {
            val row=LinearLayout(a).apply { orientation=LinearLayout.HORIZONTAL;gravity=android.view.Gravity.CENTER_VERTICAL }
            p.addView(row)
            val sw=SwitchCompat(a).apply {
                text=title;minHeight=dp(48);isChecked=checked
                setOnCheckedChangeListener { _,v -> change(v) }
            }
            row.addView(sw,LinearLayout.LayoutParams(0,-2,1f))
            icon(row,R.drawable.ic_settings,"Condiciones de $title") { settings() }
        }
        val cfg=TripAutomation.config(a)
        fun editCondition(start:Boolean) {
            val title=if(start) "Inicio automático" else "Fin por detención"
            val speed=if(start) cfg.startKmh else cfg.stopKmh
            val seconds=if(start) cfg.startSeconds else cfg.stopSeconds
            AlertDialog.Builder(a).setTitle(title)
                .setItems(arrayOf("Velocidad · ${speed} km/h","Tiempo · ${seconds} s")) { _,i ->
                    if(i==0) input("Velocidad · km/h",speed.toString()) { v ->
                        val old=TripAutomation.config(a)
                        TripAutomation.saveConfig(a,if(start) old.copy(startKmh=v.toDouble()) else old.copy(stopKmh=v.toDouble()))
                    } else input("Tiempo · segundos",seconds.toString()) { v ->
                        val old=TripAutomation.config(a)
                        TripAutomation.saveConfig(a,if(start) old.copy(startSeconds=v.toLong()) else old.copy(stopSeconds=v.toLong()))
                    }
                }.setNegativeButton("Cerrar",null).show()
        }
        conditionRow("Automático · iniciar viajes",TripAutomation.armed(a),{ on ->
            if(on) {
                AlertDialog.Builder(a).setTitle("Armar inicio automático")
                    .setMessage("Iniciará viajes por movimiento y terminará por detención. Quedará armado para el siguiente. Usa GPS y puede continuar sin conexión.")
                    .setPositiveButton("Armar") { _,_ ->
                        try { TripAutomation.setArmedLocally(a,true) }
                        catch(e:Exception) { Toast.makeText(a,e.message,Toast.LENGTH_LONG).show() }
                        routes()
                    }.setNegativeButton("Cancelar") { _,_-> routes() }.setOnCancelListener { routes() }.show()
            } else { TripAutomation.setArmedLocally(a,false);routes() }
        },{ editCondition(true) })
        label(p,"Inicio · >${cfg.startKmh} km/h durante ${cfg.startSeconds} s. Requiere activación local.")
        label(p,"Fin del viaje",18f)
        val current=RouteTracker.active(a)
        if(current!=null) button(p,"Ahora · finalizar viaje") { safe { RouteTracker.change(a,current.id,"ended") } }
        else label(p,"Ahora · disponible durante un viaje")
        if(current?.autoStarted==true) {
            label(p,"Viaje automático · finaliza por detención sostenida.")
            icon(LinearLayout(a).also { p.addView(it) },R.drawable.ic_settings,"Condiciones de Fin automático") { editCondition(false) }
        } else conditionRow("Automático · fin por detención", (current?.endMode ?: endMode)=="stop", { on ->
            safe { RouteTracker.setManualEnding(a,if(on) "stop" else "manual") }
        },{ editCondition(false) })
        label(p,"Fin compartido · <${cfg.stopKmh} km/h durante ${cfg.stopSeconds} s.")
        label(p,"Historial de viajes",18f)
        val history=all.filter { it.state=="ended" }
        if(history.isEmpty()) label(p,"Todavía no hay viajes terminados.")
        for(r in history) {
            val card=routeCard(p)
            val row=LinearLayout(a).apply { orientation=LinearLayout.HORIZONTAL;gravity=android.view.Gravity.CENTER_VERTICAL }
            card.addView(row)
            val summary=TextView(a).apply {
                text=historySummary(r);textSize=14f;setTextColor(a.getColor(R.color.dl_text))
                isSingleLine=true;ellipsize=android.text.TextUtils.TruncateAt.END
                contentDescription=routeSummary(r)+" · Abrir detalle"
                minHeight=dp(48);gravity=android.view.Gravity.CENTER_VERTICAL
                setOnClickListener { if(!expandedRoutes.add(r.id)) expandedRoutes.remove(r.id);routes() }
            }
            row.addView(summary,LinearLayout.LayoutParams(0,-2,1f));routeLabels[r.id]=summary
            icon(row,R.drawable.trip_detail,if(r.id in expandedRoutes) "Ocultar detalle" else "Ver detalle") {
                if(!expandedRoutes.add(r.id)) expandedRoutes.remove(r.id);routes()
            }
            if(r.id in expandedRoutes) {
                label(card,"Inicio · ${localDate(r.started)}")
                if(r.endedAt>0) label(card,"Fin · ${localDate(r.endedAt)}")
                val (count,ack)=RouteTracker.stats(a,r.id)
                label(card,"Puntos · $count · pendientes ${count-ack} · confirmados $ack")
                label(card,"Duración · "+if(r.endedAt>r.started) elapsed(r.endedAt-r.started) else "No disponible en esta versión anterior")
                label(card,"Distancia entre muestras · "+distance(r,count)+". Suma segmentos rectos; se omite si hay huecos.")
                actions(card,r,true)
            }
        }
        label(p,"Configuración del seguimiento",18f)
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
        label(p,"Cierre avanzado · próximos viajes manuales",18f)
        button(p,"Cierre avanzado · "+endLabel(endMode)) {
            AlertDialog.Builder(a).setTitle("Cierre avanzado del viaje manual").setSingleChoiceItems(
                arrayOf("Duración o fecha","Solo al pulsar Finalizar"),
                listOf("duration","manual").indexOf(endMode)) { d,i ->
                TripAutomation.setEndMode(a,listOf("duration","manual")[i]);d.dismiss();routes()
            }.setNegativeButton("Cancelar",null).show()
        }
        if(endMode=="duration") button(p,deadline?.let { "Límite · "+localDate(it) } ?: "Duración · $duration min") {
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
        label(p,"Sin GPS válido no se infiere una parada. Los cambios reinician la cuenta de detención.")
        current?.takeIf { it.endMode=="stop" }?.let { label(p,TripAutomation.stopStatus()) }
        label(p,"GPS en ráfagas mientras espera y cada 5 s durante detección o cierre automático. Android puede demorar la ejecución.")
        val perHour=3600.0/o.seconds
        val last=RouteTracker.active(a)?.let { RouteTracker.lastPoint(a,it.id) }
        val bytes=last?.json()?.toString()?.toByteArray(Charsets.UTF_8)?.size
        label(p,if(o.mode=="time") "Estimación: %.1f puntos/h con señal disponible.".format(java.util.Locale.getDefault(),perHour)
            else "Estimación: depende del movimiento y la precisión.")
        if(bytes!=null) label(p,"Último punto serializado: $bytes bytes. Excluye lote, ACK, TLS y red.")
        label(p,"GPS se activa solo durante el seguimiento. El consumo de batería depende del dispositivo y no se ha medido.")
        label(p,"Copia local sin vencimiento automático. Nube: 30 días desde recepción, con limpieza al consultar o recibir puntos. Los pendientes se conservan hasta confirmar o borrar explícitamente.")
    }
}

