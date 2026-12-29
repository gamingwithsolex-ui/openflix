package com.cinova.app

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object CinovaBridge {
  private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
  private const val KEY_ALIAS = "cinova_vault_aes256_v1"
  private const val PREFS_NAME = "cinova_secure_vault"
  private const val CHANNEL_ID = "cinova_releases"
  private const val GCM_TAG_BITS = 128

  @Volatile
  var splashReady = AtomicBoolean(false)

  @Volatile
  private var mainActivityRef: WeakReference<MainActivity>? = null

  @Volatile
  private var playerActivityRef: WeakReference<PlayerActivity>? = null

  @Volatile
  private var appContextRef: Context? = null

  fun attachMainActivity(activity: MainActivity) {
    appContextRef = activity.applicationContext
    mainActivityRef = WeakReference(activity)
  }

  fun attachPlayerActivity(activity: PlayerActivity?) {
    playerActivityRef = if (activity != null) WeakReference(activity) else null
  }

  @JvmStatic
  fun currentMainActivity(): MainActivity? = mainActivityRef?.get()

  @JvmStatic
  fun currentPlayerActivity(): PlayerActivity? = playerActivityRef?.get()

  @JvmStatic
  fun markUiReady() {
    splashReady.set(true)
  }

  // --- Native Rust JNI callbacks implemented in cinova_native (android_bridge.rs) ---

  @JvmStatic
  external fun nativeSetEnvPaths(filesDir: String, cacheDir: String, initialOnline: Boolean)

  @JvmStatic
  external fun nativeSetSafeInsets(topDp: Float, bottomDp: Float, density: Float)

  @JvmStatic
  external fun nativeOnAuthTicket(ticket: String)

  @JvmStatic
  external fun nativeOnBiometricResult(success: Boolean, errorMessage: String)

  @JvmStatic
  external fun nativeOnSaveProgress(
    mediaType: String,
    tmdbId: Long,
    season: Int,
    episode: Int,
    currentTimeSec: Double,
    durationSec: Double,
    title: String,
    episodeTitle: String,
    posterPath: String,
    backdropPath: String,
    stillPath: String,
    releaseDate: String,
    voteAverage: Double,
    forceSync: Boolean
  )

  @JvmStatic
  external fun nativeOnWatchStart(
    mediaType: String,
    tmdbId: Long,
    season: Int,
    episode: Int,
    title: String,
    episodeTitle: String,
    posterPath: String,
    backdropPath: String,
    stillPath: String,
    releaseDate: String,
    voteAverage: Double
  )

  @JvmStatic
  external fun nativeOnPlaybackEnded(mediaType: String, tmdbId: Long, season: Int, episode: Int)

  @JvmStatic
  external fun nativeOnPlayerClosed()

  @JvmStatic
  external fun nativeOnRequestDubSwitch(
    tmdbId: Long,
    mediaType: String,
    season: Int,
    episode: Int,
    subjectId: String,
    detailPath: String
  )

  @JvmStatic
  external fun nativeOnRequestNextEpisode(tvId: Long, currentSeason: Int, currentEpisode: Int)

  @JvmStatic
  external fun nativeOnConnectivityChanged(online: Boolean)

  @JvmStatic
  external fun nativeOnAppResumed()

  @JvmStatic
  external fun nativeOnBackPressed()

  @JvmStatic
  external fun nativeSetReduceMotion(enabled: Boolean)

  // --- Android Keystore AES-256-GCM Encrypted Vault ---

  @Synchronized
  private fun getOrCreateKey(): SecretKey {
    val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
    val existing = ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
    if (existing != null) return existing.secretKey

    val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
    val spec = KeyGenParameterSpec.Builder(
      KEY_ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    keyGen.init(spec)
    return keyGen.generateKey()
  }

  @JvmStatic
  fun vaultSave(key: String, value: String): Boolean {
    val ctx = appContextRef ?: mainActivityRef?.get()?.applicationContext ?: return false
    return runCatching {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
      val iv = cipher.iv
      val ciphertext = cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8))
      val packed =
        Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ciphertext, Base64.NO_WRAP)
      ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putString(key, packed)
        .apply()
      true
    }.getOrDefault(false)
  }

  @JvmStatic
  fun vaultLoad(key: String): String {
    val ctx = appContextRef ?: mainActivityRef?.get()?.applicationContext ?: return ""
    val packed = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(key, null)
      ?: return ""
    return runCatching {
      val parts = packed.split(':', limit = 2)
      if (parts.size != 2) return ""
      val iv = Base64.decode(parts[0], Base64.NO_WRAP)
      val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
      String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
    }.getOrElse {
      vaultClear(key)
      ""
    }
  }

  @JvmStatic
  fun vaultClear(key: String) {
    val ctx = appContextRef ?: mainActivityRef?.get()?.applicationContext ?: return
    ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .remove(key)
      .apply()
  }

  // --- Platform Utilities ---

  @JvmStatic
  fun isNetworkOnline(context: Context): Boolean {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
    val active = cm.activeNetwork ?: return false
    val caps = cm.getNetworkCapabilities(active) ?: return false
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
      (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
        caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
  }

  @JvmStatic
  fun openExternalUrl(context: Context, rawUrl: String): Boolean {
    val trimmed = rawUrl.trim()
    val uri = runCatching { Uri.parse(trimmed) }.getOrNull() ?: return false
    val scheme = uri.scheme?.lowercase()
    if (scheme != "https" && scheme != "http") return false

    return runCatching {
      val colors = CustomTabColorSchemeParams.Builder()
        .setToolbarColor(Color.parseColor("#080808"))
        .setNavigationBarColor(Color.parseColor("#080808"))
        .build()
      val customTabs = CustomTabsIntent.Builder()
        .setDefaultColorSchemeParams(colors)
        .setShowTitle(true)
        .build()
      if (context !is Activity) {
        customTabs.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      customTabs.launchUrl(context, uri)
      true
    }.recoverCatching {
      val intent = Intent(Intent.ACTION_VIEW, uri).apply {
        addCategory(Intent.CATEGORY_BROWSABLE)
        if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }.getOrDefault(false)
  }

  @JvmStatic
  fun copyText(context: Context, label: String, text: String): Boolean {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
    return true
  }

  @JvmStatic
  fun shareText(context: Context, title: String, text: String) {
    val shareIntent = Intent(Intent.ACTION_SEND).apply {
      type = "text/plain"
      putExtra(Intent.EXTRA_SUBJECT, title)
      putExtra(Intent.EXTRA_TEXT, text)
    }
    val chooser = Intent.createChooser(shareIntent, title)
    if (context !is Activity) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(chooser)
  }

  @JvmStatic
  fun ensureNotificationChannel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (nm.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          context.getString(R.string.player_channel_name),
          NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
          description = context.getString(R.string.player_channel_desc)
          enableLights(true)
          lightColor = Color.parseColor("#E50914")
        }
        nm.createNotificationChannel(channel)
      }
    }
  }

  @JvmStatic
  fun postNotification(context: Context, notifId: Int, title: String, body: String): Boolean {
    ensureNotificationChannel(context)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
      PackageManager.PERMISSION_GRANTED
    ) {
      return false
    }
    val launchIntent = Intent(context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pi = PendingIntent.getActivity(
      context,
      notifId,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val notif = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_launcher_foreground)
      .setColor(Color.parseColor("#E50914"))
      .setContentTitle(title)
      .setContentText(body)
      .setAutoCancel(true)
      .setContentIntent(pi)
      .build()
    NotificationManagerCompat.from(context).notify(notifId, notif)
    return true
  }

  @JvmStatic
  fun requestNotificationsPermissionIfNeeded(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) !=
      PackageManager.PERMISSION_GRANTED
    ) {
      ActivityCompat.requestPermissions(
        activity,
        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
        1041
      )
    }
  }
}
