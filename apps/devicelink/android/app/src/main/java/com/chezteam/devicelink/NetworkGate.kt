package com.chezteam.devicelink

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper

/** Wi-Fi-only sockets bind to a validated Wi-Fi network. */
object NetworkGate {
    private val lock = Any()
    private var manager: ConnectivityManager? = null
    private var app:Context?=null
    private var initialized = false
    private val wifiNetworks = mutableSetOf<Network>()
    private var switching = false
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
        synchronized(lock) {
            if (available) wifiNetworks.add(network) else wifiNetworks.remove(network)
        }
        DeviceSocketTransport.networkChanged()
        app?.let { LinkEvents.changed(it) }
    }
    fun init(c: Context) = synchronized(lock) {
        if (initialized) return@synchronized
        initialized = true
        val cm = c.applicationContext.getSystemService(ConnectivityManager::class.java)
        app=c.applicationContext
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
            // Observe the network actually used by the socket, including cellular and VPN.
            cm.registerNetworkCallback(NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
                object : ConnectivityManager.NetworkCallback() {
                    override fun onLost(network: Network) { DeviceSocketTransport.networkLost(network) }
                })
            cm.registerDefaultNetworkCallback(object:ConnectivityManager.NetworkCallback() {
                override fun onCapabilitiesChanged(network:Network,caps:NetworkCapabilities) { LinkEvents.changed(c.applicationContext) }
                override fun onLost(network:Network) { LinkEvents.changed(c.applicationContext) }
            })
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
        synchronized(lock) {
            switching = true
            prefs(c).edit().putBoolean("wifi_only", value).commit()
            switching = false
        }
        main.post { complete() }
    }
    fun wifiAvailable(c: Context): Boolean {
        init(c)
        return synchronized(lock) { wifiNetworks.isNotEmpty() }
    }
    fun defaultNetwork(c: Context): Network? {
        init(c)
        return runCatching { manager?.activeNetwork }.getOrNull()
    }
    fun wifiSocketNetwork(c: Context): Network? {
        init(c)
        return synchronized(lock) { if (switching) null else wifiNetworks.firstOrNull() }
    }
    fun isValidWifi(c: Context, network: Network?): Boolean = synchronized(lock) {
        !switching && network != null && network in wifiNetworks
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
}
