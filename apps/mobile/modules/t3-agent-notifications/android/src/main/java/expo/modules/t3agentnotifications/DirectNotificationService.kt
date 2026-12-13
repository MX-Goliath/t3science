package expo.modules.t3agentnotifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

class DirectNotificationService : Service() {
  private val thread = HandlerThread("t3-direct-notifications")
  private lateinit var worker: Handler
  private val client = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(30, TimeUnit.SECONDS).pingInterval(30, TimeUnit.SECONDS)
    .followRedirects(false).followSslRedirects(false).build()
  private val connections = mutableMapOf<String, Connection>()
  private var foreground = false
  private var configuration = ""
  private var scheme = "t3science"
  private var lastPresentation: DirectConnectionPresentation? = null

  @Volatile private var destroyed = false

  override fun onBind(intent: Intent?) = null

  override fun onCreate() {
    super.onCreate()
    thread.start()
    worker = Handler(thread.looper)
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannels(
        listOf(
          NotificationChannel(
            DIRECT_CONNECTION_CHANNEL,
            "Background connection",
            NotificationManager.IMPORTANCE_LOW
          ),
          NotificationChannel(ALERTS, "Direct agent alerts", NotificationManager.IMPORTANCE_HIGH)
        )
      )
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val saved = runCatching { DirectNotificationStore(this).read() }.getOrNull()
    if (saved == null || !NotificationManagerCompat.from(this).areNotificationsEnabled()) {
      DirectNotificationStore(this).clear()
      status = JSONObject().put("enabled", false).put("connected", 0).put("total", 0).toString()
      stopSelf()
      return START_NOT_STICKY
    }
    startMonitoring(saved)
    return START_STICKY
  }

