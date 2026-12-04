package com.weftoncopper.subatonik

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import kotlin.concurrent.thread

/** Handles "Mark done" / "Snooze 1h" taps from phone or watch notifications. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val task = i.getStringExtra("task") ?: return
        val action = i.getStringExtra("action") ?: return
        NotificationManagerCompat.from(c).cancel(i.getIntExtra("nid", 0))
        val pending = goAsync()
        thread {
            try {
                if (action == "done") Server.post(c, "/api/tasks/$task/done")
                else Server.post(c, "/api/tasks/$task/snooze", JSONObject().put("minutes", 60))
            } catch (_: Exception) { } finally { pending.finish() }
        }
    }

    companion object {
        fun intent(c: Context, action: String, task: String, nid: Int): PendingIntent =
            PendingIntent.getBroadcast(c, (action + task).hashCode(),
                Intent(c, ActionReceiver::class.java).putExtra("action", action).putExtra("task", task).putExtra("nid", nid),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}
