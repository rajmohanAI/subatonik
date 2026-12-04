package com.weftoncopper.subatonik

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

/**
 * One notification channel per severity so each can have its own sound/vibration in Android settings.
 * Notifications are mirrored to a paired Wear OS watch automatically, including the Done/Snooze actions.
 */
object Notifier {
    const val CH_SERVICE = "service"
    private val severities = listOf("Critical", "High", "Medium", "Low")

    fun createChannels(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        val alarm = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).build()
        severities.forEach { sev ->
            val importance = when (sev) { "Critical", "High" -> NotificationManager.IMPORTANCE_HIGH; "Medium" -> NotificationManager.IMPORTANCE_DEFAULT; else -> NotificationManager.IMPORTANCE_LOW }
            nm.createNotificationChannel(NotificationChannel("sev_$sev", "$sev alerts", importance).apply {
                enableLights(true); lightColor = color(sev); enableVibration(sev != "Low")
                if (sev == "Critical") { vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 800); setSound(alarm, attrs) }
            })
        }
        nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "Connection to laptop", NotificationManager.IMPORTANCE_MIN))
    }

    fun color(sev: String) = when (sev) { "Critical" -> Color.parseColor("#FF5D6C"); "High" -> Color.parseColor("#FFA14A"); "Medium" -> Color.parseColor("#F2CF5B"); else -> Color.parseColor("#3FBFA8") }

    fun show(c: Context, a: JSONObject) {
        val sev = a.optString("severity", "Low").ifBlank { "Low" }
        val channels = a.optJSONArray("channels")?.let { arr -> (0 until arr.length()).map { arr.getString(it) } } ?: emptyList()
        if (channels.isNotEmpty() && "phone" !in channels && "watch" !in channels) return
        val id = a.optString("id").hashCode()
        val taskId = a.optString("taskId")
        val open = PendingIntent.getActivity(c, id, Intent(c, MainActivity::class.java).putExtra("project", a.optString("projectId")),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val title = if (a.optString("kind") == "overdue") "Overdue · ${a.optString("title")}" else a.optString("title")
        val b = NotificationCompat.Builder(c, "sev_$sev")
            .setSmallIcon(R.drawable.ic_stat).setColor(color(sev))
            .setContentTitle(title).setContentText(a.optString("message"))
            .setStyle(NotificationCompat.BigTextStyle().bigText(a.optString("message")))
            .setSubText(a.optString("projectName").ifBlank { null })
            .setCategory(if (sev == "Critical") NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_REMINDER)
            .setPriority(if (sev == "Critical" || sev == "High") NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(open).setAutoCancel(true)
        if (taskId.isNotBlank()) {
            b.addAction(0, "Mark done", ActionReceiver.intent(c, "done", taskId, id))
            b.addAction(0, "Snooze 1h", ActionReceiver.intent(c, "snooze", taskId, id))
        }
        try { NotificationManagerCompat.from(c).notify(id, b.build()) } catch (_: SecurityException) { /* notifications not allowed */ }
    }
}
