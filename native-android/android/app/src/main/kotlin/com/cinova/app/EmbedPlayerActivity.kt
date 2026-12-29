package com.cinova.app

import android.annotation.SuppressLint
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Isolated landscape Activity hosting ONLY third-party HTTPS embed players (Servers 2-6; vidprime movie-only)
 * that do not provide direct MP4/HLS streams for Media3.
 *
 * The entire CINOVA app UI and Server 1 playback stay 100% native (Rust + Slint + Media3).
 * External links (HTTP 426 update reminder, Google OAuth, JustWatch, portfolio) remain in Chrome.
 */
class EmbedPlayerActivity : AppCompatActivity() {
  companion object {
    const val EXTRA_PAYLOAD_JSON = "cinova_embed_payload_json"
    private const val AUTO_HIDE_DELAY_MS = 3000L
  }

  private data class ProviderItem(val name: String, val url: String, val host: String)

  private lateinit var rootLayout: FrameLayout
  private lateinit var webContainer: FrameLayout
  private lateinit var topBar: LinearLayout
  private lateinit var serverStrip: LinearLayout
  private lateinit var loadingBar: ProgressBar
  private lateinit var errorText: TextView
  private lateinit var fullscreenContainer: FrameLayout

  private var webView: WebView? = null
  private var customView: View? = null
  private var customViewCallback: WebChromeClient.CustomViewCallback? = null
  private val uiHandler = Handler(Looper.getMainLooper())
  private var isPageLoaded = false
  private val hideTopBarRunnable = Runnable { hideTopBar() }

  private val providers = mutableListOf<ProviderItem>()
  private var activeIndex = 0
  private var titleStr = "CINOVA"
  private var subtitleStr = ""

  @SuppressLint("SetJavaScriptEnabled")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    configureImmersiveBars()

    val rawJson = intent.getStringExtra(EXTRA_PAYLOAD_JSON).orEmpty()
    parsePayload(rawJson)

