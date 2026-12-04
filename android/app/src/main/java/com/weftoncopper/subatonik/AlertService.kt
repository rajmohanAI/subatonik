package com.weftoncopper.subatonik

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/** Keeps a WebSocket open to the laptop and turns every Subatonik alert into a phone (and watch) notification. */
class AlertService : Service() {
    private var ws: WebSocket? = null
    private val handler = Handler(Looper.getMainLooper())
    private var backoff = 2_000L
    private var stopped = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notifier.createChannels(this)
        status("Connecting to ${Server.url(this)}")
        connect()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    private fun status(text: String) {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, Notifier.CH_SERVICE).setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Subatonik").setContentText(text).setOngoing(true).setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_MIN).build()
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        ServiceCompat.startForeground(this, 1, n, type)
    }

    private fun connect() {
        if (stopped || Server.url(this).isBlank()) return
        val req = try { Request.Builder().url(Server.wsUrl(this)).build() } catch (e: IllegalArgumentException) { status("Invalid server address"); return }
        ws = Server.http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { backoff = 2_000L; handler.post { status("Connected · alerts are live") } }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
                if (msg.optString("type") == "alert") Notifier.show(this@AlertService, msg.getJSONObject("alert"))
            }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = retry("Laptop unreachable — retrying")
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = retry(if (code == 4001) "PIN required — open the app" else "Disconnected — retrying")
        })
    }

    private fun retry(text: String) {
        if (stopped) return
        handler.post { status(text) }
        handler.postDelayed({ connect() }, backoff)
        backoff = (backoff * 2).coerceAtMost(60_000L)
    }

    override fun onDestroy() { stopped = true; ws?.cancel(); handler.removeCallbacksAndMessages(null); super.onDestroy() }

    companion object {
        fun start(c: Context) {
            if (Server.url(c).isBlank()) return
            androidx.core.content.ContextCompat.startForegroundService(c, Intent(c, AlertService::class.java))
        }
        fun restart(c: Context) { c.stopService(Intent(c, AlertService::class.java)); start(c) }
    }
}
