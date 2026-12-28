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
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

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
        val scroll = ScrollView(this).apply { addView(column) }
        setContentView(scroll)
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            column.setPadding(dp(20) + bars.left, dp(24) + bars.top, dp(20) + bars.right, dp(24) + bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(scroll)
    }
    override fun onResume() { super.onResume(); render() }
    private fun render() {
        column.removeAllViews()
        column.addView(TextView(this).apply {
            text = "Control de Android\nLas funciones nuevas están desactivadas. Elegí cada permiso y las aplicaciones autorizadas localmente."
            textSize = 20f
            setTextColor(getColor(R.color.dl_text))
            setPadding(0, 0, 0, dp(12))
        })
        for (f in AndroidControl.features) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), dp(8), dp(16), dp(16))
                setBackgroundResource(R.drawable.dl_card)
            }
            column.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
            card.addView(SwitchCompat(this).apply {
                text = f.title
                minHeight = dp(48)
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
            card.addView(TextView(this).apply {
                text = f.explanation + "\n" + if (f.key in setOf("alarm", "timer", "volume")) {
                    "Permiso normal de Android · concedido al instalar"
                } else "Sin permiso especial de Android"
                textSize = 14f
                setTextColor(getColor(R.color.dl_muted))
            })
            if (f.key in setOf("alarm", "timer", "volume")) {
                card.addView(Button(this).apply {
                    text = "Permisos de la aplicación"
                    setOnClickListener {
                        try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + packageName))) }
                        catch (_: Exception) {}
                    }
                })
            }
            if (f.key == "apps") {
                card.addView(Button(this).apply {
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
