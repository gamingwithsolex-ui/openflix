package com.cinova.app

import android.app.NativeActivity
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.biometric.BiometricManager
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : NativeActivity() {
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var backInvokedCallback: OnBackInvokedCallback? = null
  private var lastBackDispatchMs: Long = 0L
  private val handler = Handler(Looper.getMainLooper())

  companion object {
    private val TICKET_RE = Regex("^[a-fA-F0-9]{64}$")

    init {
      System.loadLibrary("cinova_native")
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    val splash = installSplashScreen()
    splash.setKeepOnScreenCondition { !CinovaBridge.splashReady.get() }
    handler.postDelayed({ CinovaBridge.markUiReady() }, 1800L)

    super.onCreate(savedInstanceState)
    CinovaBridge.attachMainActivity(this)
    CinovaBridge.ensureNotificationChannel(this)

    configureEdgeToEdge()
    CinovaBridge.nativeSetEnvPaths(
      filesDir.absolutePath,
      cacheDir.absolutePath,
      CinovaBridge.isNetworkOnline(this)
    )
    dispatchSafeInsets()
    dispatchReduceMotion()
    registerConnectivityWatcher()
    registerBackHandler()
    handleDeepLinkIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    CinovaBridge.attachMainActivity(this)
    CinovaBridge.nativeOnConnectivityChanged(CinovaBridge.isNetworkOnline(this))
    CinovaBridge.nativeOnAppResumed()
    dispatchReduceMotion()
    dispatchSafeInsets()
    ViewCompat.requestApplyInsets(window.decorView)
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      dispatchSafeInsets()
      ViewCompat.requestApplyInsets(window.decorView)
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    window.decorView.post {
      dispatchSafeInsets()
      ViewCompat.requestApplyInsets(window.decorView)
    }
  }

  override fun onNewIntent(intent: Intent?) {
    super.onNewIntent(intent)
    if (intent != null) {
      setIntent(intent)
      handleDeepLinkIntent(intent)
    }
  }

  override fun onDestroy() {
    unregisterBackHandler()
    unregisterConnectivityWatcher()
    super.onDestroy()
  }

  private fun registerBackHandler() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val cb = OnBackInvokedCallback { dispatchBackOnce() }
      backInvokedCallback = cb
      onBackInvokedDispatcher.registerOnBackInvokedCallback(
        OnBackInvokedDispatcher.PRIORITY_DEFAULT,
        cb
      )
    }
  }

  private fun unregisterBackHandler() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      backInvokedCallback?.let { runCatching { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) } }
      backInvokedCallback = null
    }
  }

  private fun hideImeIfVisible(): Boolean {
    val compat = ViewCompat.getRootWindowInsets(window.decorView) ?: return false
    if (!compat.isVisible(WindowInsetsCompat.Type.ime())) return false
    WindowInsetsControllerCompat(window, window.decorView).hide(WindowInsetsCompat.Type.ime())
    return true
  }

  private fun dispatchBackOnce() {
    if (hideImeIfVisible()) return
    val now = SystemClock.uptimeMillis()
    if (now - lastBackDispatchMs < 150L) return
    lastBackDispatchMs = now
    CinovaBridge.nativeOnBackPressed()
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_BACK) {
      if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
        dispatchBackOnce()
      }
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  @Deprecated("Handled via OnBackInvokedCallback on API 33+")
  override fun onBackPressed() {
    dispatchBackOnce()
  }

  @Suppress("unused")
  fun finishMainActivity() {
    runOnUiThread { finish() }
  }

  private fun configureEdgeToEdge() {
    WindowCompat.setDecorFitsSystemWindows(window, false)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes.layoutInDisplayCutoutMode =
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }
    if (Build.VERSION.SDK_INT < 35) {
      @Suppress("DEPRECATION")
      window.statusBarColor = Color.TRANSPARENT
      @Suppress("DEPRECATION")
      window.navigationBarColor = Color.TRANSPARENT
    }
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { v: View, compat: WindowInsetsCompat ->
      dispatchSafeInsets(compat)
      ViewCompat.onApplyWindowInsets(v, compat)
    }
    // Dispatch immediately (with status_bar_height fallback) and again once attached
    dispatchSafeInsets()
    window.decorView.post {
      dispatchSafeInsets()
      ViewCompat.requestApplyInsets(window.decorView)
    }
  }

  private fun dispatchReduceMotion() {
    val scale = runCatching {
      Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1.0f)
    }.getOrDefault(1.0f)
    CinovaBridge.nativeSetReduceMotion(scale == 0.0f)
  }

  private fun fallbackDimenPx(name: String): Int {
    val resId = resources.getIdentifier(name, "dimen", "android")
    return if (resId > 0) resources.getDimensionPixelSize(resId) else 0
  }

  private fun dispatchSafeInsets(provided: WindowInsetsCompat? = null) {
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val compat = provided ?: ViewCompat.getRootWindowInsets(window.decorView)
    val statusTop = compat?.getInsets(WindowInsetsCompat.Type.statusBars())?.top ?: 0
    val cutoutTop = compat?.displayCutout?.safeInsetTop ?: 0
    val navBottom = compat?.getInsets(WindowInsetsCompat.Type.navigationBars())?.bottom ?: 0
    val cutoutBottom = compat?.displayCutout?.safeInsetBottom ?: 0
    val imeBottom = compat?.getInsets(WindowInsetsCompat.Type.ime())?.bottom ?: 0

    val resolvedTopPx = when {
      statusTop > 0 || cutoutTop > 0 -> maxOf(statusTop, cutoutTop)
      else -> fallbackDimenPx("status_bar_height")
    }
    val resolvedBottomPx = maxOf(navBottom, cutoutBottom, imeBottom)

    CinovaBridge.nativeSetSafeInsets(
      resolvedTopPx / density,
      resolvedBottomPx / density,
      density
    )
  }

  private fun registerConnectivityWatcher() {
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        CinovaBridge.nativeOnConnectivityChanged(true)
      }

      override fun onLost(network: Network) {
        handler.postDelayed({
          CinovaBridge.nativeOnConnectivityChanged(CinovaBridge.isNetworkOnline(this@MainActivity))
        }, 300L)
      }

      override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
        val ok = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        CinovaBridge.nativeOnConnectivityChanged(ok)
      }
    }
    networkCallback = callback
    runCatching { cm.registerDefaultNetworkCallback(callback) }
  }

  private fun unregisterConnectivityWatcher() {
    val cb = networkCallback ?: return
    networkCallback = null
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    runCatching { cm.unregisterNetworkCallback(cb) }
  }

  private fun handleDeepLinkIntent(intent: Intent?) {
    val data: Uri = intent?.data ?: return
    val ticket = data.getQueryParameter("app_auth_ticket")?.trim().orEmpty()
    if (TICKET_RE.matches(ticket)) {
      CinovaBridge.nativeOnAuthTicket(ticket.lowercase())
    }
  }

  // --- Methods invoked from Rust via JNI ---

  @Suppress("unused")
  fun launchNativePlayer(payloadJson: String) {
    runOnUiThread {
      val intent = Intent(this, PlayerActivity::class.java).apply {
        putExtra(PlayerActivity.EXTRA_PAYLOAD_JSON, payloadJson)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
    }
  }

  @Suppress("unused")
  fun updateNativePlayerPayload(payloadJson: String) {
    CinovaBridge.currentPlayerActivity()?.applyUpdatedPayloadFromRust(payloadJson)
  }

  @Suppress("unused")
  fun launchEmbedPlayer(payloadJson: String) {
    runOnUiThread {
      val intent = Intent(this, EmbedPlayerActivity::class.java).apply {
        putExtra(EmbedPlayerActivity.EXTRA_PAYLOAD_JSON, payloadJson)
      }
      startActivity(intent)
    }
  }

  @Suppress("unused")
  fun isBiometricAvailable(): Boolean {
    val bm = BiometricManager.from(this)
    val strongOrWeak = BiometricManager.Authenticators.BIOMETRIC_STRONG or
      BiometricManager.Authenticators.BIOMETRIC_WEAK
    return bm.canAuthenticate(strongOrWeak) == BiometricManager.BIOMETRIC_SUCCESS
  }

  @Suppress("unused")
  fun launchBiometricPrompt(title: String, subtitle: String) {
    runOnUiThread {
      val intent = Intent(this, BiometricActivity::class.java).apply {
        putExtra(BiometricActivity.EXTRA_TITLE, title)
        putExtra(BiometricActivity.EXTRA_SUBTITLE, subtitle)
      }
      startActivity(intent)
    }
  }

  @Suppress("unused")
  fun openBrowserUrl(url: String): Boolean {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      return CinovaBridge.openExternalUrl(this, url)
    }
    var launched = false
    val latch = java.util.concurrent.CountDownLatch(1)
    runOnUiThread {
      try {
        launched = CinovaBridge.openExternalUrl(this, url)
      } finally {
        latch.countDown()
      }
    }
    runCatching { latch.await(3, java.util.concurrent.TimeUnit.SECONDS) }
    return launched
  }

  @Suppress("unused")
  fun copyToClipboard(label: String, text: String) {
    runOnUiThread { CinovaBridge.copyText(this, label, text) }
  }

  @Suppress("unused")
  fun shareTextPayload(title: String, text: String) {
    runOnUiThread { CinovaBridge.shareText(this, title, text) }
  }

  @Suppress("unused")
  fun postNotification(notifId: Int, title: String, body: String) {
    runOnUiThread { CinovaBridge.postNotification(this, notifId, title, body) }
  }

  @Suppress("unused")
  fun requestNotificationsPermission() {
    runOnUiThread { CinovaBridge.requestNotificationsPermissionIfNeeded(this) }
  }

  @Suppress("unused")
  fun vaultSave(key: String, value: String): Boolean = CinovaBridge.vaultSave(key, value)

  @Suppress("unused")
  fun vaultLoad(key: String): String = CinovaBridge.vaultLoad(key)

  @Suppress("unused")
  fun vaultClear(key: String) = CinovaBridge.vaultClear(key)

  @Suppress("unused")
  fun markUiReady() = CinovaBridge.markUiReady()
}
