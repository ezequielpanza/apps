package com.chezteam.devicelink

import android.app.Activity
import android.app.AlertDialog
import android.text.InputFilter
import android.text.InputType
import android.widget.*
import androidx.appcompat.widget.SwitchCompat

object EventActionEditor {
    fun show(a:Activity,kind:String,id:String="*",changed:()->Unit={}) {
        val old=EventActions.get(a,kind,id)
        val box=LinearLayout(a).apply {
            orientation=LinearLayout.VERTICAL
            val pad=(20*a.resources.displayMetrics.density).toInt();setPadding(pad,pad/2,pad,pad/2)
        }
        fun label(t:String) { box.addView(TextView(a).apply { text=t }) }
        fun switch(t:String,on:Boolean)=SwitchCompat(a).apply { text=t;isChecked=on;minHeight=(48*a.resources.displayMetrics.density).toInt();box.addView(this) }
        val speak=switch("Hablar en el teléfono",old.speak)
        label("Texto local · hasta 500 caracteres")
        val text=EditText(a).apply { setText(old.text);filters=arrayOf(InputFilter.LengthFilter(500));box.addView(this) }
        val notify=switch("Notificar a ChatGPT",old.notify)
        val confirm=switch("Confirmar resultado de la voz en la nube",old.confirm)
        label("Caducidad de la voz (segundos)")
        val ttl=EditText(a).apply { inputType=InputType.TYPE_CLASS_NUMBER;setText(old.ttlSeconds.toString());box.addView(this) }
        label("La voz requiere una voz local instalada y habilitada. La confirmación genera otro evento explícito.")
        val builder=AlertDialog.Builder(a).setTitle("Acciones del evento").setView(ScrollView(a).apply { addView(box) })
            .setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null)
        if(id!="*" && EventActions.stored(a,kind,id)) builder.setNeutralButton("Heredar") { _,_->
            EventActions.remove(a,kind,id);changed()
        }
        val alert=builder.create()
        alert.setOnShowListener {
            alert.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    val o=EventActions.parse(org.json.JSONObject().put("speak",speak.isChecked).put("text",text.text.toString())
                        .put("notify",notify.isChecked).put("confirm",confirm.isChecked).put("ttlSeconds",ttl.text.toString().toLong()))
                    EventActions.save(a,kind,id,o)
                    LocationFeatures.refresh(a)
                    if(LocationFeatures.hasLocalDemand(a) || ConnectionState.enabled(a)) DeviceLinkService.start(a)
                    alert.dismiss();changed()
                } catch(e:Exception) { ttl.error=e.message ?: "Acciones inválidas" }
            }
        }
        alert.show()
    }
}
