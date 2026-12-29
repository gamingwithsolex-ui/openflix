package com.cinova.app

import android.app.AlertDialog
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.Icon
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.Rational
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RadioButton
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.DefaultTimeBar
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.io.EOFException
import kotlin.math.min

/**
 * Dedicated Jetpack Media3 ExoPlayer Activity supporting:
 * - Bounded 1MB HTTP/206 range streaming over /api/streams/media (preventing Cloudflare open-range truncation)
 * - WebVTT subtitle tracks with custom track selection
 * - Audio dub switching & quality selection (2160p/1080p/720p/480p) with automatic step-down
 * - Playback speeds (0.75x - 2.0x), MediaSession notifications, and native Picture-in-Picture
 * - Bidirectional JNI progress persistence into SQLite + cloud sync
 */
@OptIn(UnstableApi::class)
class PlayerActivity : AppCompatActivity() {
  companion object {
    const val EXTRA_PAYLOAD_JSON = "cinova_player_payload_json"
    private const val ACTION_PIP_CONTROL = "com.cinova.app.PIP_CONTROL"
    private const val EXTRA_CONTROL_TYPE = "control_type"
    private const val CTRL_PLAY_PAUSE = 1
    private const val CTRL_NEXT = 2
  }

  private fun appVersionName(): String =
    runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull().orEmpty()

