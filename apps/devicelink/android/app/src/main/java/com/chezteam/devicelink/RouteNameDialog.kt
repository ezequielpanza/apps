package com.chezteam.devicelink

import android.app.Activity
import android.widget.EditText
import androidx.appcompat.app.AlertDialog

object RouteNameDialog {
    fun show(a:Activity,r:RouteTracker.Route,onSaved:()->Unit) {
        val field=EditText(a).apply {
            setText(r.name ?: "");hint="Nombre opcional";setSelection(text.length)
            inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            setSingleLine()
        }
        val dialog=AlertDialog.Builder(a).setTitle("Nombre del viaje")
            .setMessage("Dejalo vacío para mostrar la fecha. El nombre se sincroniza solo si la ruta tiene sincronización autorizada.")
            .setView(field).setNegativeButton("Cancelar",null).setPositiveButton("Guardar",null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    RouteTracker.rename(a,r.id,field.text.toString(),r.nameRevision)
                    dialog.dismiss();onSaved()
                } catch(e:Exception) { field.error=e.message ?: "No se pudo guardar" }
            }
        }
        dialog.show()
    }
}
