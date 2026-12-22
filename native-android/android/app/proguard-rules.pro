# Preserve JNI bridge & native entrypoints invoked directly from Rust (libcinova_native.so)
-keep class com.cinova.app.CinovaBridge { *; }
-keep class com.cinova.app.MainActivity { *; }
-keep class com.cinova.app.PlayerActivity { *; }
-keep class com.cinova.app.BiometricActivity { *; }
-keep class com.cinova.app.CinovaPlaybackService { *; }
-keepclassmembers class * {
    native <methods>;
}
-keep class androidx.biometric.** { *; }
-keep class androidx.media3.** { *; }
-keep class com.google.firebase.** { *; }
