import java.util.Properties

plugins {
  alias(libs.plugins.android.application)
}

val appVersionPropsFile = rootProject.file("../app-version.properties")
if (!appVersionPropsFile.exists()) {
  throw GradleException("Missing version file: ${appVersionPropsFile.absolutePath}")
}
val appVersionProps = Properties().apply {
  appVersionPropsFile.inputStream().use { load(it) }
}
val cinovaVersionName = appVersionProps.getProperty("versionName")?.trim().orEmpty()
val cinovaVersionCode = appVersionProps.getProperty("versionCode")?.trim()?.toIntOrNull()
  ?: throw GradleException("Invalid or missing versionCode in app-version.properties")
if (cinovaVersionName.isEmpty() || cinovaVersionCode <= 0) {
  throw GradleException("versionName and positive versionCode are required in app-version.properties")
}

val keystorePropsFile = rootProject.file("keystore.properties")
val isReleaseRequested = gradle.startParameter.taskNames.any {
  it.contains("Release", ignoreCase = true) || it.contains("bundle", ignoreCase = true)
}

fun loadValidatedReleaseProps(): Properties? {
  if (!keystorePropsFile.exists()) {
    if (isReleaseRequested) {
      throw GradleException(
        "Release build requires native-android/android/keystore.properties. " +
          "Copy keystore.properties.example to keystore.properties and fill in your release keystore details. " +
          "Debug keystore fallback is disabled."
      )
    }
    return null
  }
  val props = Properties().apply {
    keystorePropsFile.inputStream().use { load(it) }
  }
  val requiredKeys = listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
  val missing = requiredKeys.filter { props.getProperty(it)?.trim().isNullOrEmpty() }
  if (missing.isNotEmpty()) {
    throw GradleException(
      "keystore.properties is missing required release key fields: ${missing.joinToString(", ")}. " +
        "Debug keystore fallback is disabled."
    )
  }
  val releaseStore = rootProject.file(props.getProperty("storeFile").trim())
  if (!releaseStore.exists()) {
    throw GradleException("Release keystore file not found (check storeFile in keystore.properties).")
  }

  val rotationKeys = listOf(
    "oldStoreFile",
    "oldStorePassword",
    "oldKeyAlias",
    "oldKeyPassword",
    "signingLineageFile",
  )
  val presentRotation = rotationKeys.filter { !props.getProperty(it)?.trim().isNullOrEmpty() }
  if (presentRotation.isNotEmpty() && presentRotation.size < rotationKeys.size) {
    val missingRotation = rotationKeys - presentRotation.toSet()
    throw GradleException(
      "Partial v3 key rotation config in keystore.properties. Missing: ${missingRotation.joinToString(", ")}"
    )
  }
  if (presentRotation.size == rotationKeys.size) {
    if (!rootProject.file(props.getProperty("oldStoreFile").trim()).exists()) {
      throw GradleException("Old keystore file not found (check oldStoreFile in keystore.properties).")
    }
    if (!rootProject.file(props.getProperty("signingLineageFile").trim()).exists()) {
      throw GradleException("Signing lineage file not found (check signingLineageFile in keystore.properties).")
    }
  }
  return props
}

val releaseKeystoreProps = loadValidatedReleaseProps()

android {
  namespace = "com.cinova.app"
  compileSdk = 36

  defaultConfig {
    applicationId = "com.cinova.app"
    minSdk = 24
    targetSdk = 36
    versionCode = cinovaVersionCode
    versionName = cinovaVersionName

    ndk {
      val cinovaAbis = (project.findProperty("cinovaAbis") as String?)
        ?.split(",")
        ?.map { it.trim() }
        ?.filter { it.isNotEmpty() }
      abiFilters.addAll(cinovaAbis?.ifEmpty { null } ?: setOf("arm64-v8a", "x86_64"))
    }
  }

  signingConfigs {
    if (releaseKeystoreProps != null) {
      create("release") {
        storeFile = rootProject.file(releaseKeystoreProps.getProperty("storeFile").trim())
        storePassword = releaseKeystoreProps.getProperty("storePassword")
        keyAlias = releaseKeystoreProps.getProperty("keyAlias").trim()
        keyPassword = releaseKeystoreProps.getProperty("keyPassword")
        enableV1Signing = true
        enableV2Signing = true
        enableV3Signing = true
      }
    }
  }

  buildTypes {
    debug {
      isMinifyEnabled = false
    }
    release {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      if (releaseKeystoreProps != null) {
        signingConfig = signingConfigs.getByName("release")
      }
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  buildFeatures {
    aidl = false
    buildConfig = false
    shaders = false
  }

  packaging {
    resources {
      excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
    jniLibs {
      // Compress native .so libraries inside the APK so published release builds fit under
      // Cloudflare Workers' 25 MiB static asset limit and download ~2x faster.
      useLegacyPackaging = true
    }
  }
}

kotlin {
  jvmToolchain(17)
}

dependencies {
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.activity.ktx)
  implementation(libs.androidx.appcompat)
  implementation(libs.androidx.biometric)
  implementation(libs.androidx.browser)
  implementation(libs.androidx.core.splashscreen)
  implementation(libs.androidx.media3.exoplayer)
  implementation(libs.androidx.media3.exoplayer.hls)
  implementation(libs.androidx.media3.ui)
  implementation(libs.androidx.media3.session)
  implementation(libs.firebase.auth)
}
