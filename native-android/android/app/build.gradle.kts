plugins {
  alias(libs.plugins.android.application)
}

android {
  namespace = "com.cinova.app"
  compileSdk = 36

  defaultConfig {
    applicationId = "com.cinova.app"
    minSdk = 24
    targetSdk = 36
    versionCode = 6
    versionName = "1.4.2"

    ndk {
      val cinovaAbis = (project.findProperty("cinovaAbis") as String?)
        ?.split(",")
        ?.map { it.trim() }
        ?.filter { it.isNotEmpty() }
      abiFilters.addAll(cinovaAbis?.ifEmpty { null } ?: setOf("arm64-v8a", "x86_64"))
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
      // Preserves existing cinova/android signing setup until custom release keystore is supplied
      signingConfig = signingConfigs.getByName("debug")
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
