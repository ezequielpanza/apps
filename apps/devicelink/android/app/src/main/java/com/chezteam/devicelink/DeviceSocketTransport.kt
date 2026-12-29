package com.chezteam.devicelink

import android.content.Context
import android.net.Network
import android.os.SystemClock
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.IOException
import java.net.InetAddress
import java.net.Proxy
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/** Exclusive authenticated transport. All callbacks are fenced by generation. */
object DeviceSocketTransport {
    private const val URL = "wss://devicelink.ezequielpanza.workers.dev/socket"
    private val client = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build()
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val replies = ConcurrentHashMap<String, CompletableFuture<JSONObject>>()
    private var app: Context? = null
    private var socket: WebSocket? = null
    private var bound: Network? = null
    private var generation = 0L
    private var retry: ScheduledFuture<*>? = null
    private var heartbeat: ScheduledFuture<*>? = null
    private var failures = 0
    private var lastPong = 0L
    private var authenticated = false
    @Volatile private var state = "Desconectado"
    fun status() = state
    private fun permitted(c: Context) = ConnectionState.enabled(c) &&
        DeviceCredentialStore.read(c) != null && (!NetworkGate.wifiOnly(c) || NetworkGate.wifiAvailable(c))
    fun start(c: Context) { worker.execute {
        if (app != null) return@execute
        app = c.applicationContext
        failures = 0
        connect()
    } }
    fun stop(complete: (() -> Unit)? = null) { worker.execute {
        clear(); app = null; state = "Desconectado"; complete?.invoke()
    } }
    fun pingChanged() { worker.execute {
        val c = app ?: return@execute
        if (state == "Conectado") scheduleHeartbeat(c, generation)
    } }
    private fun clear() {
        state="Desconectado"
        if (authenticated) {
            authenticated = false
            app?.let { RemoteGpsConnection.disconnected(it) }
        }
        generation++
        retry?.cancel(false); retry = null
        heartbeat?.cancel(false); heartbeat = null
        socket?.cancel(); socket = null; bound = null
        replies.values.forEach { it.completeExceptionally(IOException("Canal cerrado")) }; replies.clear()
        app?.let { LinkEvents.changed(it) }
    }
    fun networkChanged() { worker.execute {
        val c = app ?: return@execute
        if (!permitted(c) || (NetworkGate.wifiOnly(c) && bound != null && !NetworkGate.isValidWifi(c, bound))) {
            clear(); state = "Esperando red permitida"; connect()
        } else if (socket == null && retry == null) connect()
    } }
    fun networkLost(network: Network) { worker.execute {
        if (bound == network && app != null) { clear(); schedule() }
    } }
    fun reconnect() { worker.execute { clear(); schedule() } }
    private fun schedule() {
        if (app == null) return
        state = "Reconectando"
        val seconds = minOf(60L, 2L shl minOf(failures++, 5)) + (0..2).random()
        retry = worker.schedule({ retry = null; connect() }, seconds, TimeUnit.SECONDS)
    }
    private fun connect() {
        val c = app ?: return
        if (!permitted(c)) {
            state = "Esperando red permitida"
            retry?.cancel(false)
            retry = worker.schedule({ retry = null; connect() }, 5, TimeUnit.SECONDS)
            return
        }
        val network = if (NetworkGate.wifiOnly(c)) NetworkGate.wifiSocketNetwork(c) else NetworkGate.defaultNetwork(c)
        if (network == null) { state = "Esperando red permitida"; schedule(); return }
        val token = DeviceCredentialStore.read(c) ?: return
        val builder = client.newBuilder()
        if (network != null) {
            builder.socketFactory(network.socketFactory)
            builder.dns(object : Dns { override fun lookup(hostname: String): List<InetAddress> = network.getAllByName(hostname).toList() })
            if (NetworkGate.wifiOnly(c)) builder.proxy(Proxy.NO_PROXY)
        }
        val gen = ++generation
        bound = network
        state = "Conectando"
        val req = Request.Builder().url(URL).header("Authorization", "Bearer $token").header("User-Agent", "DeviceLink").build()
        socket = builder.build().newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) { worker.execute {
                if (gen != generation || !permitted(c) || (NetworkGate.wifiOnly(c) && !NetworkGate.isValidWifi(c, network))) {
                    ws.cancel()
                    if (gen == generation) { clear(); schedule() }
                    return@execute
                }
                state = "Conectado"; failures = 0; lastPong = SystemClock.elapsedRealtime()
                authenticated = true
                LinkEvents.changed(c)
                RemoteGpsConnection.authenticated(c)
                ConnectionState.status(c, "WebSocket conectado")
                scheduleHeartbeat(c, gen)
                PendingWake.connected(c)
                RouteSync.kick(c)
            } }
            override fun onMessage(ws: WebSocket, text: String) { worker.execute {
                if (gen != generation || !permitted(c)) return@execute
                if (text == "pong") { lastPong = SystemClock.elapsedRealtime(); return@execute }
                val msg = try { JSONObject(text) } catch (_: Exception) { clear(); schedule(); return@execute }
                when (msg.optString("kind")) {
                    "command" -> msg.optJSONObject("command")?.let { EventSender.socketCommand(c, it, RemoteGpsConnection.ticket()) }
                    "reply" -> replies.remove(msg.optString("id"))?.let { future ->
                        if (msg.optBoolean("ok")) future.complete(msg.optJSONObject("data") ?: JSONObject())
                        else future.completeExceptionally(IOException("Servidor rechazó la operación"))
                    }
                }
            } }
            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) { failed(gen, response?.code) }
            override fun onClosed(ws: WebSocket, code: Int, reason: String) { failed(gen) }
        })
    }
    private fun failed(gen: Long, code: Int? = null) { worker.execute {
        if (gen != generation) return@execute
        clear()
        if (code == 401 || code == 403) { state = "Autorización rechazada"; return@execute }
        if (code == 404 || code == 503) failures = maxOf(failures, 4)
        schedule()
        if (code == 404 || code == 503) state = "Servidor WebSocket no disponible · Reconectando"
    } }
    private fun scheduleHeartbeat(c: Context, gen: Long) {
        val seconds = TransportSettings.pingSeconds(c)
        heartbeat?.cancel(false)
        heartbeat = worker.schedule({
            if (gen != generation) return@schedule
            if (!permitted(c) || RemoteConnectionWindow.pongExpired(SystemClock.elapsedRealtime(), lastPong, seconds)) {
                clear(); schedule(); return@schedule
            }
            if (socket?.send("ping") != true) { clear(); schedule(); return@schedule }
            scheduleHeartbeat(c, gen)
        }, seconds, TimeUnit.SECONDS)
    }
    private fun send(body: String): Boolean {
        val c = app ?: return false
        return state == "Conectado" && permitted(c) &&
            (!NetworkGate.wifiOnly(c) || NetworkGate.isValidWifi(c, bound)) && socket?.send(body) == true
    }
    fun ack(id: String) { worker.execute { if (!send(JSONObject().put("kind","ack").put("commandId",id).toString())) { clear(); schedule() } } }
    /** Called only on the event executor, never the socket worker or main thread. */
    fun request(kind: String, body: JSONObject): JSONObject {
        val id = UUID.randomUUID().toString()
        val future = CompletableFuture<JSONObject>()
        replies[id] = future
        worker.execute {
            if (!send(JSONObject().put("kind",kind).put("id",id).put("body",body).toString())) {
                replies.remove(id); future.completeExceptionally(IOException("Canal no conectado"))
            }
        }
        try { return future.get(20, TimeUnit.SECONDS) }
        finally { replies.remove(id) }
    }
}
