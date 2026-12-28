package com.chezteam.devicelink

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** All app HTTP traffic passes here. A Wi-Fi socket never uses the default route. */
object NetworkGate {
    private val lock = Any()
    private var manager: ConnectivityManager? = null
    private var initialized = false
    private val wifiNetworks = mutableSetOf<Network>()
    private val active = mutableMapOf<HttpURLConnection, Network?>()
    private var switching = false
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("network_gate", Context.MODE_PRIVATE)
    fun wifiOnly(c: Context) = prefs(c).getBoolean("wifi_only", false)
    private fun valid(caps: NetworkCapabilities?) = caps != null && NetworkPolicy.validWifi(
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET),
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    )
    private fun update(network: Network, available: Boolean) {
        val stale = synchronized(lock) {
            if (available) wifiNetworks.add(network) else wifiNetworks.remove(network)
            active.filter { (_, route) -> route != null && route !in wifiNetworks }.keys.toList()
        }
        if (stale.isNotEmpty()) worker.execute { stale.forEach { runCatching { it.disconnect() } } }
        DeviceSocketTransport.networkChanged()
    }
    fun init(c: Context) = synchronized(lock) {
        if (initialized) return@synchronized
        initialized = true
        val cm = c.applicationContext.getSystemService(ConnectivityManager::class.java)
        manager = cm
        val callback = object : ConnectivityManager.NetworkCallback() {
            // Android supplies capabilities asynchronously. Do not query ConnectivityManager
            // from callbacks, where its synchronous snapshots can be stale.
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = update(network, valid(caps))
            override fun onLost(network: Network) = update(network, false)
        }
        try {
            cm.registerNetworkCallback(NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), callback)
            // Seed the cache before the first callback. Missing information fails closed.
            cm.allNetworks.forEach { n -> if (valid(cm.getNetworkCapabilities(n))) wifiNetworks.add(n) }
        } catch (_: SecurityException) {
            wifiNetworks.clear()
        } catch (_: RuntimeException) {
            wifiNetworks.clear()
        }
    }
    fun setWifiOnly(c: Context, value: Boolean, complete: () -> Unit) {
        init(c)
        val old = synchronized(lock) {
            if (switching) return
            switching = true
            active.keys.toList()
        }
        worker.execute {
            old.forEach { runCatching { it.disconnect() } }
            // No new connections are admitted until prior connections have exited.
            while (synchronized(lock) { active.isNotEmpty() }) {
                try { Thread.sleep(50) } catch (_: InterruptedException) { Thread.currentThread().interrupt(); break }
            }
            synchronized(lock) {
                if (active.isEmpty()) prefs(c).edit().putBoolean("wifi_only", value).commit()
                switching = false
            }
            main.post { complete() }
        }
    }
    fun wifiAvailable(c: Context): Boolean {
        init(c)
        return synchronized(lock) { wifiNetworks.isNotEmpty() }
    }
    fun cancelHttp() {
        val connections = synchronized(lock) { active.keys.toList() }
        worker.execute { connections.forEach { runCatching { it.disconnect() } } }
    }
    fun wifiSocketNetwork(c: Context): Network? {
        init(c)
        return synchronized(lock) { if (switching) null else wifiNetworks.firstOrNull() }
    }
    fun isValidWifi(c: Context, network: Network?): Boolean = synchronized(lock) {
        !switching && network != null && network in wifiNetworks
    }
    fun setTransport(c: Context, value: Boolean, complete: () -> Unit) {
        val old = synchronized(lock) {
            if (switching) return
            switching = true
            active.keys.toList()
        }
        worker.execute {
            old.forEach { runCatching { it.disconnect() } }
            while (synchronized(lock) { active.isNotEmpty() }) {
                try { Thread.sleep(50) } catch (_: InterruptedException) { Thread.currentThread().interrupt(); break }
            }
            synchronized(lock) {
                if (active.isEmpty()) TransportSettings.setWebsocket(c, value)
                switching = false
            }
            main.post { complete() }
        }
    }
    fun status(c: Context): String {
        init(c)
        val wifiOk = synchronized(lock) { wifiNetworks.isNotEmpty() }
        if (wifiOnly(c)) return if (wifiOk) "Solo Wi-Fi · Wi-Fi con Internet" else "Solo Wi-Fi · Esperando Wi-Fi con Internet"
        val caps = runCatching { manager?.let { cm -> cm.activeNetwork?.let { cm.getNetworkCapabilities(it) } } }.getOrNull()
        return when {
            caps == null -> "Sin red"
            !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) -> "Red sin Internet verificado"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Red móvil"
            else -> "Otra red"
        }
    }
    fun <T> withConnection(c: Context, url: URL, block: (HttpURLConnection) -> T): T {
        init(c)
        val conn = synchronized(lock) {
            if (switching || TransportSettings.websocket(c)) throw IOException("HTTP deshabilitado o cambio de modo en curso")
            val route = when (NetworkPolicy.route(wifiOnly(c), wifiNetworks.isNotEmpty())) {
                NetworkPolicy.Route.WIFI -> wifiNetworks.first()
                NetworkPolicy.Route.WAIT -> throw IOException("Esperando Wi-Fi con Internet")
                NetworkPolicy.Route.DEFAULT -> null
            }
            val connection = (route?.openConnection(url) ?: url.openConnection()) as HttpURLConnection
            connection.instanceFollowRedirects = false
            active[connection] = route
            connection
        }
        try { return block(conn) }
        finally {
            try { conn.disconnect() } finally { synchronized(lock) { active.remove(conn) } }
        }
    }
}
