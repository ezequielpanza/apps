package com.chezteam.devicelink

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Color
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.*
import org.json.JSONObject
import kotlin.math.*

/** Offline coordinate map. No tiles, network, location requests or external keys. */
class PoiMap(context:android.content.Context, private val select:(JSONObject)->Unit):View(context) {
    private var points=emptyList<JSONObject>()
    private val paint=Paint(1)
    private val xy=mutableListOf<Triple<Float,Float,JSONObject>>()
    fun show(p:List<JSONObject>) { points=p;invalidate() }
    private fun wrap(x:Double)=((x+540)%360)-180
    override fun onDraw(c:Canvas) {
        super.onDraw(c)
        c.drawColor(Color.rgb(232,239,240))
        paint.color=Color.rgb(188,204,208);paint.strokeWidth=1f
        for(i in 1..5) {
            c.drawLine(width*i/6f,0f,width*i/6f,height.toFloat(),paint)
            c.drawLine(0f,height*i/6f,width.toFloat(),height*i/6f,paint)
        }
        xy.clear()
        if(points.isEmpty()) return
        val lat=(points.minOf { it.getDouble("latitude") }+points.maxOf { it.getDouble("latitude") })/2
        val anchor=points.first().getDouble("longitude")
        val longs=points.map { wrap(it.getDouble("longitude")-anchor) }
        val center=(longs.minOrNull()!!+longs.maxOrNull()!!)/2
        val cosLat=cos(Math.toRadians(lat)).coerceAtLeast(0.05)
        val spanX=((longs.maxOrNull()!!-longs.minOrNull()!!)*cosLat).coerceAtLeast(0.01)
        val spanY=(points.maxOf { it.getDouble("latitude") }-points.minOf { it.getDouble("latitude") }).coerceAtLeast(0.01)
        val scale=min(width*0.80/spanX,height*0.70/spanY)
        points.forEachIndexed { i,p ->
            val x=(width/2.0+(longs[i]-center)*cosLat*scale).toFloat()
            val y=(height/2.0-(p.getDouble("latitude")-lat)*scale).toFloat()
            paint.color=if(p.optBoolean("armed")) Color.rgb(0,103,82) else Color.rgb(47,83,157)
            c.drawCircle(x,y,7*resources.displayMetrics.density,paint);xy.add(Triple(x,y,p))
        }
        paint.color=Color.DKGRAY;paint.textSize=12*resources.displayMetrics.scaledDensity
        c.drawText(String.format(java.util.Locale.US,"Centro %.3f°, %.3f°",lat,wrap(anchor+center)),8f,height-8f,paint)
    }
    override fun onTouchEvent(e:android.view.MotionEvent):Boolean {
        if(e.action==android.view.MotionEvent.ACTION_UP) {
            val near=xy.minByOrNull { hypot((it.first-e.x).toDouble(),(it.second-e.y).toDouble()) }
            if(near!=null && hypot((near.first-e.x).toDouble(),(near.second-e.y).toDouble())<32*resources.displayMetrics.density) select(near.third)
            performClick()
        }
        return true
    }
    override fun performClick():Boolean { super.performClick();return true }
}

