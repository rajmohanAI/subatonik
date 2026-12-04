package com.weftoncopper.subatonik.wear

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.speech.RecognizerIntent
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Wear OS glance: today's briefing, overdue + due-today tasks (tap to mark done), and a mic for commands.
 * Alerts themselves arrive through the phone app's notifications, which Wear OS mirrors to the watch.
 * The watch must be able to reach the laptop (same Wi-Fi, or through the paired phone).
 */
class MainActivity : Activity() {
    private val http = OkHttpClient.Builder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build()
    private val prefs by lazy { getSharedPreferences("subatonik", Context.MODE_PRIVATE) }
    private val url get() = prefs.getString("url", "") ?: ""
    private val pin get() = prefs.getString("pin", "") ?: ""
    private lateinit var list: LinearLayout
    private val VOICE = 7

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (url.isBlank()) setup() else main()
    }
    override fun onResume() { super.onResume(); if (url.isNotBlank() && ::list.isInitialized) refresh() }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun text(t: String, size: Float = 13f, color: String = "#E8EDF5", bold: Boolean = false) = TextView(this).apply {
        text = t; textSize = size; setTextColor(Color.parseColor(color)); gravity = Gravity.CENTER_HORIZONTAL
        if (bold) typeface = Typeface.DEFAULT_BOLD; setPadding(dp(4), dp(3), dp(4), dp(3))
    }

    private fun setup() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(22), dp(28), dp(22), dp(28)); setBackgroundColor(Color.parseColor("#0B111C")) }
        box.addView(text("Laptop address", 14f, bold = true))
        val u = EditText(this).apply { hint = "192.168.1.20:8080"; inputType = InputType.TYPE_TEXT_VARIATION_URI; setTextColor(Color.WHITE) }
        val p = EditText(this).apply { hint = "PIN (optional)"; inputType = InputType.TYPE_CLASS_NUMBER; setTextColor(Color.WHITE) }
        box.addView(u); box.addView(p)
        box.addView(Button(this).apply {
            text = "Connect"; setOnClickListener {
                var v = u.text.toString().trim(); if (!v.startsWith("http")) v = "http://$v"
                if (!Regex(":\\d+").containsMatchIn(v.substringAfter("://"))) v = "$v:8080"
                prefs.edit().putString("url", v.trimEnd('/')).putString("pin", p.text.toString().trim()).apply(); main()
            }
        })
        setContentView(ScrollView(this).apply { addView(box) })
    }

    private fun main() {
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(18), dp(26), dp(18), dp(40)) }
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#0B111C")); addView(list); isVerticalScrollBarEnabled = true }
        setContentView(scroll)
        scroll.requestFocus() // rotary crown scrolling
        refresh()
    }

    private fun call(path: String, body: JSONObject? = null): JSONObject {
        val b = Request.Builder().url(url + path).header("x-pin", pin)
        if (body != null) b.post(body.toString().toRequestBody("application/json".toMediaType()))
        http.newCall(b.build()).execute().use { return JSONObject(it.body?.string().orEmpty().ifBlank { "{}" }) }
    }

    private fun refresh() {
        list.removeAllViews(); list.addView(text("subatonik", 16f, "#D08A4E", true)); list.addView(text("Loading…", 12f, "#8E9AB0"))
        thread {
            val data = runCatching { call("/api/agenda") }.getOrNull()
            runOnUiThread { render(data) }
        }
    }

    private fun render(d: JSONObject?) {
        list.removeAllViews()
        list.addView(text("subatonik", 16f, "#D08A4E", true))
        list.addView(Button(this).apply { text = "🎙  Speak"; setOnClickListener { listen() } }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        if (d == null) {
            list.addView(text("Can't reach the laptop. Check Wi-Fi.", 12f, "#FF5D6C"))
            list.addView(Button(this).apply { text = "Change address"; setOnClickListener { setup() } }); return
        }
        list.addView(text(d.optString("briefing"), 12f, "#B8C2D4"))
        section("Overdue", d.optJSONArray("overdue"), "#FF5D6C")
        section("Due today", d.optJSONArray("today"), "#FFA14A")
        section("This week", d.optJSONArray("upcoming"), "#3FBFA8")
        list.addView(Button(this).apply { text = "Refresh"; setOnClickListener { refresh() } })
    }

    private fun section(title: String, arr: JSONArray?, color: String) {
        if (arr == null || arr.length() == 0) return
        list.addView(text("$title · ${arr.length()}", 13f, color, true))
        for (i in 0 until minOf(arr.length(), 8)) {
            val t = arr.getJSONObject(i)
            list.addView(text("${t.optString("title")}\n${t.optString("projectName")} · ${t.optString("dueLabel")}", 12f).apply {
                setBackgroundColor(Color.parseColor("#161E2E")); setPadding(dp(10), dp(8), dp(10), dp(8))
                setOnClickListener {
                    thread { runCatching { call("/api/tasks/${t.optString("id")}/done", JSONObject()) }; runOnUiThread { refresh() } }
                    text = "✓ ${t.optString("title")}"
                }
            }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(4) })
        }
    }

    private fun listen() {
        try { startActivityForResult(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM), VOICE) }
        catch (_: Exception) { list.addView(text("Voice input isn't available on this watch.", 12f, "#FF5D6C"), 1) }
    }

    @Deprecated("Activity result API is fine for this single-screen watch app")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val spoken = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() ?: return
        thread {
            val r = runCatching { call("/api/assistant", JSONObject().put("text", spoken)) }.getOrNull()
            runOnUiThread { list.addView(text(r?.optString("speech") ?: "Can't reach the laptop.", 12f, "#3FBFA8"), 2); android.os.Handler(mainLooper).postDelayed({ refresh() }, 3500) }
        }
    }
}