    buildUi()
    setContentView(rootLayout)

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (customView != null) {
          exitCustomFullscreen()
          return
        }
        val wv = webView
        if (wv != null && wv.canGoBack()) {
          wv.goBack()
        } else {
          finish()
        }
      }
    })

    if (providers.isEmpty()) {
      showError("No HTTPS embed servers available for this title.")
      return
    }
    initWebView()
    selectServer(activeIndex.coerceIn(0, providers.lastIndex))
  }

  private fun parsePayload(rawJson: String) {
    val root = runCatching { JSONObject(rawJson) }.getOrNull() ?: return
    titleStr = root.optString("title", "CINOVA").ifBlank { "CINOVA" }
    subtitleStr = root.optString("subtitle", "")
    activeIndex = root.optInt("initialIndex", 0)

    providers.clear()
    val arr = root.optJSONArray("providers") ?: JSONArray()
    for (i in 0 until arr.length()) {
      val obj = arr.optJSONObject(i) ?: continue
      val url = obj.optString("url", "").trim()
      val uri = runCatching { Uri.parse(url) }.getOrNull() ?: continue
      if (!uri.scheme.equals("https", ignoreCase = true)) continue
      val host = uri.host?.lowercase().orEmpty()
      if (host.isBlank()) continue
      val name = obj.optString("name", "Server ${i + 2}").ifBlank { "Server ${i + 2}" }
      providers.add(ProviderItem(name = name, url = url, host = host))
    }
  }

  private fun buildUi() {
    val dp = { v: Int -> (v * resources.displayMetrics.density).toInt() }

    rootLayout = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }

    webContainer = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }
    rootLayout.addView(
      webContainer,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    )

    topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(14), dp(14), dp(14), dp(12))
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.argb(230, 0, 0, 0), Color.argb(128, 0, 0, 0), Color.TRANSPARENT)
      )
    }

    val backBtn = makePillButton("← Back", "#CC0F0B0C", "#F6F2F3", "#33F6F2F3") {
      if (customView != null) exitCustomFullscreen() else finish()
    }
    topBar.addView(backBtn)

    val titleCol = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(12), 0, dp(10), 0)
    }
    val titleView = TextView(this).apply {
      text = titleStr
      setTextColor(Color.parseColor("#F6F2F3"))
      textSize = 14f
      typeface = Typeface.DEFAULT_BOLD
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    titleCol.addView(titleView)
    if (subtitleStr.isNotBlank()) {
      val subView = TextView(this).apply {
        text = subtitleStr
        setTextColor(Color.parseColor("#A89DA0"))
        textSize = 11f
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
      titleCol.addView(subView)
    }
    topBar.addView(
      titleCol,
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    )

    val scroller = HorizontalScrollView(this).apply {
      isHorizontalScrollBarEnabled = false
    }
    serverStrip = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    scroller.addView(serverStrip)
    topBar.addView(
      scroller,
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    )

    rootLayout.addView(
      topBar,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP)
    )

    loadingBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
      isIndeterminate = false
      max = 100
      progressTintList = ColorStateList.valueOf(Color.parseColor("#E0102A"))
      progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#26F6F2F3"))
      visibility = View.GONE
    }
    rootLayout.addView(
      loadingBar,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP)
    )

    errorText = TextView(this).apply {
      setTextColor(Color.parseColor("#F6F2F3"))
      textSize = 14f
      gravity = Gravity.CENTER
      setPadding(dp(24), dp(20), dp(24), dp(20))
      background = GradientDrawable().apply {
        cornerRadius = dp(16).toFloat()
        setColor(Color.parseColor("#EB0F0B0C"))
        setStroke(dp(1), Color.parseColor("#33F6F2F3"))
      }
      visibility = View.GONE
    }
    rootLayout.addView(
      errorText,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER).apply {
        setMargins(dp(24), 0, dp(24), 0)
      }
    )

    fullscreenContainer = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
      visibility = View.GONE
    }
    rootLayout.addView(
      fullscreenContainer,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    )
  }

  private fun makePillButton(
    label: String,
    bgHex: String,
    fgHex: String,
    strokeHex: String = "#33F6F2F3",
    onClick: () -> Unit
  ): TextView {
    val dp = { v: Int -> (v * resources.displayMetrics.density).toInt() }
    return TextView(this).apply {
      text = label
      setTextColor(Color.parseColor(fgHex))
      textSize = 11.5f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      minimumHeight = dp(36)
      setPadding(dp(13), dp(7), dp(13), dp(7))
      val base = GradientDrawable().apply {
        cornerRadius = dp(18).toFloat()
        setColor(Color.parseColor(bgHex))
        setStroke(dp(1), Color.parseColor(strokeHex))
      }
      background = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#33FFFFFF")), base, null)
      setOnTouchListener { v, event ->
        when (event.actionMasked) {
          MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.96f).scaleY(0.96f).setDuration(100L).start()
          MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
            v.animate().scaleX(1f).scaleY(1f).setDuration(160L).start()
        }
        false
      }
      setOnClickListener { onClick() }
    }
  }

  private fun rebuildServerChips() {
    val dp = { v: Int -> (v * resources.displayMetrics.density).toInt() }
    serverStrip.removeAllViews()
    providers.forEachIndexed { idx, item ->
      val active = idx == activeIndex
      val chip = makePillButton(
        label = item.name,
        bgHex = if (active) "#E0102A" else "#CC0F0B0C",
        fgHex = "#F6F2F3",
        strokeHex = if (active) "#4DFFFFFF" else "#33F6F2F3"
      ) {
        if (idx != activeIndex) {
          selectServer(idx)
        }
      }
      val lp = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
      ).apply {
        if (idx > 0) leftMargin = dp(6)
      }
      serverStrip.addView(chip, lp)
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun initWebView() {
    val wv = WebView(this).apply {
      setBackgroundColor(Color.BLACK)
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      settings.mediaPlaybackRequiresUserGesture = false
      settings.loadWithOverviewMode = true
      settings.useWideViewPort = true
      settings.allowFileAccess = false
      settings.allowContentAccess = false
      settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
      settings.setSupportMultipleWindows(true)
      settings.javaScriptCanOpenWindowsAutomatically = false
      settings.cacheMode = WebSettings.LOAD_DEFAULT

      webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
          val uri = request?.url ?: return true
          if (!uri.scheme.equals("https", ignoreCase = true)) {
            return true // Block intent://, market://, javascript:, http:// redirects
          }
          val reqHost = uri.host?.lowercase().orEmpty()
          val currentHost = providers.getOrNull(activeIndex)?.host.orEmpty()
          if (!request.isForMainFrame) {
            return false // Allow HTTPS iframe / media subresources
          }
          if (currentHost.isNotBlank() && isSameOrSubdomain(reqHost, currentHost)) {
            return false
          }
          return true // Block main-frame ad redirects away from the selected embed host
        }

        override fun onPageFinished(view: WebView?, url: String?) {
          loadingBar.visibility = View.GONE
          isPageLoaded = true
          scheduleHideTopBar()
        }
      }

      webChromeClient = object : WebChromeClient() {
        override fun onCreateWindow(
          view: WebView?,
          isDialog: Boolean,
          isUserGesture: Boolean,
          resultMsg: android.os.Message?
        ): Boolean {
          return false // Block all ad/popunder windows
        }

        override fun onProgressChanged(view: WebView?, newProgress: Int) {
          if (newProgress in 1..99) {
            loadingBar.visibility = View.VISIBLE
            loadingBar.progress = newProgress
          } else {
            loadingBar.visibility = View.GONE
          }
        }

        override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
          if (view == null) return
          if (customView != null) {
            callback?.onCustomViewHidden()
            return
          }
          customView = view
          customViewCallback = callback
          uiHandler.removeCallbacks(hideTopBarRunnable)
          topBar.animate().cancel()
          topBar.visibility = View.GONE
          topBar.alpha = 0f
          webContainer.visibility = View.GONE
          fullscreenContainer.addView(
            view,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
          )
          fullscreenContainer.visibility = View.VISIBLE
          configureImmersiveBars()
        }

        override fun onHideCustomView() {
          exitCustomFullscreen()
        }
      }
    }
    webView = wv
    webContainer.addView(
      wv,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    )
  }

  private fun isSameOrSubdomain(host: String, allowedBase: String): Boolean {
    val cleanBase = allowedBase.removePrefix("www.")
    val cleanHost = host.removePrefix("www.")
    return cleanHost == cleanBase || cleanHost.endsWith(".$cleanBase")
  }

  override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
    if (ev != null && customView == null && ::topBar.isInitialized) {
      when (ev.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          showTopBar()
          uiHandler.removeCallbacks(hideTopBarRunnable)
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          if (isPageLoaded && errorText.visibility != View.VISIBLE) {
            scheduleHideTopBar()
          }
        }
      }
    }
    return super.dispatchTouchEvent(ev)
  }

  private fun showTopBar() {
    topBar.animate().cancel()
    if (topBar.visibility != View.VISIBLE) {
      topBar.alpha = 0f
      topBar.visibility = View.VISIBLE
    }
    if (topBar.alpha < 1f) {
      topBar.animate().alpha(1f).setDuration(160L).start()
    }
  }

  private fun hideTopBar() {
    if (customView != null || errorText.visibility == View.VISIBLE || !isPageLoaded) return
    topBar.animate().cancel()
    topBar.animate()
      .alpha(0f)
      .setDuration(240L)
      .withEndAction {
        if (topBar.alpha == 0f) {
          topBar.visibility = View.GONE
        }
      }
      .start()
  }

  private fun scheduleHideTopBar() {
    uiHandler.removeCallbacks(hideTopBarRunnable)
    if (customView == null && isPageLoaded && errorText.visibility != View.VISIBLE) {
      uiHandler.postDelayed(hideTopBarRunnable, AUTO_HIDE_DELAY_MS)
    }
  }

  private fun exitCustomFullscreen() {
    val view = customView ?: return
    fullscreenContainer.removeView(view)
    fullscreenContainer.visibility = View.GONE
    customView = null
    customViewCallback?.onCustomViewHidden()
    customViewCallback = null
    webContainer.visibility = View.VISIBLE
    showTopBar()
    scheduleHideTopBar()
    configureImmersiveBars()
  }

  private fun selectServer(index: Int) {
    val target = providers.getOrNull(index) ?: return
    activeIndex = index
    isPageLoaded = false
    uiHandler.removeCallbacks(hideTopBarRunnable)
    showTopBar()
    errorText.visibility = View.GONE
    loadingBar.visibility = View.VISIBLE
    loadingBar.progress = 10
    rebuildServerChips()
    webView?.stopLoading()
    webView?.loadUrl(target.url)
  }

  private fun showError(msg: String) {
    uiHandler.removeCallbacks(hideTopBarRunnable)
    showTopBar()
    errorText.text = msg
    errorText.visibility = View.VISIBLE
  }

  private fun configureImmersiveBars() {
    WindowCompat.setDecorFitsSystemWindows(window, false)
    val ctrl = WindowInsetsControllerCompat(window, window.decorView)
    ctrl.hide(WindowInsetsCompat.Type.systemBars())
    ctrl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
  }

  override fun onPause() {
    uiHandler.removeCallbacks(hideTopBarRunnable)
    super.onPause()
    webView?.onPause()
  }

  override fun onResume() {
    super.onResume()
    webView?.onResume()
    configureImmersiveBars()
    if (isPageLoaded) {
      scheduleHideTopBar()
    }
  }

  override fun onDestroy() {
    uiHandler.removeCallbacks(hideTopBarRunnable)
    topBar.animate().cancel()
    exitCustomFullscreen()
    webView?.let { wv ->
      wv.stopLoading()
      wv.loadUrl("about:blank")
      (wv.parent as? ViewGroup)?.removeView(wv)
      wv.destroy()
    }
    webView = null
    super.onDestroy()
  }
}
