package com.chezteam.devicelink

import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.SwitchCompat

class AndroidControlActivity : AppCompatActivity() {
    private lateinit var column: LinearLayout
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = "Control de Android"
        column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        setContentView(ScrollView(this).apply { addView(column) })
    }
    override fun onResume() { super.onResume(); render() }
    private fun render() {
        column.removeAllViews()
        column.addView(TextView(this).apply {
            text = "Control de Android\nLas funciones nuevas están desactivadas. Elegí cada permiso y las aplicaciones autorizadas localmente."
            textSize = 18f
        })
        for (f in AndroidControl.features) {
            column.addView(SwitchCompat(this).apply {
                text = f.title
                setPadding(0, dp(16), 0, 0)
                isChecked = AndroidControl.enabled(this@AndroidControlActivity, f.key)
                setOnCheckedChangeListener { _, checked ->
                    if (checked && f.key == "apps") {
                        AlertDialog.Builder(this@AndroidControlActivity)
                            .setTitle(f.title).setMessage(f.explanation)
                            .setPositiveButton("Habilitar") { _, _ -> AndroidControl.enable(this@AndroidControlActivity, f.key, true) }
                            .setNegativeButton("Cancelar") { _, _ -> isChecked = false }
                            .setOnCancelListener { isChecked = false }.show()
                    } else AndroidControl.enable(this@AndroidControlActivity, f.key, checked)
                }
            })
            column.addView(TextView(this).apply {
                text = f.explanation + "\n" + if (f.key in setOf("alarm", "timer", "volume")) {
                    "Permiso normal de Android · concedido al instalar"
                } else "Sin permiso especial de Android"
                textSize = 13f
            })
            if (f.key in setOf("alarm", "timer", "volume")) {
                column.addView(Button(this).apply {
                    text = "Permisos de la aplicación"
                    setOnClickListener {
                        try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName))) }
                        catch (_: Exception) {}
                    }
                })
            }
            if (f.key == "apps") {
                column.addView(Button(this).apply {
                    text = "Elegir aplicaciones permitidas"
                    setOnClickListener { chooseApps() }
                })
            }
        }
    }
    private fun chooseApps() {
        val apps = AndroidControl.launchable(this).filter { it.first != packageName }
        val selected = AndroidControl.allowed(this).toMutableSet()
        AlertDialog.Builder(this).setTitle("Aplicaciones permitidas")
            .setMultiChoiceItems(apps.map { it.second }.toTypedArray(), apps.map { it.first in selected }.toBooleanArray()) { _, index, checked ->
                if (checked) selected.add(apps[index].first) else selected.remove(apps[index].first)
            }.setPositiveButton("Guardar") { _, _ -> AndroidControl.setAllowed(this, selected) }
            .setNegativeButton("Cancelar", null).show()
    }
}
