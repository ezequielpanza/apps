package com.chezteam.devicelink

import android.app.AlertDialog
import android.content.Intent
import android.view.View
import android.widget.*

class PendingEventsPanel(private val a:MainActivity) {
    private val button=a.findViewById<Button>(R.id.pending_toggle)
    private val panel=a.findViewById<LinearLayout>(R.id.pending_rows)
    private var last:PendingEvents.Snapshot?=null
    private fun dp(n:Int)=(n*a.resources.displayMetrics.density).toInt()
    init {
        button.setOnClickListener {
            panel.visibility=if(panel.visibility==View.VISIBLE) View.GONE else View.VISIBLE
            last=null;refresh()
        }
        refresh()
    }
    fun refresh() {
        val snapshot=PendingEvents.snapshot(a)
        button.text="Eventos pendientes · ${snapshot.rules.size} reglas · ${snapshot.delivery.size} entregas " +
            if(panel.visibility==View.VISIBLE) "▴" else "▾"
        if(panel.visibility!=View.VISIBLE || last==snapshot) return
        last=snapshot;panel.removeAllViews()
        fun heading(text:String) {
            panel.addView(TextView(a).apply { this.text=text;textSize=16f;setTypeface(typeface,android.graphics.Typeface.BOLD);setPadding(0,dp(10),0,dp(4)) })
        }
        heading("Reglas y temporizadores")
        if(snapshot.rules.isEmpty()) panel.addView(TextView(a).apply { text="Sin reglas pendientes" })
        for(row in snapshot.rules) {
            val line=LinearLayout(a).apply { orientation=LinearLayout.HORIZONTAL;gravity=android.view.Gravity.CENTER_VERTICAL }
            panel.addView(line)
            line.addView(TextView(a).apply {
                text="${row.title}\n${row.detail}";textSize=15f;setPadding(0,dp(6),dp(4),dp(6))
            },LinearLayout.LayoutParams(0,-2,1f))
            line.addView(ImageButton(a).apply {
                setImageResource(R.drawable.ic_settings);contentDescription="Configurar ${row.title}";minimumWidth=dp(48);minimumHeight=dp(48)
                setOnClickListener {
                    if(row.source=="scheduled") EventActionEditor.show(a,"time_alarm",row.id) { refresh() }
                    else a.startActivity(Intent(a,SettingsActivity::class.java).putExtra("category",if(row.source=="poi") "poi" else "rules"))
                }
            })
            line.addView(ImageButton(a).apply {
                setImageResource(R.drawable.trip_delete);contentDescription="Cancelar ${row.title}";minimumWidth=dp(48);minimumHeight=dp(48)
                setOnClickListener {
                    AlertDialog.Builder(a).setTitle("Cancelar ${row.title}")
                        .setMessage("Se quitará la regla local. Las entregas ya pendientes se conservarán.")
                        .setNegativeButton("Volver",null).setPositiveButton("Cancelar regla") { _,_->
                            runCatching { PendingEvents.cancel(a,row) }.onFailure { Toast.makeText(a,"No se pudo cancelar",Toast.LENGTH_SHORT).show() }
                            last=null;refresh()
                        }.show()
                }
            })
        }
        snapshot.voiceStatus?.let {
            heading("Última acción de voz")
            panel.addView(TextView(a).apply { text=it;textSize=14f })
        }
        heading("Entregas pendientes de ACK")
        if(snapshot.delivery.isEmpty()) panel.addView(TextView(a).apply { text="Sin entregas pendientes" })
        for(row in snapshot.delivery) panel.addView(TextView(a).apply {
            text="${row.title} · ${row.detail}";textSize=14f;setPadding(0,dp(4),0,dp(4))
        })
    }
}