  private fun startMonitoring(saved: String) {
    if (!foreground) {
      val notification = directConnectionNotification(
        this,
        DirectConnectionPresentation(
          "Connect",
          "Connecting to your environments",
          "Starting background monitoring",
          ""
        )
      ).setContentIntent(openApp("/", ID)).build()
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(ID, notification)
      }
      foreground = true
    }
    worker.post {
      if (destroyed) return@post
      if (saved != configuration) {
        configuration = saved
        val config = JSONObject(saved)
        scheme = config.getString("scheme")
        val key = config.optJSONObject("dpopKey")?.let(::DirectProofKey)
        val entries = config.getJSONArray("connections")
        val grouped = (0 until entries.length()).map(entries::getJSONObject)
          .groupBy { it.getString("environmentId") }
        val previous = connections.toMutableMap()
        connections.clear()
        for ((id, routes) in grouped) {
          val existing = previous.remove(id)
          val signingKey = key?.takeIf { routes.any { it.has("dpopToken") } }
          if (existing != null && existing.updateRoutes(routes, signingKey)) {
            connections[id] = existing
          } else {
            existing?.close()
            connections[id] = Connection(routes, signingKey, existing?.state ?: DirectNotificationState())
              .also { it.connect() }
          }
        }
        previous.values.forEach { it.close() }
      } else {
        connections.values.forEach { it.resume() }
      }
      publishStatus()
    }
  }

  override fun onDestroy() {
    destroyed = true
    monitoredEnvironments = emptySet()
    worker.post {
      connections.values.forEach { it.close() }
      connections.clear()
      client.dispatcher.executorService.shutdown()
      client.connectionPool.evictAll()
      thread.quitSafely()
    }
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  private fun publishStatus() {
    if (destroyed) return
    val live = connections.filterValues { it.connected }
    monitoredEnvironments = live.keys
    val connected = live.size
    val errors = JSONArray(
      connections.values.filter { it.error != null }.map {
        JSONObject().put("environmentId", it.environmentId)
          .put("label", it.label).put("message", it.error)
      }
    )
    status = JSONObject().put("enabled", true).put("connected", connected)
      .put("total", connections.size).put("errors", errors).toString()
    val activities = live.values.flatMap { connection ->
      connection.state.activeThreads().map { (id, state) ->
        DirectActivity(
          "/threads/${Uri.encode(connection.environmentId)}/${Uri.encode(id)}",
          state.title,
          requireNotNull(state.phase)
        )
      }
    }
    val presentation = directConnectionPresentation(
      connected,
      connections.size,
      activities,
      connecting = connections.values.any { it.error == null && !it.connected }
    )
    if (presentation == lastPresentation) return
    lastPresentation = presentation
    getSystemService(NotificationManager::class.java).notify(
      ID,
      directConnectionNotification(this, presentation)
        .setContentIntent(openApp(presentation.path, ID)).build()
    )
  }

  private fun openApp(path: String, id: Int): PendingIntent? {
    val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    intent.action = Intent.ACTION_VIEW
    intent.data = Uri.parse("$scheme:/$path")
    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      this,
      id,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun alert(environmentId: String, id: String, state: DirectThreadState) {
    if (destroyed) return
    val path = "/threads/${Uri.encode(environmentId)}/${Uri.encode(id)}"
    if (androidx.lifecycle.ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(
        androidx.lifecycle.Lifecycle.State.RESUMED
      ) &&
      AgentNotifications.isThreadOnScreen(path)
    ) {
      return
    }
    val title = when (state.phase) {
      "completed" -> "Agent finished"
      "failed" -> "Agent failed"
      "waiting_for_input" -> "Waiting for your answer"
      else -> "Approval needed"
    }
    val tag = "t3-direct:$environmentId:$id"
    val notification = NotificationCompat.Builder(this, ALERTS)
      .setSmallIcon(R.drawable.agent_activity_mark).setContentTitle(title)
      .setContentText(state.title).setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(android.app.Notification.DEFAULT_ALL)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setContentIntent(openApp(path, tag.hashCode())).build()
    if (NotificationManagerCompat.from(this).areNotificationsEnabled()) {
      getSystemService(NotificationManager::class.java).notify(tag, 0, notification)
    }
  }

  private inner class Connection(
    private var routes: List<JSONObject>,
    private val key: DirectProofKey?,
    val state: DirectNotificationState
  ) {
    val environmentId = routes.first().getString("environmentId")
    val label = routes.first().getString("label")
    private val subscribeMethod = routes.first().getString("subscribeMethod")
    var connected = false
    var error: String? = null
    private var stopped = false
    private var generation = 0
    private var attempt = 0
    private var index = 0
    private var tried = 0
    private var refused = 0
    private var socket: WebSocket? = null
    private var handshake: DirectNotificationHandshake? = null
    private val retry = Runnable { connect() }
    private val timeout = Runnable { failed(generation, "Connection unavailable") }

    fun updateRoutes(next: List<JSONObject>, nextKey: DirectProofKey?): Boolean {
      if (key?.publicHeader != nextKey?.publicHeader) return false
      val current = routes[index].toString()
      val retained = next.indexOfFirst { it.toString() == current }
      if (retained < 0) return false
      routes = next
      index = retained
      tried = 0
      refused = 0
      resume()
      return true
    }

    fun resume() {
      if (socket != null || handshake != null) return
      worker.removeCallbacks(retry)
      connect()
    }

    fun close() {
      stopped = true
      generation++
      worker.removeCallbacks(retry)
      cancelAttempt()
    }

    private fun cancelAttempt() {
      worker.removeCallbacks(timeout)
      handshake?.cancel()
      handshake = null
      socket?.cancel()
      socket = null
    }

    fun connect() {
      if (stopped || destroyed) return
      val current = ++generation
      val pending = DirectNotificationHandshake(client, routes[index], key)
      handshake = pending
      client.dispatcher.executorService.execute {
        val result = runCatching { pending.prepare() }
        worker.post {
          if (stopped || destroyed || current != generation) return@post
          handshake = null
          val request = result.getOrElse {
            val rejected = it is DirectAuthorizationRejected
            failed(
              current,
              if (rejected) "Reconnect this environment in Settings" else "Connection unavailable",
              rejected
            )
            return@post
          }
          socket = client.newWebSocket(request, listener(current))
          worker.postDelayed(timeout, 30_000)
        }
      }
    }

    private fun listener(current: Int) = object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        webSocket.send(
          JSONObject().put("_tag", "Request").put("id", "1")
            .put("tag", subscribeMethod).put("headers", JSONArray())
            .put(
              "payload",
              JSONObject().put("omitIdleSubagents", true).put("omitOlderSettled", true)
            ).toString()
        )
      }

      override fun onMessage(webSocket: WebSocket, bytes: ByteString) =
        onMessage(webSocket, bytes.utf8())

      override fun onMessage(webSocket: WebSocket, text: String) {
        worker.post {
          if (stopped || current != generation) return@post
          try {
            // Effect's JSON serialization batches multiple RPC envelopes in one frame.
            val messages = if (text.trimStart().startsWith("[")) {
              JSONArray(text)
            } else {
              JSONArray().put(JSONObject(text))
            }
            for (i in 0 until messages.length()) {
              val message = messages.getJSONObject(i)
              when (message.optString("_tag")) {
                "Ping" -> webSocket.send("{\"_tag\":\"Pong\"}")
                "Chunk" -> {
                  val values = message.getJSONArray("values")
                  for (j in 0 until values.length()) {
                    val item = values.getJSONObject(j)
                    if (!connected) {
                      if (item.optString("kind") != "snapshot" ||
                        item.has("resolvedRepositoryIdentityRoots")
                      ) continue
                      worker.removeCallbacks(timeout)
                      connected = true
                      attempt = 0
                      tried = 0
                      refused = 0
                      error = null
                    }
                    state.accept(item).forEach {
                      alert(environmentId, it.first, it.second)
                    }
                  }
                  webSocket.send("{\"_tag\":\"Ack\",\"requestId\":\"1\"}")
                }
                "Exit", "Defect" -> {
                  failed(current, "Event stream ended; reconnecting")
                  return@post
                }
              }
            }
            if (connected) publishStatus()
          } catch (_: Exception) {
            failed(current, "Unsupported event stream; update the app and server")
          }
        }
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        worker.post { failed(current, "Connection lost; reconnecting") }
      }
      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        worker.post { failed(current, "Connection closed; reconnecting") }
      }
      override fun onClosing(
        webSocket: WebSocket,
        code: Int,
        reason: String
      ) {
        webSocket.close(code, null)
      }
    }

    private fun failed(current: Int, message: String, blocked: Boolean = false) {
      if (stopped || current != generation) return
      generation++
      connected = false
      cancelAttempt()
      index = (index + 1) % routes.size
      if (blocked) refused++
      if (++tried < routes.size) {
        error = null
        publishStatus()
        connect()
        return
      }
      error = message
      publishStatus()
      tried = 0
      val retryable = refused < routes.size
      refused = 0
      if (retryable) {
        worker.postDelayed(
          retry,
          (1000L shl attempt++.coerceAtMost(6)).coerceAtMost(60_000L)
        )
      }
    }
  }

  companion object {
    private const val ALERTS = "direct-agent-alerts"
    private const val ID = 7440

    @Volatile private var monitoredEnvironments: Set<String> = emptySet()
    fun handles(path: String?): Boolean = path != null && Uri.parse(path).pathSegments.let {
      it.firstOrNull() == "threads" && it.getOrNull(1) in monitoredEnvironments
    }

    @Volatile var status: String = "{\"enabled\":false,\"connected\":0,\"total\":0}"
  }
}