class PoiPanel(private val a:SettingsActivity,private val panel:LinearLayout) {
    private fun dp(n:Int)=(n*a.resources.displayMetrics.density).toInt()
    private fun label(parent:LinearLayout,s:String,size:Float=14f) {
        parent.addView(TextView(a).apply { text=s;textSize=size;setTextColor(a.getColor(R.color.dl_text));setPadding(0,dp(6),0,dp(6)) })
    }
    private fun button(parent:LinearLayout,s:String,fn:()->Unit) {
        parent.addView(Button(a).apply { text=s;minHeight=dp(48);setOnClickListener { fn() } })
    }
    private fun error(e:Throwable) { Toast.makeText(a,e.message ?: "No se pudo completar",Toast.LENGTH_LONG).show() }
    private var mapVisible=false
    private var query=""
    private var group="Todos"
    private var category="Todas"
    private fun change(fn:()->Unit) {
        runCatching { fn();PoiStore.changed(a);show() }.onFailure { error(it) }
    }
    fun show() {
        panel.removeAllViews()
        label(panel,"Puntos de interés",20f)
        label(panel,"Catálogo local. Guardar un punto no activa GPS ni avisos.")
        val consent=androidx.appcompat.widget.SwitchCompat(a).apply {
            text="Permitir gestión de puntos por MCP";minHeight=dp(48)
            isChecked=PoiStore.remoteConsent(a)
        }
        // Avoid recursive switch callbacks while presenting consent.
        consent.setOnCheckedChangeListener { _,on ->
            if(on) {
                consent.isChecked=false
                AlertDialog.Builder(a).setTitle("Acceso remoto a puntos")
                    .setMessage("MCP podrá leer coordenadas, editar, borrar y armar puntos si el control remoto general está habilitado. Los avisos elegidos para ChatGPT enviarán nombre y condición.")
                    .setNegativeButton("Cancelar",null).setPositiveButton("Permitir") { _,_-> PoiStore.setRemote(a,true);show() }.show()
            } else PoiStore.setRemote(a,false)
        }
        panel.addView(consent)
        if(!LocationFeatures.permission(a)) {
            label(panel,"Para armar alertas se requiere ubicación precisa.")
            button(panel,"Conceder ubicación") { a.requestPermissions(arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION,
                android.Manifest.permission.ACCESS_COARSE_LOCATION),202) }
        }
        button(panel,"Crear punto") { edit(null) }
        button(panel,if(mapVisible) "Ocultar mapa" else "Ver mapa") { mapVisible=!mapVisible;show() }
        val map=if(mapVisible) PoiMap(a) { edit(it) }.also {
            label(panel,"Mapa de coordenadas sin calles ni teselas. Azul · guardado. Verde · armado.")
            panel.addView(it,LinearLayout.LayoutParams(-1,dp(240)))
        } else null
        val search=EditText(a).apply { hint="Buscar nombre o descripción";setText(query);setSingleLine() }
        panel.addView(search)
        val rows=PoiStore.all(a)
        fun spinner(items:List<String>,selected:String,parent:LinearLayout):Spinner=Spinner(a).apply {
            adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,items).also { it.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            setSelection(items.indexOf(selected).coerceAtLeast(0));parent.addView(this)
        }
        label(panel,"Grupo")
        val gs=listOf("Todos") + rows.map { it.optString("group") }.filter { it.isNotBlank() }.distinct().sorted()
        val g=spinner(gs,group,panel)
        label(panel,"Categoría")
        val cs=listOf("Todas")+rows.map { it.optString("category") }.distinct().sorted()
        val cat=spinner(cs,category,panel)
        val count=TextView(a);panel.addView(count)
        val list=ListView(a).apply { isNestedScrollingEnabled=true;dividerHeight=1 }
        panel.addView(list,LinearLayout.LayoutParams(-1,dp(360)))
        var visible=emptyList<JSONObject>()
        fun refresh() {
            visible=rows.filter { p ->
                (group=="Todos" || p.optString("group")==group) && (category=="Todas" || p.optString("category")==category) &&
                    listOf("name","description","category","group").any { p.optString(it).contains(query,true) }
            }.sortedBy { it.optString("name").lowercase() }
            count.text="${visible.size} puntos · ${rows.count { it.optBoolean("armed") }} armados (máx. ${PoiStore.ARMED_LIMIT})"
            list.adapter=object:BaseAdapter() {
                override fun getCount()=visible.size
                override fun getItem(i:Int)=visible[i]
                override fun getItemId(i:Int)=i.toLong()
                override fun getView(i:Int,convert:View?,parent:android.view.ViewGroup?):View {
                    val p=visible[i]
                    return TextView(a).apply {
                        minHeight=dp(56);gravity=android.view.Gravity.CENTER_VERTICAL
                        text="${p.optString("name")} · ${p.optString("category")}\n${p.optString("group")} · ${if(p.optBoolean("armed")) "Armado" else "Guardado"}"
                        setTextColor(a.getColor(R.color.dl_text));setPadding(dp(8),dp(4),dp(8),dp(4))
                    }
                }
            }
            map?.show(visible)
        }
        list.setOnItemClickListener { _,_,i,_ -> edit(visible[i]) }
        fun listener(fn:(Int)->Unit)=object:AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent:AdapterView<*>?) {}
            override fun onItemSelected(parent:AdapterView<*>?,view:View?,position:Int,id:Long) { fn(position);refresh() }
        }
        g.onItemSelectedListener=listener { group=gs[it] };cat.onItemSelectedListener=listener { category=cs[it] }
        search.addTextChangedListener(object:TextWatcher {
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int) {}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int) { query=s.toString();refresh() }
            override fun afterTextChanged(s:Editable?) {}
        })
        refresh()
        button(panel,"Seleccionar alertas para un viaje") { nearRoute() }
        button(panel,"Importar GeoJSON o GPX") { a.poiDocument(false) }
        button(panel,"Exportar GeoJSON") { a.poiDocument(true) }
    }
    private fun nearRoute() {
        val routes=RouteTracker.routes(a)
        if(routes.isEmpty()) { error(Exception("No hay viajes guardados"));return }
        AlertDialog.Builder(a).setTitle("Elegir viaje guardado").setItems(routes.map { it.id.take(8)+" · "+java.util.Date(it.started) }.toTypedArray()) { _,i ->
            val route=routes[i]
            Thread {
                val result=runCatching {
                    val points=RouteTracker.pointsForPoi(a,route.id)
                    require(points.isNotEmpty()) { "El viaje no tiene puntos" }
                    require(points.size<=5000) { "El viaje supera 5000 muestras" }
                    PoiStore.all(a).filter { p ->
                        !p.optBoolean("armed") && (p.optBoolean("speak") || p.optBoolean("notify")) &&
                            PoiStore.nearRoute(p,points,maxOf(120000L,route.options.seconds*2000))
                    }
                }
                a.runOnUiThread {
                    if(a.isFinishing || a.isDestroyed) return@runOnUiThread
                    result.onSuccess { candidates ->
                        if(candidates.isEmpty()) { error(Exception("Sin alertas configuradas cerca del viaje"));return@onSuccess }
                        val selected=BooleanArray(candidates.size)
                        AlertDialog.Builder(a).setTitle("Elegí alertas próximas al viaje")
                            .setMultiChoiceItems(candidates.map { it.optString("name") }.toTypedArray(),selected) { _,n,on -> selected[n]=on }
                            .setNegativeButton("Cancelar",null).setPositiveButton("Armar") { _,_-> change {
                                val chosen=candidates.filterIndexed { n,_-> selected[n] }
                                require(PoiStore.all(a).count { it.optBoolean("armed") }+chosen.size<=PoiStore.ARMED_LIMIT) { "Límite de alertas" }
                                require(LocationFeatures.permission(a)) { "Falta permiso de ubicación" }
                                chosen.forEach { PoiStore.save(a,it.put("armed",true)) }
                            } }.show()
                    }.onFailure { error(it) }
                }
            }.start()
        }.show()
    }
    private fun edit(old:JSONObject?) {
        val p=old?.let { JSONObject(it.toString()) } ?: PoiStore.template()
        val box=LinearLayout(a).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(8),dp(20),dp(8)) }
        fun field(title:String,key:String,numeric:Boolean=false):EditText {
            label(box,title)
            return EditText(a).apply {
                if(numeric) inputType=android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL or android.text.InputType.TYPE_NUMBER_FLAG_SIGNED
                setText(if(old==null && key in setOf("latitude","longitude")) "" else p.optString(key));box.addView(this)
            }
        }
        val name=field("Nombre","name");val lat=field("Latitud","latitude",true);val lon=field("Longitud","longitude",true)
        val cat=field("Categoría","category");val group=field("Viaje o grupo","group")
        button(box,"Elegir viaje guardado") {
            val routes=RouteTracker.routes(a)
            AlertDialog.Builder(a).setTitle("Viaje").setItems(routes.map { it.id.take(8)+" · "+java.util.Date(it.started) }.toTypedArray()) { _,i -> group.setText(routes[i].id) }.show()
        }
        val desc=field("Descripción o dato curioso","description")
        val radius=field("Radio de acercamiento (m)","radiusMeters",true)
        val boundary=field("Radio de entrada/salida (m)","boundaryMeters",true)
        val conditions=listOf("approach","enter","exit")
        label(box,"Condición")
        val cond=Spinner(a).apply {
            adapter=ArrayAdapter(a,android.R.layout.simple_spinner_item,listOf("Acercamiento","Entrada","Salida"))
            setSelection(conditions.indexOf(p.optString("condition")).coerceAtLeast(0));box.addView(this)
        }
        fun toggle(title:String,key:String)=androidx.appcompat.widget.SwitchCompat(a).apply {
            text=title;isChecked=p.optBoolean(key);minHeight=dp(48);box.addView(this)
        }
        val speak=toggle("Hablar en el teléfono","speak")
        val msg=field("Mensaje de voz (máx. 500 caracteres)","text")
        val notify=toggle("Notificar a ChatGPT (envía nombre y condición)","notify")
        val armed=toggle("Armar alerta GPS","armed")
        label(box,"El aviso requiere una posición nueva y precisa. El GPS se comparte con las demás reglas.")
        val b=AlertDialog.Builder(a).setTitle(if(old==null) "Crear punto" else "Editar punto")
            .setView(ScrollView(a).apply { addView(box) }).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
        if(old!=null) b.setNeutralButton("Borrar") { _,_-> AlertDialog.Builder(a).setMessage("¿Borrar este punto y su alerta local?")
            .setNegativeButton("Cancelar",null).setPositiveButton("Borrar") { _,_-> change { PoiStore.delete(a,p.getString("id")) } }.show() }
        val dialog=b.create()
        dialog.setOnShowListener { dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            runCatching {
                p.put("name",name.text.toString().trim()).put("latitude",lat.text.toString().toDouble())
                    .put("longitude",lon.text.toString().toDouble()).put("category",cat.text.toString().trim())
                    .put("group",group.text.toString().trim()).put("description",desc.text.toString())
                    .put("radiusMeters",radius.text.toString().toDouble()).put("boundaryMeters",boundary.text.toString().toDouble())
                    .put("condition",conditions[cond.selectedItemPosition]).put("speak",speak.isChecked)
                    .put("text",msg.text.toString()).put("notify",notify.isChecked).put("armed",armed.isChecked)
                PoiStore.save(a,p);PoiStore.changed(a);dialog.dismiss();show()
            }.onFailure { error(it) }
        } };dialog.show()
    }
    fun document(export:Boolean,uri:android.net.Uri) {
        runCatching {
            if(export) a.contentResolver.openOutputStream(uri)?.use { PoiStore.export(a,it) } ?: error("No se pudo abrir destino")
            else {
                val points=a.contentResolver.openInputStream(uri)?.use { PoiStore.parseImport(it) } ?: error("No se pudo abrir archivo")
                val result=PoiStore.import(a,points)
                Toast.makeText(a,"${result.first} importados · ${result.second} duplicados",Toast.LENGTH_LONG).show()
            }
            show()
        }.onFailure { error(it) }
    }
}
