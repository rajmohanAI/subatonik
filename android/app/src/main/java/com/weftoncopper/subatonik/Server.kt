package com.weftoncopper.subatonik

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Saved connection details + tiny REST helper for the laptop's Subatonik server. */
object Server {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private fun prefs(c: Context) = c.getSharedPreferences("subatonik", Context.MODE_PRIVATE)
    fun url(c: Context): String = prefs(c).getString("url", "") ?: ""
    fun pin(c: Context): String = prefs(c).getString("pin", "") ?: ""
    fun save(c: Context, url: String, pin: String) {
        prefs(c).edit().putString("url", url.trim().trimEnd('/')).putString("pin", pin.trim()).apply()
    }

    fun wsUrl(c: Context): String {
        val base = url(c).replaceFirst("https://", "wss://").replaceFirst("http://", "ws://")
        return "$base/ws?client=android&pin=${java.net.URLEncoder.encode(pin(c), "UTF-8")}"
    }

    /** Blocking call — run off the main thread. */
    fun post(c: Context, path: String, body: JSONObject = JSONObject()): JSONObject {
        val req = Request.Builder().url(url(c) + path).header("x-pin", pin(c))
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { r -> return JSONObject(r.body?.string().orEmpty().ifBlank { "{}" }) }
    }

    fun get(c: Context, path: String): JSONObject {
        val req = Request.Builder().url(url(c) + path).header("x-pin", pin(c)).build()
        http.newCall(req).execute().use { r -> return JSONObject(r.body?.string().orEmpty().ifBlank { "{}" }) }
    }
}
