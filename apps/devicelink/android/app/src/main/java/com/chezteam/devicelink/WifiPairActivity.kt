package com.chezteam.devicelink

import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.TextView

/** Separate process so binding pairing sockets never changes the main service's routing. */
class WifiPairActivity : Activity() {
    private var web: WebView? = null
    private var network: Network? = null
    private val manager get() = getSystemService(ConnectivityManager::class.java)
    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(n: Network) { if (n == network) runOnUiThread { stopPairing() } }
        override fun onCapabilitiesChanged(n: Network, caps: NetworkCapabilities) {
            if (n == network && !valid(caps)) runOnUiThread { stopPairing() }
        }
    }
    private fun valid(c: NetworkCapabilities?) = c != null &&
        c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
        !c.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
        c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
        c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val selected = manager.allNetworks.firstOrNull { valid(manager.getNetworkCapabilities(it)) }
        if (selected == null || !manager.bindProcessToNetwork(selected)) { stopPairing(); return }
        network = selected
        manager.registerDefaultNetworkCallback(callback)
        // Also check the bound network directly. A default network can differ from the bound Wi-Fi.
        manager.registerNetworkCallback(android.net.NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), wifiCallback)
        val view = WebView(this)
        web = view
        view.settings.javaScriptEnabled = true
        view.settings.domStorageEnabled = true
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.settings.setSupportMultipleWindows(false)
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (uri.scheme == "devicelink" && uri.host == "pair") {
                    if (!uri.getQueryParameter("token").isNullOrBlank()) {
                        startActivity(Intent(this@WifiPairActivity, MainActivity::class.java)
                            .setAction(Intent.ACTION_VIEW).setData(uri)
                            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                        finish()
                    }
                    return true
                }
                val host = uri.host?.lowercase() ?: return true
                val permitted = host == "devicelink-pair.ezequielpanza.chatgpt.site" ||
                    host == "chatgpt.com" || host.endsWith(".openai.com") || host == "accounts.google.com"
                return uri.scheme != "https" || !permitted
            }
        }
        setContentView(view)
        view.loadUrl("https://devicelink-pair.ezequielpanza.chatgpt.site/pair")
    }
    private val wifiCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(n: Network) { if (n == network) runOnUiThread { stopPairing() } }
        override fun onCapabilitiesChanged(n: Network, caps: NetworkCapabilities) {
            if (n == network && !valid(caps)) runOnUiThread { stopPairing() }
        }
    }
    private fun stopPairing() {
        web?.stopLoading()
        setContentView(TextView(this).apply { text = "Se perdió el Wi-Fi con Internet. Cerrá esta pantalla y volvé a vincular cuando haya Wi-Fi." })
    }
    override fun onDestroy() {
        if (network != null) {
            try { manager.unregisterNetworkCallback(callback) } catch (_: Exception) {}
            try { manager.unregisterNetworkCallback(wifiCallback) } catch (_: Exception) {}
        }
        web?.destroy()
        // Keep the process bound until it exits. Unbinding could send remaining web requests over cellular.
        super.onDestroy()
    }
}
