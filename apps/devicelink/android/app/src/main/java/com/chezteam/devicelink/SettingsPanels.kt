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
    private fun travelRefresh() {
        LocationFeatures.refresh(a)
        if(LocationFeatures.hasLocalDemand(a)) DeviceLinkService.start(a)
        else if(!ConnectionState.enabled(a)) a.stopService(Intent(a,DeviceLinkService::class.java))
        travel()
    }
    fun travel() {
        val p=a.findViewById<LinearLayout>(R.id.travel_panel);p.removeAllViews()
        button(p,"Eventos · Historial") { eventHistory() }
        label(p,"Notificar a ChatGPT",20f)
        label(p,"Cada aviso requiere una suscripción de eventos en ChatGPT. El ACK de nube confirma almacenamiento, no un mensaje en el chat.")
        label(p,"Pendientes de envío · ${TravelEvents.pending(a)}")
        button(p,"Reglas existentes de ubicación y temporizadores") { legacyRules() }
        var audioGroup=false;var acousticGroup=false
        for(k in TravelEvents.kinds) {
            if(k.key in AudioEnvironment.volumeKeys && !audioGroup) { label(p,"Audio del teléfono",19f);audioGroup=true }
            if(k.key in AudioEnvironment.acousticKeys && !acousticGroup) { label(p,"Ambiente y conversación",19f);label(p,"Requiere iniciar una sesión acústica local en Voz y conversación. La actividad vocal es estimada.");acousticGroup=true }
            val card=routeCard(p)
            val row=LinearLayout(a).apply { orientation=LinearLayout.HORIZONTAL;gravity=android.view.Gravity.CENTER_VERTICAL }
            card.addView(row)
            val available=TravelEvents.sensorAvailable(a,k) &&
                (!DeviceSignals.keys.contains(k.key) || DeviceSignals.available(a,k.key) && DeviceSignals.permitted(a,k.key)) &&
                (!k.gps || LocationFeatures.permission(a))
            val sw=SwitchCompat(a).apply {
                text=k.title;minHeight=dp(48);isChecked=TravelEvents.cloudEnabled(a,k.key)
                isEnabled=available || isChecked
                setOnCheckedChangeListener { _,on ->
                    if(on) {
                        AlertDialog.Builder(a).setTitle("Notificar · ${k.title}")
                            .setMessage("Se enviarán eventos a la nube para suscripciones autorizadas. Los sensores necesarios pueden consumir batería.")
                            .setPositiveButton("Activar") { _,_-> TravelEvents.setEnabled(a,k.key,true);travelRefresh() }
                            .setNegativeButton("Cancelar") { _,_-> travel() }.setOnCancelListener { travel() }.show()
                    } else { TravelEvents.setEnabled(a,k.key,false);travelRefresh() }
                }
            }
            row.addView(sw,LinearLayout.LayoutParams(0,-2,1f))
            icon(row,R.drawable.ic_settings,"Configurar ${k.title}") {
                when(k.key) {
                    "trip_started","trip_ended" -> AlertDialog.Builder(a).setTitle(k.title)
                        .setMessage("Usa las condiciones de inicio y fin de Seguimiento de ruta.")
                        .setPositiveButton("Abrir seguimiento") { _,_-> a.openRoutes() }.setNegativeButton("Cerrar",null).show()
                    "connection_lost","connection_restored" -> editLink(k)
                    "charger","connectivity" -> editEdge(k)
                    in DeviceSignals.keys -> editSignal(k)
                    in AudioEnvironment.keys -> editAudio(k)
                    else -> {
                        val rules=TravelEvents.rules(a).filter { it.optString("kind")==k.key && !PoiStore.managed(a,it.optString("id")) }
                        val names=rules.map { r -> "${r.optString("comparison")} · ${r.optDouble("threshold")} ${k.unit}" }+"Agregar regla"
                        AlertDialog.Builder(a).setTitle(k.title).setItems(names.toTypedArray()) { _,i ->
                            editTravelRule(k,if(i<rules.size) rules[i] else TravelEvents.defaultRule(k.key))
                        }.setNegativeButton("Cerrar",null).show()
                    }
                }
            }
            button(card,"Acciones · voz y ChatGPT") { EventActionEditor.show(a,k.key) { travelRefresh() } }
            if(k.key in DeviceSignals.keys) {
                val perm=DeviceSignals.permissionFor(k.key)
                if(!DeviceSignals.available(a,k.key)) label(card,"Hardware compatible no disponible.")
                else if(perm!=null && !DeviceSignals.permitted(a,k.key)) {
                    label(card,"Requiere permiso de Android.")
                    button(card,"Conceder permiso localmente") { a.requestPermissions(arrayOf(perm),203) }
                }
                if(k.key=="audio_output") label(card,"Detecta salidas disponibles. Android no siempre revela la salida activa.")
                if(k.key=="activity_change") label(card,"Detecta reposo o movimiento si hay sensores compatibles. No identifica vehículo, carrera o caminata.")
            } else if(!TravelEvents.sensorAvailable(a,k)) label(card,"Sensor ambiental o de movimiento no disponible.")
            else if(k.gps && !LocationFeatures.permission(a)) label(card,"Requiere permiso de ubicación precisa en GPS y sensores.")
        }
    }
    private fun eventHistory() {
        val kinds=listOf("Todos")+TravelEvents.kinds.map { it.title }
        var selected=0
        fun showList() {
            val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(16),dp(8),dp(16),dp(8)) }
            val filter=Spinner(a).apply {
                adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,kinds)
                setSelection(selected);box.addView(this)
            }
            val rows=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;box.addView(this) }
            var cursor:Long?=null
            fun load(reset:Boolean) {
                if(reset) { rows.removeAllViews();cursor=null }
                val key=TravelEvents.kinds.getOrNull(selected-1)?.key
                val page=TravelEvents.history(a,key,cursor,50)
                for(e in page) {
                    val date=java.text.DateFormat.getDateTimeInstance().format(java.util.Date(e.getLong("measuredAt")))
                    val title=TravelEvents.kinds.firstOrNull { it.key==e.optString("kind") }?.title ?: e.optString("kind")
                    label(rows,"$date · $title · ${e.optString("delivery")}")
                }
                cursor=page.lastOrNull()?.optLong("cursor")
                if(page.isEmpty() && reset) label(rows,"Sin eventos registrados")
            }
            load(true)
            filter.onItemSelectedListener=object:AdapterView.OnItemSelectedListener {
                override fun onNothingSelected(parent:AdapterView<*>?) {}
                override fun onItemSelected(parent:AdapterView<*>?,view:View?,position:Int,id:Long) {
                    if(selected!=position) { selected=position;load(true) }
                }
            }
            button(box,"Cargar anteriores") { if(cursor!=null) load(false) }
            button(box,"Ajustes de historial") {
                val days=EditText(a).apply { inputType=android.text.InputType.TYPE_CLASS_NUMBER;setText(EventHistory.days(a).toString());hint="Días (1 a 90)" }
                val sync=SwitchCompat(a).apply { text="Sincronizar también eventos locales futuros";isChecked=EventHistory.sync(a);minHeight=dp(48) }
                val fields=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;addView(days);addView(sync) }
                AlertDialog.Builder(a).setTitle("Retención e historial").setView(fields)
                    .setMessage("La sincronización comparte metadatos de eventos locales. No activa notificaciones de ChatGPT.")
                    .setNegativeButton("Cancelar",null).setPositiveButton("Guardar") { _,_->
                        val n=days.text.toString().toIntOrNull()
                        if(n!=null && n in 1..90) {
                            EventHistory.configure(a,n,sync.isChecked);TravelEvents.pruneHistory(a)
                        } else Toast.makeText(a,"Usá entre 1 y 90 días",Toast.LENGTH_LONG).show()
                    }.show()
            }
            button(box,"Borrar historial local") {
                AlertDialog.Builder(a).setMessage("¿Borrar el historial local? La cola de envío y el historial cloud no se borran.")
                    .setNegativeButton("Cancelar",null).setPositiveButton("Borrar") { _,_-> TravelEvents.clearHistory(a);load(true) }.show()
            }
            AlertDialog.Builder(a).setTitle("Eventos · Historial").setView(ScrollView(a).apply { addView(box) })
                .setPositiveButton("Cerrar",null).show()
        }
        showList()
    }
    private fun editAudio(k:TravelEvents.Kind) {
        val old=TravelEvents.rules(a).filter { it.optString("kind")==k.key }
        AlertDialog.Builder(a).setTitle(k.title).setItems((old.map { if(k.key in AudioEnvironment.volumeKeys) it.optString("edge","any") else "${it.optDouble("threshold")} dBFS" }+"Agregar regla").toTypedArray()) { _,i ->
            val r=if(i<old.size) old[i] else TravelEvents.defaultRule(k.key)
            val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),dp(8)) }
            fun field(title:String,value:String):EditText {
                label(box,title)
                return EditText(a).apply { inputType=android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL or android.text.InputType.TYPE_NUMBER_FLAG_SIGNED;setText(value);box.addView(this) }
            }
            val acoustic=k.key in AudioEnvironment.acousticKeys
            val threshold=if(acoustic) field("Umbral (dBFS)",r.optDouble("threshold").toString()) else null
            val hysteresis=if(acoustic) field("Histéresis (dB)",r.optDouble("hysteresis",3.0).toString()) else null
            val duration=if(acoustic) field(if(k.key.startsWith("voice_")) "Duración mínima adicional (s; 1 usa el ajuste vocal)" else "Duración sostenida (s)",r.optLong("durationSeconds",1).toString()) else null
            val edges=listOf("any","level","mute","unmute")
            val edge=if(!acoustic) Spinner(a).apply {
                adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,listOf("Cualquier cambio","Nivel","Silencio","Quitar silencio"))
                setSelection(edges.indexOf(r.optString("edge","any")).coerceAtLeast(0));box.addView(this)
            } else null
            val cooldown=field("Intervalo mínimo entre avisos (s)",r.optLong("cooldownSeconds",60).toString())
            val repeat=SwitchCompat(a).apply { text="Repetir";isChecked=r.optBoolean("repeat",true);minHeight=dp(48);box.addView(this) }
            val dialog=AlertDialog.Builder(a).setTitle(k.title).setView(ScrollView(a).apply { addView(box) }).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
            if(i<old.size) {
                button(box,"Acciones · voz y ChatGPT") { EventActionEditor.show(a,k.key,r.getString("id")) { travelRefresh() } }
                dialog.setNeutralButton("Borrar") { _,_-> AlertDialog.Builder(a).setMessage("¿Borrar esta regla?").setNegativeButton("Cancelar",null)
                    .setPositiveButton("Borrar") { _,_-> TravelEvents.delete(a,r.getString("id"));travelRefresh() }.show() }
            }
            val alert=dialog.create()
            alert.setOnShowListener { alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    val next=org.json.JSONObject(r.toString()).put("cooldownSeconds",cooldown.text.toString().toLong()).put("repeat",repeat.isChecked)
                    if(acoustic) next.put("threshold",threshold!!.text.toString().toDouble()).put("hysteresis",hysteresis!!.text.toString().toDouble()).put("durationSeconds",duration!!.text.toString().toLong())
                    else next.put("edge",edges[edge!!.selectedItemPosition])
                    TravelEvents.save(a,next);alert.dismiss();travelRefresh()
                } catch(e:Exception) { cooldown.error=e.message ?: "Valor inválido" }
            } };alert.show()
        }.setNegativeButton("Cerrar",null).show()
    }
    private fun editSignal(k:TravelEvents.Kind) {
        val old=TravelEvents.rules(a).filter { it.optString("kind")==k.key && !PoiStore.managed(a,it.optString("id")) }
        val names=old.map { if(k.key=="steps") "${it.optLong("threshold")} pasos" else it.optString("edge","any") }+"Agregar regla"
        AlertDialog.Builder(a).setTitle(k.title).setItems(names.toTypedArray()) { _,i ->
            val r=if(i<old.size) old[i] else TravelEvents.defaultRule(k.key)
            val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(12),dp(20),dp(12)) }
            fun number(title:String,value:Long):EditText {
                label(box,title)
                return EditText(a).apply { inputType=android.text.InputType.TYPE_CLASS_NUMBER;setText(value.toString());box.addView(this) }
            }
            val steps=if(k.key=="steps") number("Pasos por aviso",r.optLong("threshold",500)) else null
            val filters=DeviceSignals.filters(k.key).toList()
            val filter=Spinner(a).apply {
                adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,filters.map { when(it) {
                    "any" -> "Todos";"headphones" -> "Auriculares";"car" -> "Coche";"speaker" -> "Altavoz"
                    "other" -> "Otro";"still" -> "Reposo";else -> "Movimiento"
                } })
                setSelection(filters.indexOf(r.optString("edge","any")).coerceAtLeast(0));box.addView(this)
            }
            if(filters.size==1) filter.visibility=View.GONE
            val cooldown=number("Intervalo mínimo entre avisos (s)",r.optLong("cooldownSeconds",60))
            val repeat=SwitchCompat(a).apply { text="Repetir";isChecked=r.optBoolean("repeat",true);minHeight=dp(48);box.addView(this) }
            val exists=i<old.size
            if(exists) button(box,"Acciones · voz y ChatGPT") { EventActionEditor.show(a,k.key,r.getString("id")) { travelRefresh() } }
            val builder=AlertDialog.Builder(a).setTitle(k.title).setView(box).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
            if(exists) builder.setNeutralButton("Borrar") { _,_-> AlertDialog.Builder(a).setMessage("¿Borrar esta regla?")
                .setNegativeButton("Cancelar",null).setPositiveButton("Borrar") { _,_-> TravelEvents.delete(a,r.getString("id"));travelRefresh() }.show() }
            val alert=builder.create()
            alert.setOnShowListener { alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    val next=org.json.JSONObject(r.toString()).put("edge",filters[filter.selectedItemPosition])
                        .put("cooldownSeconds",cooldown.text.toString().toLong()).put("repeat",repeat.isChecked)
                    if(steps!=null) next.put("threshold",steps.text.toString().toLong())
                    TravelEvents.save(a,next);alert.dismiss();travelRefresh()
                } catch(e:Exception) { cooldown.error=e.message ?: "Valor inválido" }
            } };alert.show()
        }.setNegativeButton("Cerrar",null).show()
    }
    private fun editLink(k:TravelEvents.Kind) {
        val old=TravelEvents.rules(a).firstOrNull { it.optString("kind")==k.key && !PoiStore.managed(a,it.optString("id")) }
        val r=old ?: TravelEvents.defaultRule(k.key)
        val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(12),dp(20),dp(12)) }
        label(box,"Se registra un aviso por transición del canal autenticado. No activa el GPS.")
        val fix=SwitchCompat(a).apply { text="Incluir última posición válida y antigüedad";isChecked=r.optBoolean("includeFix",true);box.addView(this) }
        label(box,if(k.key=="connection_restored") "Duración mínima de pérdida (s)" else "La pérdida se registra al detectarse.")
        val seconds=EditText(a).apply {
            inputType=android.text.InputType.TYPE_CLASS_NUMBER
            setText(r.optLong("durationSeconds").toString())
            if(k.key=="connection_restored") box.addView(this)
        }
        val dialog=AlertDialog.Builder(a).setTitle(k.title).setView(box).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
        val alert=dialog.create()
        alert.setOnShowListener { alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try {
                val next=org.json.JSONObject(r.toString()).put("includeFix",fix.isChecked)
                    .put("durationSeconds",if(k.key=="connection_restored") seconds.text.toString().toLong() else 0)
                TravelEvents.save(a,next);alert.dismiss();travelRefresh()
            } catch(e:Exception) { seconds.error=e.message ?: "Valor inválido" }
        } };alert.show()
    }
    private fun editEdge(k:TravelEvents.Kind) {
        val existing=TravelEvents.rules(a).firstOrNull { it.optString("kind")==k.key && !PoiStore.managed(a,it.optString("id")) }
        val r=existing ?: TravelEvents.defaultRule(k.key)
        val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(12),dp(20),dp(12)) }
        label(box,"Se avisa después de una lectura inicial.")
        val options=if(k.key=="charger") listOf("any" to "Ambos cambios","connected" to "Al conectar","disconnected" to "Al desconectar")
            else listOf("any" to "Recuperación y cambios","recovered" to "Al recuperar internet","changed" to "Al cambiar de red")
        val choice=Spinner(a).apply {
            adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,options.map { it.second })
            setSelection(options.indexOfFirst { it.first==r.optString("edge","any") }.coerceAtLeast(0));box.addView(this)
        }
        label(box,"Intervalo mínimo entre avisos (s)")
        val seconds=EditText(a).apply { inputType=android.text.InputType.TYPE_CLASS_NUMBER;setText(r.optLong("cooldownSeconds").toString());box.addView(this) }
        val repeat=SwitchCompat(a).apply { text="Repetir";isChecked=r.optBoolean("repeat");minHeight=dp(48);box.addView(this) }
        val dialog=AlertDialog.Builder(a).setTitle(k.title).setView(box).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
        if(existing!=null) dialog.setNeutralButton("Restablecer") { _,_-> TravelEvents.delete(a,r.getString("id"));travelRefresh() }
        val alert=dialog.create()
        alert.setOnShowListener { alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try {
                TravelEvents.save(a,org.json.JSONObject(r.toString()).put("edge",options[choice.selectedItemPosition].first)
                    .put("cooldownSeconds",seconds.text.toString().toLong()).put("repeat",repeat.isChecked))
                alert.dismiss();travelRefresh()
            } catch(e:Exception) { seconds.error=e.message ?: "Valor inválido" }
        } };alert.show()
    }
    private fun legacyRules() {
        val locations=LocationFeatures.existingRules(a)
        val timers=RecurringTimers.existing(a)
        val all=locations.map { it to "location" }+timers.map { it to "timer" }
        if(all.isEmpty()) {
            AlertDialog.Builder(a).setMessage("No hay reglas anteriores guardadas.").setPositiveButton("Cerrar",null).show();return
        }
        AlertDialog.Builder(a).setTitle("Reglas existentes")
            .setItems(all.map { (r,source) -> if(source=="timer") "Temporizador · ${r.optLong("intervalSeconds")} s"
                else "${r.optString("kind")} · ${r.optString("id").take(12)}" }.toTypedArray()) { _,i ->
                val (r,source)=all[i]
                AlertDialog.Builder(a).setTitle("Regla existente")
                    .setMessage(if(source=="timer") "Intervalo: ${r.optLong("intervalSeconds")} s" else r.toString())
                    .setPositiveButton("Editar") { _,_-> editLegacy(r,source) }
                    .setNegativeButton("Acciones") { _,_->
                        val key=if(source=="timer") "time_alarm" else if(r.optString("kind")=="geofences")
                            if(r.optString("transition")=="exit") "geofence_exit" else "geofence_enter" else "speed_alarm"
                        EventActionEditor.show(a,key,r.getString("id")) { travelRefresh() }
                    }.setNeutralButton("Borrar") { _,_-> AlertDialog.Builder(a).setMessage("¿Borrar esta regla?")
                        .setNegativeButton("Cancelar",null).setPositiveButton("Borrar") { _,_->
                            if(source=="timer") RecurringTimers.remove(a,r.getString("id")) else LocationFeatures.removeExisting(a,r.getString("id"))
                            travelRefresh()
                        }.show() }.show()
            }.setNegativeButton("Cerrar",null).show()
    }
    private fun editLegacy(r:org.json.JSONObject,source:String) {
        val initial=when { source=="timer" -> r.optLong("intervalSeconds").toString()
            r.optString("kind")=="geofences" -> r.optDouble("radiusMeters").toString()
            else -> r.optDouble("thresholdKmh").toString() }
        val field=EditText(a).apply { inputType=android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL;setText(initial) }
        val dialog=AlertDialog.Builder(a).setTitle(if(source=="timer") "Intervalo (s)" else "Umbral o radio").setView(field)
            .setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
        dialog.setOnShowListener { dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try {
                val v=field.text.toString().toDouble()
                if(source=="timer") {
                    require(v==v.toLong().toDouble() && v in 1.0..604800.0)
                    RecurringTimers.update(a,r.getString("id"),v.toLong())
                } else LocationFeatures.updateExisting(a,r.getString("id"),v)
                dialog.dismiss();travelRefresh()
            } catch(e:Exception) { field.error=e.message ?: "Valor inválido" }
        } };dialog.show()
    }
    private fun editTravelRule(k:TravelEvents.Kind,r:org.json.JSONObject) {
        val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),dp(8)) }
        fun field(caption:String,value:String,numeric:Boolean=true):EditText {
            label(box,caption)
            return EditText(a).apply {
                if(numeric) inputType=android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL or android.text.InputType.TYPE_NUMBER_FLAG_SIGNED
                setText(value);box.addView(this)
            }
        }
        val threshold=field(if(k.key=="time_alarm") "Intervalo en segundos" else "Umbral (${k.unit})",r.optDouble("threshold").toString())
        val duration=field("Duración sostenida (s)",r.optLong("durationSeconds").toString())
        val cooldown=field("Intervalo mínimo entre avisos (s)",r.optLong("cooldownSeconds").toString())
        val repeat=SwitchCompat(a).apply { text="Repetir";isChecked=r.optBoolean("repeat");box.addView(this) }
        val compare=Spinner(a).apply {
            adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,listOf("Por encima","Por debajo"))
            setSelection(if(r.optString("comparison")=="below") 1 else 0);box.addView(this)
        }
        var mode:Spinner?=null
        if(k.key=="distance_alarm") {
            mode=Spinner(a).apply {
                adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,listOf("Recorrido","Desde referencia"))
                setSelection(if(r.optString("mode")=="reference") 1 else 0);box.addView(this)
            }
        }
        var lat:EditText?=null;var lon:EditText?=null
        if(k.key.startsWith("geofence_") || k.key=="distance_alarm") {
            lat=field("Latitud de referencia",if(r.has("latitude")) r.getDouble("latitude").toString() else "")
            lon=field("Longitud de referencia",if(r.has("longitude")) r.getDouble("longitude").toString() else "")
        }
        val at=if(k.key=="time_alarm") field("Inicio en segundos desde ahora",
            ((r.optLong("atMillis",System.currentTimeMillis()+60000)-System.currentTimeMillis())/1000).coerceIn(1,604800).toString()) else null
        val exists=TravelEvents.rules(a).any { it.optString("id")==r.optString("id") }
        if(exists) button(box,"Acciones de esta regla") { EventActionEditor.show(a,k.key,r.getString("id")) { travelRefresh() } }
        val dialog=AlertDialog.Builder(a).setTitle(k.title).setView(ScrollView(a).apply { addView(box) })
            .setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
        if(exists) dialog.setNeutralButton("Borrar") { _,_-> TravelEvents.delete(a,r.getString("id"));travelRefresh() }
        val alert=dialog.create()
        alert.setOnShowListener { alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try {
                val next=org.json.JSONObject(r.toString()).put("threshold",threshold.text.toString().toDouble())
                    .put("durationSeconds",duration.text.toString().toLong()).put("cooldownSeconds",cooldown.text.toString().toLong())
                    .put("repeat",repeat.isChecked).put("comparison",if(compare.selectedItemPosition==1) "below" else "above")
                if(mode!=null) next.put("mode",if(mode.selectedItemPosition==1) "reference" else "traveled")
                if(k.key.startsWith("geofence_") || next.optString("mode")=="reference") {
                    next.put("latitude",lat!!.text.toString().toDouble()).put("longitude",lon!!.text.toString().toDouble())
                }
                if(at!=null) {
                    val delay=at.text.toString().toLong();require(delay in 1..604800)
                    next.put("atMillis",System.currentTimeMillis()+delay*1000)
                }
                TravelEvents.save(a,next);alert.dismiss();travelRefresh()
            } catch(e:Exception) { threshold.error=e.message ?: "Valor inválido" }
        } };alert.show()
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
        return "${r.name ?: date} · $duration · $km · ${count}p · $sync"
    }
    fun refreshRoutes() {
        val items=RouteTracker.routes(a)
        val state=items.joinToString { it.id+it.state+it.nameRevision }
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
    private fun renameRoute(r:RouteTracker.Route) {
        RouteNameDialog.show(a,r) { routes() }
    }
    private fun actions(parent:LinearLayout,r:RouteTracker.Route,history:Boolean) {
        val row=LinearLayout(a).apply { orientation=LinearLayout.HORIZONTAL;gravity=android.view.Gravity.CENTER_VERTICAL }
        parent.addView(row)
        icon(row,R.drawable.trip_edit,"Editar nombre del viaje") { renameRoute(r) }
        if(!history) {
            if(r.state=="active") icon(row,R.drawable.trip_pause,"Pausar viaje") { safe { RouteTracker.change(a,r.id,"paused") } }
            if(r.state=="paused") icon(row,R.drawable.trip_play,"Reanudar viaje") { safe { RouteTracker.change(a,r.id,"active") } }
            icon(row,R.drawable.trip_stop,"Finalizar viaje") { safe { RouteTracker.change(a,r.id,"ended") } }
        }
        if(r.options.policy!="local") icon(row,R.drawable.trip_sync,"Sincronizar puntos") { safe { RouteTracker.requestSync(a,r.id) } }
        icon(row,R.drawable.trip_export,"Exportar CSV, GPX o GeoJSON") { a.exportRoute(r.id) }
        if(history) icon(row,R.drawable.trip_delete,"Borrar copia local") { deleteRoute(r) }
    }
    fun routes() {
        routeLabels.clear()
        routeStates=RouteTracker.routes(a).joinToString { it.id+it.state+it.nameRevision }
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
            label(card,(r.name ?: localDate(r.started))+" · "+(if(r.state=="active") "En curso" else "En pausa"),18f)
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
            icon(row,R.drawable.trip_edit,"Editar nombre del viaje") { renameRoute(r) }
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


