package com.cinova.app

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.io.ByteArrayInputStream
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : ComponentActivity() {

  private lateinit var rootLayout: FrameLayout
  private lateinit var webContainer: FrameLayout
  private lateinit var fullscreenContainer: FrameLayout
  private lateinit var webView: WebView
  private lateinit var progressBar: ProgressBar
  private lateinit var errorOverlay: LinearLayout

  private var customView: View? = null
  private var customViewCallback: WebChromeClient.CustomViewCallback? = null
  private var lastAttemptedUrl: String? = null
  private var mainFrameFailed = false

  private val appBaseUrl by lazy { getString(R.string.cinova_app_url) }
  private val appHost by lazy { Uri.parse(appBaseUrl).host?.lowercase().orEmpty() }

  private val trustedExternalHosts = setOf(
    "themoviedb.org",
    "www.themoviedb.org",
    "justwatch.com",
    "www.justwatch.com",
    "amal42.pages.dev",
    "vertexx-shop.shopsz.workers.dev",
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be"
  )

  private val blockedAdHosts = setOf(
    "llvpn.com",
    "rtmark.net",
    "luugy.com",
    "intellipopup.com",
    "adsco.re",
    "yamaexchange.com",
    "usrpubtrck.com",
    "dafapromo.com",
    "gpcasla.org",
    "disleksiaindonesia.com",
    "araplhn.org",
    "abscloud.org",
    "mamshirt.com",
    "cottedepiglot.com",
    "wstats.cyou",
    "bingr.one",
    "vinnyvower.cfd",
    "inermimudrocksaut.cfd",
    "4f7xvz4y3kqe6y599.cfd",
    "doubleclick.net",
    "googlesyndication.com",
    "histats.com"
  )

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    WindowCompat.setDecorFitsSystemWindows(window, false)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    buildViews()
    setContentView(rootLayout)
    configureInsets()
    configureWebView()
    configureBackNavigation()

    if (savedInstanceState != null) {
      webView.restoreState(savedInstanceState)
    } else {
      val initialUrl = extractDeepLinkUrl(intent) ?: appBaseUrl
      lastAttemptedUrl = initialUrl
      webView.loadUrl(initialUrl)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val deepLink = extractDeepLinkUrl(intent)
    if (deepLink != null) {
      lastAttemptedUrl = deepLink
      webView.loadUrl(deepLink)
    }
  }

  private fun extractDeepLinkUrl(intent: Intent?): String? {
    if (intent?.action != Intent.ACTION_VIEW) return null
    val data = intent.data ?: return null
    val scheme = data.scheme?.lowercase() ?: return null
    val host = data.host?.lowercase() ?: return null
    return if (scheme == "https" && host == appHost) data.toString() else null
  }

  private fun buildViews() {
    val bgPrimary = Color.parseColor("#0B0B0D")
    val bgSurface = Color.parseColor("#141418")
    val brandRed = Color.parseColor("#E50914")
    val textSecondary = Color.parseColor("#B4B4BC")

    rootLayout = FrameLayout(this).apply {
      setBackgroundColor(bgPrimary)
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    }

    webContainer = FrameLayout(this).apply {
      setBackgroundColor(bgPrimary)
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT
      )
    }

    webView = WebView(this).apply {
      setBackgroundColor(bgSurface)
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT
      )
      setLayerType(View.LAYER_TYPE_HARDWARE, null)
    }

    val progressHeightPx = (3 * resources.displayMetrics.density).toInt().coerceAtLeast(3)
    progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
      max = 100
      progress = 0
      progressTintList = ColorStateList.valueOf(brandRed)
      progressBackgroundTintList = ColorStateList.valueOf(Color.TRANSPARENT)
      visibility = View.GONE
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        progressHeightPx,
        Gravity.TOP
      )
    }

    val padPx = (28 * resources.displayMetrics.density).toInt()
    val btnPadH = (24 * resources.displayMetrics.density).toInt()
    val btnPadV = (12 * resources.displayMetrics.density).toInt()

    errorOverlay = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(bgSurface)
      setPadding(padPx, padPx, padPx, padPx)
      visibility = View.GONE
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT
      )

      addView(TextView(context).apply {
        text = getString(R.string.app_name)
        setTextColor(brandRed)
        textSize = 28f
        setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER
      })

      addView(TextView(context).apply {
        text = getString(R.string.offline_title)
        setTextColor(Color.WHITE)
        textSize = 18f
        setTypeface(typeface, Typeface.BOLD)
        gravity = Gravity.CENTER
        setPadding(0, (16 * resources.displayMetrics.density).toInt(), 0, 0)
      })

      addView(TextView(context).apply {
        text = getString(R.string.offline_message)
        setTextColor(textSecondary)
        textSize = 14f
        gravity = Gravity.CENTER
        setPadding(0, (8 * resources.displayMetrics.density).toInt(), 0, (24 * resources.displayMetrics.density).toInt())
      })

      addView(Button(context).apply {
        text = getString(R.string.retry_button)
        setTextColor(Color.WHITE)
        setBackgroundColor(brandRed)
        setPadding(btnPadH, btnPadV, btnPadH, btnPadV)
        isAllCaps = false
        textSize = 14f
        setOnClickListener {
          errorOverlay.visibility = View.GONE
          mainFrameFailed = false
          val target = lastAttemptedUrl ?: appBaseUrl
          webView.loadUrl(target)
        }
      })
    }

    fullscreenContainer = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
      visibility = View.GONE
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.MATCH_PARENT
      )
    }

    webContainer.addView(webView)
    webContainer.addView(progressBar)
    webContainer.addView(errorOverlay)
    rootLayout.addView(webContainer)
    rootLayout.addView(fullscreenContainer)
  }

  private fun configureInsets() {
    ViewCompat.setOnApplyWindowInsetsListener(webContainer) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      windowInsets
    }
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun configureWebView() {
    val cookieManager = CookieManager.getInstance()
    cookieManager.setAcceptCookie(true)
    cookieManager.setAcceptThirdPartyCookies(webView, true)

    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      databaseEnabled = true
      mediaPlaybackRequiresUserGesture = false
      allowFileAccess = false
      allowContentAccess = true
      loadsImagesAutomatically = true
      useWideViewPort = true
      loadWithOverviewMode = true
      setSupportZoom(false)
      builtInZoomControls = false
      displayZoomControls = false
      setSupportMultipleWindows(true)
      javaScriptCanOpenWindowsAutomatically = false
      mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
      cacheMode = WebSettings.LOAD_DEFAULT
      userAgentString = (userAgentString
        .replace("; wv)", ")")
        .replace("Version/4.0 ", "") + " CinovaApp/$APP_VERSION_NAME").trim()
    }

    webView.addJavascriptInterface(CinovaAppBridge(), "CinovaApp")
    webView.setDownloadListener { url, _, _, _, _ ->
      val parsed = runCatching { Uri.parse(url) }.getOrNull() ?: return@setDownloadListener
      val scheme = parsed.scheme?.lowercase()
      if (scheme == "https" || scheme == "http") {
        openExternalBrowser(parsed)
      }
    }

    webView.webViewClient = object : WebViewClient() {
      override fun shouldInterceptRequest(
        view: WebView?,
        request: WebResourceRequest?
      ): WebResourceResponse? {
        val uri = request?.url ?: return null
        val host = uri.host?.lowercase().orEmpty()
        val path = uri.path?.lowercase().orEmpty()
        if (isBlockedAdHost(host) || path.endsWith("/adcheck.js")) {
          return WebResourceResponse("text/javascript", "utf-8", ByteArrayInputStream(ByteArray(0)))
        }
        return super.shouldInterceptRequest(view, request)
      }

      override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val req = request ?: return false
        if (!req.isForMainFrame) {
          return false
        }
        val uri = req.url ?: return false
        val scheme = uri.scheme?.lowercase() ?: return true
        val host = uri.host?.lowercase() ?: return true

        if ((scheme == "https" || scheme == "http") &&
          ((req.hasGesture() && (isDownloadOrUpdateUri(uri) || isTrustedExternalHost(host))) ||
            uri.path?.lowercase()?.endsWith(".apk") == true)
        ) {
          openExternalBrowser(uri)
          return true
        }

        if (scheme == "https" && host == appHost) {
          return false
        }

        // Block external top-frame ad hijacks and unexpected redirects
        return true
      }

      override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
        super.onPageStarted(view, url, favicon)
        if (!url.isNullOrBlank() && url != "about:blank") {
          lastAttemptedUrl = url
        }
        mainFrameFailed = false
        errorOverlay.visibility = View.GONE
      }

      override fun onPageFinished(view: WebView?, url: String?) {
        super.onPageFinished(view, url)
        progressBar.visibility = View.GONE
        CookieManager.getInstance().flush()
      }

      override fun onReceivedError(
        view: WebView?,
        request: WebResourceRequest?,
        error: WebResourceError?
      ) {
        super.onReceivedError(view, request, error)
        if (request?.isForMainFrame == true) {
          mainFrameFailed = true
          progressBar.visibility = View.GONE
          errorOverlay.visibility = View.VISIBLE
        }
      }
    }

    webView.webChromeClient = object : WebChromeClient() {
      override fun onProgressChanged(view: WebView?, newProgress: Int) {
        if (mainFrameFailed) return
        if (newProgress in 1..99) {
          progressBar.visibility = View.VISIBLE
          progressBar.progress = newProgress
        } else {
          progressBar.visibility = View.GONE
        }
      }

      override fun onCreateWindow(
        view: WebView?,
        isDialog: Boolean,
        isUserGesture: Boolean,
        resultMsg: Message?
      ): Boolean {
        if (!isUserGesture) return false
        val hit = view?.hitTestResult
        val extra = hit?.extra
        if ((hit?.type == WebView.HitTestResult.SRC_ANCHOR_TYPE ||
            hit?.type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) &&
          !extra.isNullOrBlank()
        ) {
          val uri = Uri.parse(extra)
          val host = uri.host?.lowercase().orEmpty()
          if (isDownloadOrUpdateUri(uri) || isTrustedExternalHost(host)) {
            openExternalBrowser(uri)
            return false
          }
          if (host == appHost) {
            view.loadUrl(extra)
            return false
          }
        }
        // Block popup/popunder windows from third-party video embeds
        return false
      }

      override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
        val incoming = view ?: run {
          callback?.onCustomViewHidden()
          return
        }
        if (customView != null) {
          callback?.onCustomViewHidden()
          return
        }
        customView = incoming
        customViewCallback = callback
        fullscreenContainer.addView(
          incoming,
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
          )
        )
        fullscreenContainer.visibility = View.VISIBLE
        webContainer.visibility = View.GONE
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        WindowInsetsControllerCompat(window, fullscreenContainer).apply {
          systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          hide(WindowInsetsCompat.Type.systemBars())
        }
      }

      override fun onHideCustomView() {
        exitFullscreen()
      }
    }
  }

  private fun isBlockedAdHost(host: String): Boolean {
    if (host.isEmpty()) return false
    return blockedAdHosts.any { host == it || host.endsWith(".$it") }
  }

  private fun isTrustedExternalHost(host: String): Boolean {
    if (host in trustedExternalHosts) return true
    return trustedExternalHosts.any { host.endsWith(".$it") }
  }

  private fun isDownloadOrUpdateUri(uri: Uri): Boolean {
    val host = uri.host?.lowercase().orEmpty()
    if (host != appHost) return false
    val path = uri.path?.lowercase().orEmpty().trimEnd('/')
    return path == "/download" ||
      path == "/download-app" ||
      path == "/download app" ||
      path == "/download%20app" ||
      path.endsWith(".apk") ||
      uri.getQueryParameter("external") == "1"
  }

  private fun openExternalBrowser(uri: Uri) {
    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
      addCategory(Intent.CATEGORY_BROWSABLE)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    val probeIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).apply {
      addCategory(Intent.CATEGORY_BROWSABLE)
    }
    val candidates = packageManager.queryIntentActivities(probeIntent, 0)
      .mapNotNull { it.activityInfo?.packageName }
      .filter { it != packageName }
    val preferredPackage = when {
      "com.android.chrome" in candidates -> "com.android.chrome"
      else -> {
        val defaultPkg = packageManager.resolveActivity(probeIntent, 0)?.activityInfo?.packageName
        if (defaultPkg != null && defaultPkg != packageName) defaultPkg
        else candidates.firstOrNull()
      }
    }
    if (preferredPackage != null) {
      intent.setPackage(preferredPackage)
    }
    runCatching {
      startActivity(intent)
    }.onFailure {
      runCatching {
        startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }
  }

  private fun exitFullscreen() {
    val current = customView ?: return
    fullscreenContainer.removeView(current)
    fullscreenContainer.visibility = View.GONE
    webContainer.visibility = View.VISIBLE
    customView = null
    customViewCallback?.onCustomViewHidden()
    customViewCallback = null
    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    WindowInsetsControllerCompat(window, rootLayout).show(WindowInsetsCompat.Type.systemBars())
  }

  private fun configureBackNavigation() {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (customView != null) {
          exitFullscreen()
          return
        }
        if (webView.canGoBack()) {
          webView.goBack()
          return
        }
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
      }
    })
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    webView.saveState(outState)
  }

  override fun onResume() {
    super.onResume()
    webView.onResume()
    webView.resumeTimers()
  }

  override fun onPause() {
    CookieManager.getInstance().flush()
    webView.onPause()
    super.onPause()
  }

  companion object {
    private const val APP_VERSION_CODE = 5
    private const val APP_VERSION_NAME = "1.4.0"
  }

  private inner class CinovaAppBridge {
    @JavascriptInterface
    fun getVersionCode(): Int = APP_VERSION_CODE

    @JavascriptInterface
    fun getVersionName(): String = APP_VERSION_NAME

    @JavascriptInterface
    fun openInBrowser(url: String?): Boolean {
      val trimmed = url?.trim().orEmpty()
      if (trimmed.isEmpty()) return false
      val parsed = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return false
      val scheme = parsed.scheme?.lowercase()
      if (scheme != "https" && scheme != "http") return false
      runOnUiThread {
        openExternalBrowser(parsed)
      }
      return true
    }
  }

  override fun onDestroy() {
    if (customView != null) {
      exitFullscreen()
    }
    webView.stopLoading()
    webView.webChromeClient = null
    (webView.parent as? ViewGroup)?.removeView(webView)
    webView.destroy()
    super.onDestroy()
  }
}
