package com.weftoncopper.subatonik

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.floatingactionbutton.FloatingActionButton
import org.json.JSONObject
import java.util.Locale
import kotlin.concurrent.thread

/**
 * Shows the laptop's dashboard full-screen, plus a native mic button for the voice assistant
 * (Android speech recognition works over plain http, unlike the browser's).
 */
class MainActivity : AppCompatActivity(), TextToSpeech.OnInitListener {
    private var web: WebView? = null
    private var tts: TextToSpeech? = null

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val listen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val text = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() ?: return@registerForActivityResult
        command(text)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tts = TextToSpeech(this, this)
        Notifier.createChannels(this)
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        if (Server.url(this).isBlank()) showSetup() else showDashboard()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web?.canGoBack() == true) web?.goBack() else finish() }
        })
    }

    private var gender = "male"

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) return
        tts?.language = Locale("en", "IN")
        gender = getSharedPreferences("subatonik", MODE_PRIVATE).getString("voice", "male") ?: "male"
        applyVoice(gender)
    }

    /**
     * Picks a male or female voice from the phone's text-to-speech engine.
     * Google TTS names: en-IN "end" is male; "ahp", "cxx", "ene" are female; en-US/GB codes below.
     */
    private fun applyVoice(g: String) {
        val engine = tts ?: return
        gender = g
        getSharedPreferences("subatonik", MODE_PRIVATE).edit().putString("voice", g).apply()
        val maleCodes = listOf("en-in-x-end", "en-us-x-iom", "en-us-x-tpd", "en-gb-x-gbb", "en-gb-x-gbd", "en-gb-x-rjs", "en-au-x-aub", "en-au-x-aud")
        val femaleCodes = listOf("en-in-x-ahp", "en-in-x-cxx", "en-in-x-ene", "en-us-x-iol", "en-us-x-sfg", "en-us-x-tpc", "en-gb-x-gba", "en-gb-x-gbc", "en-au-x-afh")
        val wanted = if (g == "female") femaleCodes else maleCodes
        val voices = (try { engine.voices?.filter { it.locale.language == "en" && !it.isNetworkConnectionRequired } } catch (_: Exception) { null }).orEmpty()
        val match = wanted.firstNotNullOfOrNull { code -> voices.firstOrNull { it.name.lowercase().startsWith(code) } }
            ?: voices.firstOrNull { it.name.lowercase().contains(if (g == "female") "female" else "#male") }
        if (match != null) { engine.voice = match; engine.setPitch(if (g == "female") 1.05f else 1.0f) }
        else engine.setPitch(if (g == "female") 1.25f else 0.8f) // no gendered voice installed: shift pitch instead
        engine.setSpeechRate(1.03f)
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun showSetup() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(28), dp(64), dp(28), dp(28)); setBackgroundColor(Color.parseColor("#0B111C")) }
        fun label(t: String, size: Float = 15f, color: String = "#8E9AB0") = TextView(this).apply { text = t; textSize = size; setTextColor(Color.parseColor(color)); setPadding(0, dp(6), 0, dp(6)) }
        box.addView(label("subatonik", 30f, "#E8EDF5"))
        box.addView(label("Connect to the dashboard running on your laptop. Both devices must be on the same Wi-Fi. The address is shown on the laptop under Alerts & rules → Connect devices."))
        val url = EditText(this).apply { hint = "http://192.168.1.20:8080"; setText(Server.url(this@MainActivity)); inputType = InputType.TYPE_TEXT_VARIATION_URI; setTextColor(Color.WHITE); setHintTextColor(Color.GRAY) }
        val pin = EditText(this).apply { hint = "PIN (only if you set one)"; setText(Server.pin(this@MainActivity)); inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD; setTextColor(Color.WHITE); setHintTextColor(Color.GRAY) }
        box.addView(label("Server address")); box.addView(url)
        box.addView(label("PIN")); box.addView(pin)
        box.addView(MaterialButton(this).apply {
            text = "Connect"
            setOnClickListener {
                var u = url.text.toString().trim()
                if (u.isBlank()) { url.error = "Enter the laptop address"; return@setOnClickListener }
                if (!u.startsWith("http")) u = "http://$u"
                if (!Regex(":\\d+").containsMatchIn(u.substringAfter("://"))) u = "$u:8080"
                Server.save(this@MainActivity, u, pin.text.toString())
                AlertService.restart(this@MainActivity); showDashboard()
            }
        }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(20) })
        setContentView(box)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showDashboard() {
        AlertService.start(this)
        val root = FrameLayout(this).apply { setBackgroundColor(Color.parseColor("#0B111C")) }
        val w = WebView(this).apply {
            settings.javaScriptEnabled = true; settings.domStorageEnabled = true; settings.mediaPlaybackRequiresUserGesture = false
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onReceivedError(view: WebView?, req: android.webkit.WebResourceRequest?, err: android.webkit.WebResourceError?) {
                    if (req?.isForMainFrame == true) view?.loadData(offlineHtml(), "text/html", "utf-8")
                }
            }
        }
        val project = intent?.getStringExtra("project")
        val pin = java.net.URLEncoder.encode(Server.pin(this), "UTF-8")
        w.loadUrl(Server.url(this) + "/?app=android" + (if (pin.isNotBlank()) "&pin=$pin" else "") + if (!project.isNullOrBlank()) "#/p/$project" else "")
        web = w
        root.addView(w, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        root.addView(FloatingActionButton(this).apply {
            setImageResource(android.R.drawable.ic_btn_speak_now); contentDescription = "Talk to Subatonik"
            backgroundTintList = android.content.res.ColorStateList.valueOf(Color.parseColor("#D08A4E"))
            setOnClickListener { startListening() }
            setOnLongClickListener { showSetup(); true }
        }, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.BOTTOM or Gravity.END).apply { setMargins(dp(20), dp(20), dp(20), dp(28)) })
        setContentView(root)
    }

    private fun offlineHtml() = """<body style="background:#0b111c;color:#e8edf5;font-family:sans-serif;padding:32px">
        <h2>Can't reach the laptop</h2><p style="color:#8e9ab0">Check that the laptop is on, Subatonik is running, and this phone is on the same Wi-Fi.
        Long-press the mic button to change the server address.</p></body>"""

    private fun startListening() {
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
            .putExtra(RecognizerIntent.EXTRA_PROMPT, "Subatonik is listening")
        try { listen.launch(i) } catch (e: Exception) { Toast.makeText(this, "Speech recognition isn't available on this device", Toast.LENGTH_LONG).show() }
    }

    private fun command(text: String) {
        thread {
            val reply = try { Server.post(this, "/api/assistant", JSONObject().put("text", text)) } catch (e: Exception) { JSONObject().put("speech", "I can't reach the laptop right now.") }
            runOnUiThread {
                val speech = reply.optString("speech")
                reply.optString("voice").takeIf { it == "male" || it == "female" }?.let { if (it != gender) applyVoice(it) }
                Toast.makeText(this, speech, Toast.LENGTH_LONG).show()
                tts?.speak(speech, TextToSpeech.QUEUE_FLUSH, null, "reply")
                val a = reply.optJSONObject("action")
                when (a?.optString("type")) {
                    "project" -> web?.loadUrl(Server.url(this) + "/#/p/" + a.optString("id"))
                    "theme" -> web?.evaluateJavascript("localStorage.setItem('sbk.theme','${a.optString("theme")}');location.reload()", null)
                    else -> web?.reload()
                }
            }
        }
    }

    override fun onDestroy() { tts?.shutdown(); super.onDestroy() }
}