  private fun appVersionCode(): Long =
    runCatching {
      val info = packageManager.getPackageInfo(packageName, 0)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.longVersionCode
      } else {
        @Suppress("DEPRECATION")
        info.versionCode.toLong()
      }
    }.getOrDefault(0L)

  private fun appUserAgent(): String {
    val ver = appVersionName().ifBlank { "unknown" }
    return "CinovaApp/$ver (Android; Native Rust)"
  }

  private data class SourceItem(val label: String, val url: String, val mimeType: String)
  private data class SubtitleItem(val lang: String, val label: String, val url: String)
  private data class DubItem(val subjectId: String, val detailPath: String, val label: String, val original: Boolean)

  private enum class AspectMode(val label: String, val shortLabel: String) {
    BEST_FIT("Best Fit", "Best Fit"),
    FIT_SCREEN("Fit Screen", "Fit"),
    FILL("Fill", "Fill"),
    NONE("None", "None"),
  }

  private lateinit var rootLayout: FrameLayout
  private lateinit var playerView: PlayerView
  private lateinit var topOverlay: LinearLayout
  private lateinit var titleText: TextView
  private lateinit var subtitleHeaderText: TextView
  private lateinit var qualityBtn: TextView
  private lateinit var aspectBtn: TextView
  private lateinit var audioBtn: TextView
  private lateinit var captionsBtn: TextView
  private lateinit var speedBtn: TextView
  private lateinit var rotateBtn: TextView
  private lateinit var pipBtn: TextView
  private lateinit var loadingSpinner: ProgressBar
  private lateinit var errorPanel: LinearLayout
  private lateinit var errorText: TextView
  private lateinit var nextEpisodeBanner: LinearLayout
  private lateinit var nextEpisodeTitle: TextView

  private var exoPlayer: ExoPlayer? = null
  private var mediaSession: MediaSession? = null

  private val handler = Handler(Looper.getMainLooper())
  private var mediaType = "movie"
  private var tmdbId = 0L
  private var season = 1
  private var episode = 1
  private var title = "CINOVA"
  private var episodeTitle = ""
  private var posterPath = ""
  private var backdropPath = ""
  private var stillPath = ""
  private var releaseDate = ""
  private var voteAverage = 0.0
  private var resumePositionMs = 0L
  private var autoplayNext = true
  private var trailerUrl = ""
  private var sessionCookie = ""

  private val sources = mutableListOf<SourceItem>()
  private val subtitles = mutableListOf<SubtitleItem>()
  private val dubs = mutableListOf<DubItem>()
  private var selectedSourceIndex = 0
  private var activeDubId = ""
  private var selectedSubtitleIndex = 0 // 0 if available, -1 = off
  private var currentSpeedIndex = 1 // 1.0x
  private val speeds = floatArrayOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
  private var watchRecorded = false
  private var isLandscapeLocked = true
  private var aspectMode = AspectMode.BEST_FIT
  private var lastVideoWidth = 0
  private var lastVideoHeight = 0
  private var lastPixelRatio = 1f
  private var nextPayloadJson: String? = null
  private var nextEpisodeCountdown = -1

  private val progressTicker = object : Runnable {
    override fun run() {
      val p = exoPlayer
      if (p != null && p.isPlaying) {
        sendProgressToRust(forceSync = false)
      }
      handler.postDelayed(this, 15_000L)
    }
  }

  private val nextEpisodeTicker = object : Runnable {
    override fun run() {
      if (nextEpisodeCountdown > 0 && nextPayloadJson != null) {
        nextEpisodeCountdown -= 1
        nextEpisodeTitle.text = "Up Next in ${nextEpisodeCountdown}s"
        if (nextEpisodeCountdown == 0) {
          applyNextEpisodeNow()
        } else {
          handler.postDelayed(this, 1000L)
        }
      }
    }
  }

  private val pipReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action != ACTION_PIP_CONTROL) return
      when (intent.getIntExtra(EXTRA_CONTROL_TYPE, 0)) {
        CTRL_PLAY_PAUSE -> exoPlayer?.let { p -> if (p.isPlaying) p.pause() else p.play() }
        CTRL_NEXT -> CinovaBridge.nativeOnRequestNextEpisode(tmdbId, season, episode)
      }
      updatePipParams()
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    CinovaBridge.attachPlayerActivity(this)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    configureFullscreenSystemBars()

    buildUi()
    setContentView(rootLayout)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      registerReceiver(pipReceiver, IntentFilter(ACTION_PIP_CONTROL), RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("UnspecifiedRegisterReceiverFlag")
      registerReceiver(pipReceiver, IntentFilter(ACTION_PIP_CONTROL))
    }

    val payloadJson = intent.getStringExtra(EXTRA_PAYLOAD_JSON).orEmpty()
    if (payloadJson.isBlank()) {
      showFatalError("No playable stream metadata was provided.")
      return
    }
    parseAndLoadPayload(payloadJson, preservePosition = false)
    handler.postDelayed(progressTicker, 15_000L)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    val payloadJson = intent.getStringExtra(EXTRA_PAYLOAD_JSON).orEmpty()
    if (payloadJson.isNotBlank()) {
      parseAndLoadPayload(payloadJson, preservePosition = false)
    }
  }

  fun applyUpdatedPayloadFromRust(payloadJson: String) {
    runOnUiThread {
      if (isFinishing || isDestroyed) return@runOnUiThread
      val parsed = runCatching { JSONObject(payloadJson) }.getOrNull() ?: return@runOnUiThread
      if (parsed.optBoolean("isPreloadedNext", false)) {
        nextPayloadJson = payloadJson
        showNextEpisodeOverlay(parsed.optString("episodeHeading", "Next Episode"))
      } else {
        val preserve = parsed.optBoolean("preservePosition", true)
        parseAndLoadPayload(payloadJson, preservePosition = preserve)
      }
    }
  }

  private fun parseAndLoadPayload(rawJson: String, preservePosition: Boolean) {
    val root = runCatching { JSONObject(rawJson) }.getOrNull()
    if (root == null) {
      showFatalError("Corrupt playback configuration.")
      return
    }

    val oldPos = if (preservePosition) exoPlayer?.currentPosition ?: 0L else 0L
    mediaType = root.optString("mediaType", "movie")
    tmdbId = root.optLong("tmdbId", 0L)
    season = root.optInt("season", 1)
    episode = root.optInt("episode", 1)
    title = root.optString("title", "CINOVA")
    episodeTitle = root.optString("episodeTitle", "")
    posterPath = root.optString("posterPath", "")
    backdropPath = root.optString("backdropPath", "")
    stillPath = root.optString("stillPath", "")
    releaseDate = root.optString("releaseDate", "")
    voteAverage = root.optDouble("voteAverage", 0.0)
    autoplayNext = root.optBoolean("autoplayNextEpisode", true)
    trailerUrl = root.optString("trailerUrl", "")
    sessionCookie = root.optString("sessionCookie", "")
    activeDubId = root.optString("subjectId", "")
    resumePositionMs = if (preservePosition && oldPos > 1000L) {
      oldPos
    } else {
      (root.optDouble("resumeSeconds", 0.0) * 1000.0).toLong().coerceAtLeast(0L)
    }

    sources.clear()
    val srcArr = root.optJSONArray("sources") ?: JSONArray()
    for (i in 0 until srcArr.length()) {
      val s = srcArr.optJSONObject(i) ?: continue
      val u = s.optString("url", "")
      if (u.isNotBlank()) {
        sources.add(SourceItem(s.optString("label", "Auto"), u, s.optString("mimeType", "")))
      }
    }

    subtitles.clear()
    val subArr = root.optJSONArray("subtitles") ?: JSONArray()
    for (i in 0 until subArr.length()) {
      val s = subArr.optJSONObject(i) ?: continue
      val u = s.optString("url", "")
      if (u.isNotBlank()) {
        subtitles.add(SubtitleItem(s.optString("lang", "en"), s.optString("label", "Subtitles"), u))
      }
    }

    dubs.clear()
    val dubArr = root.optJSONArray("dubs") ?: JSONArray()
    for (i in 0 until dubArr.length()) {
      val d = dubArr.optJSONObject(i) ?: continue
      val sid = d.optString("subjectId", "")
      if (sid.isNotBlank()) {
        dubs.add(DubItem(sid, d.optString("detailPath", ""), d.optString("label", "Audio"), d.optBoolean("original", false)))
      }
    }

    selectedSourceIndex = pickPreferredSourceIndex()
    selectedSubtitleIndex = if (subtitles.isNotEmpty()) 0 else -1
    nextPayloadJson = null
    nextEpisodeBanner.visibility = View.GONE
    errorPanel.visibility = View.GONE
    watchRecorded = false

    updateHeaderLabels()
    if (sources.isEmpty()) {
      showFatalError(root.optString("error", "No direct native streams are currently available for this title."))
      return
    }
    startPlaybackAt(selectedSourceIndex, resumePositionMs)
  }

  private fun pickPreferredSourceIndex(): Int {
    if (sources.size <= 1) return 0
    val i720 = sources.indexOfFirst { it.label.contains("720p", ignoreCase = true) }
    if (i720 >= 0) return i720
    val i1080 = sources.indexOfFirst { it.label.contains("1080p", ignoreCase = true) }
    if (i1080 >= 0) return i1080
    val i480 = sources.indexOfFirst { it.label.contains("480p", ignoreCase = true) }
    if (i480 >= 0) return i480
    return 0
  }

  private fun startPlaybackAt(index: Int, seekMs: Long) {
    val src = sources.getOrNull(index) ?: run {
      showFatalError("Unable to find a playable stream source.")
      return
    }
    selectedSourceIndex = index
    loadingSpinner.visibility = View.VISIBLE
    errorPanel.visibility = View.GONE
    updateHeaderLabels()

    val player = ensurePlayer()
    val itemBuilder = MediaItem.Builder().setUri(Uri.parse(src.url))
    if (src.url.contains(".m3u8", ignoreCase = true) || src.mimeType.contains("mpegurl", ignoreCase = true)) {
      itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
    }

    if (subtitles.isNotEmpty()) {
      val subConfigs = subtitles.mapIndexed { idx, sub ->
        MediaItem.SubtitleConfiguration.Builder(Uri.parse(sub.url))
          .setMimeType(MimeTypes.TEXT_VTT)
          .setLanguage(sub.lang.ifBlank { "en" })
          .setLabel(sub.label)
          .setSelectionFlags(if (idx == selectedSubtitleIndex) C.SELECTION_FLAG_DEFAULT else 0)
          .build()
      }
      itemBuilder.setSubtitleConfigurations(subConfigs)
    }

    player.setMediaItem(itemBuilder.build(), seekMs)
    applyCaptionToggle()
    player.prepare()
    player.playWhenReady = true
    updatePipParams()
  }

  private fun ensurePlayer(): ExoPlayer {
    exoPlayer?.let { return it }

    val verName = appVersionName()
    val verCode = appVersionCode()
    val upstreamFactory = DefaultHttpDataSource.Factory()
      .setUserAgent(appUserAgent())
      .setAllowCrossProtocolRedirects(true)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(25_000)
      .setDefaultRequestProperties(
        buildMap {
          if (verName.isNotBlank()) put("X-Cinova-App-Version", verName)
          if (verCode > 0L) put("X-Cinova-Version-Code", verCode.toString())
          if (sessionCookie.isNotBlank()) put("Cookie", "cinova_session=$sessionCookie")
        }
      )

    val chunkedFactory = CinovaChunkedDataSource.Factory(upstreamFactory)
    // DefaultDataSource transparently routes file:// offline downloads directly to FileDataSource
    // while keeping CinovaChunkedDataSource for bounded 1MB HTTP/206 proxy streams.
    val dataSourceFactory = DefaultDataSource.Factory(this, chunkedFactory)
    val loadControl = DefaultLoadControl.Builder()
      .setBufferDurationsMs(15_000, 55_000, 1_500, 3_000)
      .build()

    val player = ExoPlayer.Builder(this)
      .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
      .setLoadControl(loadControl)
      .build()

    player.addListener(object : Player.Listener {
      override fun onPlaybackStateChanged(playbackState: Int) {
        when (playbackState) {
          Player.STATE_BUFFERING -> loadingSpinner.visibility = View.VISIBLE
          Player.STATE_READY -> {
            loadingSpinner.visibility = View.GONE
            if (!watchRecorded) {
              watchRecorded = true
              CinovaBridge.nativeOnWatchStart(
                mediaType, tmdbId, season, episode, title, episodeTitle,
                posterPath, backdropPath, stillPath, releaseDate, voteAverage
              )
            }
            updatePipParams()
          }
          Player.STATE_ENDED -> {
            loadingSpinner.visibility = View.GONE
            sendProgressToRust(forceSync = true)
            CinovaBridge.nativeOnPlaybackEnded(mediaType, tmdbId, season, episode)
            if (mediaType == "tv") {
              CinovaBridge.nativeOnRequestNextEpisode(tmdbId, season, episode)
            }
          }
          else -> loadingSpinner.visibility = View.GONE
        }
      }

      override fun onIsPlayingChanged(isPlaying: Boolean) {
        updatePipParams()
        if (!isPlaying) sendProgressToRust(forceSync = true)
      }

      override fun onVideoSizeChanged(videoSize: VideoSize) {
        lastVideoWidth = videoSize.width
        lastVideoHeight = videoSize.height
        lastPixelRatio = if (videoSize.pixelWidthHeightRatio > 0f) videoSize.pixelWidthHeightRatio else 1f
        if (aspectMode == AspectMode.NONE) {
          applyAspectMode()
        }
      }

      override fun onPlayerError(error: PlaybackException) {
        val nextIdx = selectedSourceIndex + 1
        if (nextIdx < sources.size) {
          val resumeMs = exoPlayer?.currentPosition ?: resumePositionMs
          startPlaybackAt(nextIdx, resumeMs)
        } else {
          loadingSpinner.visibility = View.GONE
          showFatalError("Playback failed (${error.errorCodeName}). Try switching quality or retry.")
        }
      }
    })

    exoPlayer = player
    playerView.player = player
    mediaSession?.release()
    mediaSession = MediaSession.Builder(this, player).build()
    return player
  }

  private fun buildUi() {
    rootLayout = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }

    playerView = PlayerView(this).apply {
      layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      useController = true
      controllerShowTimeoutMs = 3000
      setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
      subtitleView?.setStyle(
        CaptionStyleCompat(
          Color.parseColor("#F6F2F3"),
          Color.argb(180, 0, 0, 0),
          Color.TRANSPARENT,
          CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
          Color.BLACK,
          Typeface.SANS_SERIF
        )
      )
    }
    styleMedia3Controller()
    rootLayout.addView(playerView)

    // Top custom overlay bar synchronized with PlayerView controller visibility
    topOverlay = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(16), dp(22), dp(16), dp(14))
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.argb(230, 0, 0, 0), Color.argb(128, 0, 0, 0), Color.TRANSPARENT)
      )
    }

    val backBtn = makePillButton("←") { finish() }.apply {
      minimumWidth = dp(40)
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38))
    }
    val titleBox = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
        marginStart = dp(10)
        marginEnd = dp(8)
      }
    }
    titleText = TextView(this).apply {
      setTextColor(Color.parseColor("#F6F2F3"))
      textSize = 15f
      typeface = Typeface.DEFAULT_BOLD
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    subtitleHeaderText = TextView(this).apply {
      setTextColor(Color.parseColor("#A89DA0"))
      textSize = 12f
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    titleBox.addView(titleText)
    titleBox.addView(subtitleHeaderText)

    qualityBtn = makePillButton("HD") { showQualityPicker() }
    aspectBtn = makePillButton(aspectMode.shortLabel) { showAspectModePicker() }
    audioBtn = makePillButton("Audio") { showDubPicker() }
    captionsBtn = makePillButton("CC") { showSubtitlePicker() }
    speedBtn = makePillButton("1.0x") { cycleSpeed() }
    rotateBtn = makePillButton("⟳") { toggleOrientation() }
    pipBtn = makePillButton("PiP") { enterPipMode() }

    topOverlay.addView(backBtn)
    topOverlay.addView(titleBox)
    topOverlay.addView(qualityBtn)
    topOverlay.addView(aspectBtn)
    topOverlay.addView(audioBtn)
    topOverlay.addView(captionsBtn)
    topOverlay.addView(speedBtn)
    topOverlay.addView(rotateBtn)
    topOverlay.addView(pipBtn)

    rootLayout.addView(
      topOverlay,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP)
    )

    playerView.setControllerVisibilityListener(
      PlayerView.ControllerVisibilityListener { visibility ->
        if (!isInPictureInPictureMode) {
          topOverlay.visibility = visibility
        }
      }
    )

    loadingSpinner = ProgressBar(this).apply {
      indeterminateTintList = ColorStateList.valueOf(Color.parseColor("#E0102A"))
      visibility = View.VISIBLE
    }
    rootLayout.addView(
      loadingSpinner,
      FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER)
    )

    // Error / Failover card
    errorPanel = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setPadding(dp(24), dp(22), dp(24), dp(22))
      background = roundedBg("#EB0F0B0C", "#33F6F2F3", 16)
      visibility = View.GONE
    }
    errorText = TextView(this).apply {
      setTextColor(Color.parseColor("#F6F2F3"))
      textSize = 14f
      gravity = Gravity.CENTER
      setPadding(0, 0, 0, dp(14))
    }
    val errActions = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
    }
    val retryBtn = makeAccentButton("Retry Stream") {
      val pos = exoPlayer?.currentPosition ?: resumePositionMs
      startPlaybackAt(selectedSourceIndex, pos)
    }
    val trailerBtn = makePillButton("Watch Trailer") {
      if (trailerUrl.isNotBlank()) {
        CinovaBridge.openExternalUrl(this, trailerUrl)
      }
    }
    errActions.addView(retryBtn)
    errActions.addView(trailerBtn)
    errorPanel.addView(errorText)
    errorPanel.addView(errActions)
    rootLayout.addView(
      errorPanel,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER).apply {
        setMargins(dp(24), 0, dp(24), 0)
      }
    )

    // Up Next Episode Banner
    nextEpisodeBanner = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(16), dp(12), dp(16), dp(12))
      background = roundedBg("#EB0F0B0C", "#80E0102A", 16)
      visibility = View.GONE
    }
    nextEpisodeTitle = TextView(this).apply {
      setTextColor(Color.parseColor("#F6F2F3"))
      textSize = 13f
      typeface = Typeface.DEFAULT_BOLD
      layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
    }
    val playNextNow = makeAccentButton("Play Next") { applyNextEpisodeNow() }
    val cancelNext = makePillButton("Dismiss") {
      nextEpisodeCountdown = -1
      handler.removeCallbacks(nextEpisodeTicker)
      nextEpisodeBanner.visibility = View.GONE
    }
    nextEpisodeBanner.addView(nextEpisodeTitle)
    nextEpisodeBanner.addView(playNextNow)
    nextEpisodeBanner.addView(cancelNext)
    rootLayout.addView(
      nextEpisodeBanner,
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM).apply {
        setMargins(dp(20), 0, dp(20), dp(92))
      }
    )
  }

  private fun showNextEpisodeOverlay(heading: String) {
    nextEpisodeBanner.visibility = View.VISIBLE
    if (autoplayNext) {
      nextEpisodeCountdown = 10
      nextEpisodeTitle.text = "$heading — Up Next in 10s"
      handler.removeCallbacks(nextEpisodeTicker)
      handler.postDelayed(nextEpisodeTicker, 1000L)
    } else {
      nextEpisodeTitle.text = heading
    }
  }

  private fun applyNextEpisodeNow() {
    val raw = nextPayloadJson ?: return
    handler.removeCallbacks(nextEpisodeTicker)
    nextEpisodeCountdown = -1
    nextEpisodeBanner.visibility = View.GONE
    parseAndLoadPayload(raw, preservePosition = false)
  }

  private fun updateHeaderLabels() {
    titleText.text = title
    subtitleHeaderText.text = if (mediaType == "tv") {
      if (episodeTitle.isNotBlank()) "S${season} E${episode} · $episodeTitle" else "Season $season Episode $episode"
    } else {
      releaseDate.take(4)
    }
    qualityBtn.text = sources.getOrNull(selectedSourceIndex)?.label?.split(" ")?.firstOrNull() ?: "HD"
    aspectBtn.text = aspectMode.shortLabel
    audioBtn.visibility = if (dubs.size > 1) View.VISIBLE else View.GONE
    captionsBtn.visibility = if (subtitles.isNotEmpty()) View.VISIBLE else View.GONE
    speedBtn.text = "${speeds[currentSpeedIndex]}x"
  }

  private fun showQualityPicker() {
    if (sources.isEmpty()) return
    val labels = sources.map { it.label }.toTypedArray()
    showDarkRadioDialog("Stream Quality", labels, selectedSourceIndex) { which ->
      if (which != selectedSourceIndex) {
        val pos = exoPlayer?.currentPosition ?: 0L
        startPlaybackAt(which, pos)
      }
    }
  }

  private fun showAspectModePicker() {
    val modes = AspectMode.values()
    val labels = modes.map { it.label }.toTypedArray()
    val checked = modes.indexOf(aspectMode).coerceAtLeast(0)
    showDarkRadioDialog("Screen Fit", labels, checked) { which ->
      aspectMode = modes[which]
      aspectBtn.text = aspectMode.shortLabel
      applyAspectMode()
    }
  }

  private fun applyAspectMode() {
    val contentFrame = playerView.findViewById<View>(androidx.media3.ui.R.id.exo_content_frame)
    val effectiveMode = if (isInPictureInPictureMode) AspectMode.BEST_FIT else aspectMode

    when (effectiveMode) {
      AspectMode.BEST_FIT -> {
        resetContentFrameLayout(contentFrame)
        playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
      }
      AspectMode.FIT_SCREEN -> {
        resetContentFrameLayout(contentFrame)
        playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
      }
      AspectMode.FILL -> {
        resetContentFrameLayout(contentFrame)
        playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FILL
      }
      AspectMode.NONE -> {
        val lp = contentFrame?.layoutParams
        if (lastVideoWidth > 0 && lastVideoHeight > 0 && lp is FrameLayout.LayoutParams) {
          val targetW = (lastVideoWidth * lastPixelRatio).toInt().coerceAtLeast(1)
          val targetH = lastVideoHeight.coerceAtLeast(1)
          if (lp.width != targetW || lp.height != targetH || lp.gravity != Gravity.CENTER) {
            lp.width = targetW
            lp.height = targetH
            lp.gravity = Gravity.CENTER
            contentFrame.layoutParams = lp
          }
          playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        } else {
          resetContentFrameLayout(contentFrame)
          playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
      }
    }
  }

  private fun resetContentFrameLayout(contentFrame: View?) {
    val lp = contentFrame?.layoutParams as? FrameLayout.LayoutParams ?: return
    if (lp.width != ViewGroup.LayoutParams.MATCH_PARENT ||
      lp.height != ViewGroup.LayoutParams.MATCH_PARENT ||
      lp.gravity != Gravity.CENTER
    ) {
      lp.width = ViewGroup.LayoutParams.MATCH_PARENT
      lp.height = ViewGroup.LayoutParams.MATCH_PARENT
      lp.gravity = Gravity.CENTER
      contentFrame.layoutParams = lp
    }
  }

  private fun showDubPicker() {
    if (dubs.isEmpty()) return
    val labels = dubs.map { it.label }.toTypedArray()
    val checked = dubs.indexOfFirst { it.subjectId == activeDubId }.coerceAtLeast(0)
    showDarkRadioDialog("Audio Language", labels, checked) { which ->
      val chosen = dubs[which]
      if (chosen.subjectId != activeDubId) {
        loadingSpinner.visibility = View.VISIBLE
        CinovaBridge.nativeOnRequestDubSwitch(
          tmdbId, mediaType, season, episode, chosen.subjectId, chosen.detailPath
        )
      }
    }
  }

  private fun showSubtitlePicker() {
    val labels = (listOf("Off") + subtitles.map { it.label }).toTypedArray()
    val checked = if (selectedSubtitleIndex < 0) 0 else selectedSubtitleIndex + 1
    showDarkRadioDialog("Subtitles", labels, checked) { which ->
      selectedSubtitleIndex = if (which == 0) -1 else which - 1
      applyCaptionToggle()
    }
  }

  private fun showDarkRadioDialog(
    title: String,
    labels: Array<String>,
    checkedIndex: Int,
    onSelect: (Int) -> Unit
  ) {
    val red = Color.parseColor("#E0102A")
    val textPrimary = Color.parseColor("#F6F2F3")
    val textMuted = Color.parseColor("#A89DA0")
    val radioTint = ColorStateList(
      arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
      intArrayOf(red, textMuted)
    )

    val container = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(20), dp(18), dp(20), dp(12))
      background = roundedBg("#1C1517", "#33F6F2F3", 20)
    }

    val titleView = TextView(this).apply {
      text = title
      setTextColor(textPrimary)
      textSize = 17f
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(4), 0, dp(4), dp(10))
    }
    container.addView(titleView)

    val listLayout = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }
    val scroll = ScrollView(this).apply {
      addView(listLayout)
    }
    container.addView(
      scroll,
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
    )

    val dialog = AlertDialog.Builder(this)
      .setView(container)
      .create()

    labels.forEachIndexed { idx, label ->
      val selected = idx == checkedIndex
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(46)
        setPadding(dp(8), dp(4), dp(12), dp(4))
        val rowBg = if (selected) {
          roundedBg("#2EE0102A", "#66E0102A", 12)
        } else {
          roundedBg("#00000000", "#00000000", 12)
        }
        background = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#2EFFFFFF")), rowBg, null)
        setOnClickListener {
          dialog.dismiss()
          onSelect(idx)
        }
      }
      val radio = RadioButton(this).apply {
        isChecked = selected
        isClickable = false
        isFocusable = false
        buttonTintList = radioTint
      }
      val labelView = TextView(this).apply {
        text = label
        setTextColor(if (selected) textPrimary else textMuted)
        textSize = 14f
        typeface = if (selected) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
        layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
          marginStart = dp(8)
        }
      }
      row.addView(radio)
      row.addView(labelView)
      listLayout.addView(
        row,
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
          bottomMargin = dp(4)
        }
      )
    }

    val footer = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.END
      setPadding(0, dp(8), 0, 0)
    }
    val cancelBtn = TextView(this).apply {
      text = "Cancel"
      setTextColor(red)
      textSize = 14f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      minimumHeight = dp(40)
      setPadding(dp(16), dp(6), dp(16), dp(6))
      val base = roundedBg("#00000000", "#00000000", 10)
      background = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#33E0102A")), base, null)
      attachPressScale(this)
      setOnClickListener { dialog.dismiss() }
    }
    footer.addView(cancelBtn)
    container.addView(footer)

    dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
    dialog.show()
    val maxHeight = (resources.displayMetrics.heightPixels * 0.82f).toInt()
    val desiredWidth = minOf(dp(420), (resources.displayMetrics.widthPixels * 0.86f).toInt())
    dialog.window?.setLayout(desiredWidth, ViewGroup.LayoutParams.WRAP_CONTENT)
    scroll.post {
      if (container.height > maxHeight) {
        dialog.window?.setLayout(desiredWidth, maxHeight)
      }
    }
  }

  private fun applyCaptionToggle() {
    val p = exoPlayer ?: return
    val disabled = selectedSubtitleIndex < 0 || selectedSubtitleIndex >= subtitles.size
    val builder = p.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, disabled)
    if (!disabled) {
      val chosen = subtitles[selectedSubtitleIndex]
      builder.setPreferredTextLanguage(chosen.lang.ifBlank { "en" })
    }
    p.trackSelectionParameters = builder.build()
  }

  private fun cycleSpeed() {
    currentSpeedIndex = (currentSpeedIndex + 1) % speeds.size
    val spd = speeds[currentSpeedIndex]
    exoPlayer?.playbackParameters = PlaybackParameters(spd)
    speedBtn.text = "${spd}x"
  }

  private fun toggleOrientation() {
    isLandscapeLocked = !isLandscapeLocked
    requestedOrientation = if (isLandscapeLocked) {
      ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } else {
      ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }
  }

  private fun enterPipMode() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return
    updatePipParams()
    val params = buildPipParams() ?: return
    enterPictureInPictureMode(params)
  }

  private fun buildPipParams(): PictureInPictureParams? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    val playing = exoPlayer?.isPlaying == true
    val actions = mutableListOf<RemoteAction>()

    val toggleIntent = PendingIntent.getBroadcast(
      this,
      CTRL_PLAY_PAUSE,
      Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_CONTROL_TYPE, CTRL_PLAY_PAUSE),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    actions.add(
      RemoteAction(
        Icon.createWithResource(this, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play),
        if (playing) "Pause" else "Play",
        if (playing) "Pause" else "Play",
        toggleIntent
      )
    )
    if (mediaType == "tv") {
      val nextIntent = PendingIntent.getBroadcast(
        this,
        CTRL_NEXT,
        Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_CONTROL_TYPE, CTRL_NEXT),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      actions.add(
        RemoteAction(
          Icon.createWithResource(this, android.R.drawable.ic_media_next),
          "Next Episode",
          "Next Episode",
          nextIntent
        )
      )
    }

    val builder = PictureInPictureParams.Builder()
      .setAspectRatio(Rational(16, 9))
      .setActions(actions)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setAutoEnterEnabled(playing)
    }
    return builder.build()
  }

  private fun updatePipParams() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    ) {
      buildPipParams()?.let { runCatching { setPictureInPictureParams(it) } }
    }
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && exoPlayer?.isPlaying == true) {
      enterPipMode()
    }
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    topOverlay.visibility = if (isInPictureInPictureMode) View.GONE else View.VISIBLE
    if (isInPictureInPictureMode) {
      playerView.hideController()
    } else {
      playerView.showController()
    }
    applyAspectMode()
  }

  private fun sendProgressToRust(forceSync: Boolean) {
    val p = exoPlayer ?: return
    val posSec = (p.currentPosition / 1000.0).coerceAtLeast(0.0)
    val durSec = (p.duration.coerceAtLeast(0L) / 1000.0).coerceAtLeast(0.0)
    if (posSec < 2.0) return
    CinovaBridge.nativeOnSaveProgress(
      mediaType, tmdbId, season, episode, posSec, durSec,
      title, episodeTitle, posterPath, backdropPath, stillPath, releaseDate, voteAverage, forceSync
    )
  }

  private fun showFatalError(msg: String) {
    errorText.text = msg
    errorPanel.visibility = View.VISIBLE
    loadingSpinner.visibility = View.GONE
  }

  override fun onPause() {
    sendProgressToRust(forceSync = true)
    if (!isInPictureInPictureMode) {
      exoPlayer?.pause()
    }
    super.onPause()
  }

  override fun onDestroy() {
    handler.removeCallbacks(progressTicker)
    handler.removeCallbacks(nextEpisodeTicker)
    sendProgressToRust(forceSync = true)
    runCatching { unregisterReceiver(pipReceiver) }
    mediaSession?.release()
    mediaSession = null
    exoPlayer?.release()
    exoPlayer = null
    CinovaBridge.attachPlayerActivity(null)
    CinovaBridge.nativeOnPlayerClosed()
    super.onDestroy()
  }

  private fun configureFullscreenSystemBars() {
    WindowCompat.setDecorFitsSystemWindows(window, false)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      hide(WindowInsetsCompat.Type.systemBars())
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }
  }

  private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

  /** Presentation-only styling for Media3 PlayerView controls (zero playback logic change). */
  private fun styleMedia3Controller() {
    val red = Color.parseColor("#E0102A")
    val textPrimary = Color.parseColor("#F6F2F3")
    val textMuted = Color.parseColor("#A89DA0")

    playerView.findViewById<View>(androidx.media3.ui.R.id.exo_controls_background)?.background =
      GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.argb(175, 0, 0, 0), Color.argb(48, 0, 0, 0), Color.argb(215, 0, 0, 0))
      )

    playerView.findViewById<View>(androidx.media3.ui.R.id.exo_bottom_bar)?.background =
      GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.TRANSPARENT, Color.argb(190, 15, 11, 12), Color.argb(235, 0, 0, 0))
      )

    playerView.findViewById<DefaultTimeBar>(androidx.media3.ui.R.id.exo_progress)?.apply {
      setPlayedColor(red)
      setScrubberColor(red)
      setBufferedColor(Color.parseColor("#73F6F2F3"))
      setUnplayedColor(Color.parseColor("#33F6F2F3"))
    }

    playerView.findViewById<TextView>(androidx.media3.ui.R.id.exo_position)?.setTextColor(textPrimary)
    playerView.findViewById<TextView>(androidx.media3.ui.R.id.exo_duration)?.setTextColor(textMuted)

    playerView.findViewById<ImageButton>(androidx.media3.ui.R.id.exo_play_pause)?.apply {
      val circle = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(red)
        setStroke(dp(1), Color.parseColor("#33FFFFFF"))
      }
      background = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#40FFFFFF")), circle, null)
      imageTintList = ColorStateList.valueOf(Color.WHITE)
      attachPressScale(this)
    }

    val iconTint = ColorStateList.valueOf(textPrimary)
    listOf(
      androidx.media3.ui.R.id.exo_prev,
      androidx.media3.ui.R.id.exo_next,
      androidx.media3.ui.R.id.exo_subtitle,
      androidx.media3.ui.R.id.exo_settings,
      androidx.media3.ui.R.id.exo_fullscreen,
      androidx.media3.ui.R.id.exo_overflow_show,
      androidx.media3.ui.R.id.exo_overflow_hide,
    ).forEach { id ->
      playerView.findViewById<ImageButton>(id)?.let { btn ->
        btn.imageTintList = iconTint
        attachPressScale(btn)
      }
    }
  }

  private fun attachPressScale(view: View) {
    view.setOnTouchListener { v, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.96f).scaleY(0.96f).setDuration(100L).start()
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
          v.animate().scaleX(1f).scaleY(1f).setDuration(160L).start()
      }
      false
    }
  }

  private fun roundedBg(fillHex: String, strokeHex: String, radiusDp: Int) = GradientDrawable().apply {
    setColor(Color.parseColor(fillHex))
    setStroke(dp(1), Color.parseColor(strokeHex))
    cornerRadius = dp(radiusDp).toFloat()
  }

  private fun makePillButton(text: String, onClick: () -> Unit) = TextView(this).apply {
    this.text = text
    setTextColor(Color.parseColor("#F6F2F3"))
    textSize = 12f
    typeface = Typeface.DEFAULT_BOLD
    gravity = Gravity.CENTER
    minimumHeight = dp(36)
    setPadding(dp(12), dp(6), dp(12), dp(6))
    val base = roundedBg("#CC0F0B0C", "#33F6F2F3", 18)
    background = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#2EFFFFFF")), base, null)
    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
      marginStart = dp(6)
    }
    attachPressScale(this)
    setOnClickListener { onClick() }
  }

  private fun makeAccentButton(text: String, onClick: () -> Unit) = TextView(this).apply {
    this.text = text
    setTextColor(Color.WHITE)
    textSize = 12f
    typeface = Typeface.DEFAULT_BOLD
    gravity = Gravity.CENTER
    minimumHeight = dp(40)
    setPadding(dp(16), dp(8), dp(16), dp(8))
    val base = roundedBg("#E0102A", "#33FFFFFF", 12)
    background = RippleDrawable(ColorStateList.valueOf(Color.parseColor("#B80C22")), base, null)
    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
      marginEnd = dp(8)
    }
    attachPressScale(this)
    setOnClickListener { onClick() }
  }

  /**
   * Custom Media3 DataSource that cleanly steps across Cloudflare Worker's 1MB open-range cap
   * by issuing exact bounded Range chunks on /api/streams/media progressive MP4 URLs.
   */
  private class CinovaChunkedDataSource(
    private val upstream: DataSource
  ) : BaseDataSource(/* isNetwork = */ true) {

    class Factory(private val upstreamFactory: DataSource.Factory) : DataSource.Factory {
      override fun createDataSource(): DataSource = CinovaChunkedDataSource(upstreamFactory.createDataSource())
    }

    private companion object {
      const val CHUNK_BYTES = 2L * 1024L * 1024L // 2 MB matching Cloudflare Worker DEFAULT_MEDIA_CHUNK_BYTES
    }

    private var activeSpec: DataSpec? = null
    private var cursorPosition = 0L
    private var bytesRemaining = C.LENGTH_UNSET.toLong()
    private var totalResourceLength = C.LENGTH_UNSET.toLong()
    private var chunkRemaining = 0L
    private var isChunkedMp4Proxy = false

    override fun open(dataSpec: DataSpec): Long {
      activeSpec = dataSpec
      cursorPosition = dataSpec.position
      totalResourceLength = C.LENGTH_UNSET.toLong()

      val rawUrl = dataSpec.uri.toString().lowercase()
      isChunkedMp4Proxy =
        rawUrl.contains("/api/streams/media") && !rawUrl.contains(".m3u8") && dataSpec.length == C.LENGTH_UNSET.toLong()

      if (!isChunkedMp4Proxy) {
        val len = upstream.open(dataSpec)
        bytesRemaining = len
        transferStarted(dataSpec)
        return len
      }

      val firstLen = openNextChunk()
      if (firstLen < 0 && totalResourceLength > 0 && cursorPosition >= totalResourceLength) {
        bytesRemaining = 0L
        transferStarted(dataSpec)
        return 0L
      }
      bytesRemaining = if (totalResourceLength > 0) {
        (totalResourceLength - cursorPosition).coerceAtLeast(0L)
      } else {
        C.LENGTH_UNSET.toLong()
      }
      transferStarted(dataSpec)
      return bytesRemaining
    }

    private fun openNextChunk(): Long {
      val base = activeSpec ?: throw EOFException()
      if (totalResourceLength > 0 && cursorPosition >= totalResourceLength) {
        chunkRemaining = 0L
        return 0L
      }
      val desiredEnd = if (totalResourceLength > 0) {
        min(cursorPosition + CHUNK_BYTES, totalResourceLength)
      } else {
        cursorPosition + CHUNK_BYTES
      }
      val reqLen = (desiredEnd - cursorPosition).coerceAtLeast(1L)
      val chunkSpec = base.buildUpon()
        .setPosition(cursorPosition)
        .setLength(reqLen)
        .build()
      val opened = upstream.open(chunkSpec)
      if (totalResourceLength == C.LENGTH_UNSET.toLong()) {
        val cr = upstream.responseHeaders["Content-Range"]?.firstOrNull()
          ?: upstream.responseHeaders["content-range"]?.firstOrNull()
        val slashTotal = cr?.substringAfterLast('/')?.trim()?.toLongOrNull()
        if (slashTotal != null && slashTotal > 0) {
          totalResourceLength = slashTotal
        }
      }
      chunkRemaining = opened
      return opened
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
      if (length == 0) return 0
      if (!isChunkedMp4Proxy) {
        return upstream.read(buffer, offset, length)
      }
      if (bytesRemaining == 0L) return C.RESULT_END_OF_INPUT

      if (chunkRemaining == 0L) {
        upstream.close()
        val opened = openNextChunk()
        if (opened == 0L) return C.RESULT_END_OF_INPUT
      }

      val toRead = if (chunkRemaining > 0) min(length.toLong(), chunkRemaining).toInt() else length
      val read = upstream.read(buffer, offset, toRead)
      if (read == C.RESULT_END_OF_INPUT) {
        if (totalResourceLength > 0 && cursorPosition < totalResourceLength) {
          upstream.close()
          val opened = openNextChunk()
          if (opened <= 0L) return C.RESULT_END_OF_INPUT
          return read(buffer, offset, length)
        }
        return C.RESULT_END_OF_INPUT
      }

      cursorPosition += read
      if (chunkRemaining > 0) chunkRemaining = (chunkRemaining - read).coerceAtLeast(0L)
      if (bytesRemaining > 0) bytesRemaining = (bytesRemaining - read).coerceAtLeast(0L)
      bytesTransferred(read)
      return read
    }

    override fun getUri(): Uri? = upstream.uri ?: activeSpec?.uri

    override fun close() {
      activeSpec = null
      runCatching { upstream.close() }
      transferEnded()
    }
  }
}
