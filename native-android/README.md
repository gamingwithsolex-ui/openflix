# CINOVA Native Android (Rust + Slint + Media3)

Standalone native Android application powered by **Rust** (`cinova-core`, `cinova-storage`, `cinova-api`, `cinova-app`), **Slint** native OpenGL ES UI, **SQLite** persistence, **Tokio + Reqwest (`rustls`)** networking, **Android Keystore AES-256-GCM + BiometricPrompt**, and **Jetpack Media3 (ExoPlayer)** video playback.

Zero WebView is used to render the application interface.

## Prerequisites

- **Rust toolchain** (`1.95+` / stable) with Android targets:
  ```powershell
  rustup target add aarch64-linux-android x86_64-linux-android
  cargo install cargo-ndk
  ```
- Note: 32-bit `armeabi-v7a` is omitted because Slint `1.19.1` (`i-slint-backend-android-activity`) unconditionally compiles `skia-bindings 0.157.0`, whose official Android prebuilt binaries target 64-bit `arm64-v8a` (Galaxy S21 and modern Android devices) and `x86_64` (Android emulators).
- **JDK 17** (`JAVA_HOME`)
- **Android SDK** (`compileSdk 36`, `build-tools 36.0.0`, **NDK `28.2.13676358`**)

## Build Instructions

From `cinova/native-android/`:

1. **Run Rust unit & parity tests:**
   ```powershell
   cargo test --workspace
   ```
2. **Build native Rust `.so` libraries only:**
   ```powershell
   .\scripts\build-rust.ps1 -Profile release
   ```
   Output: `android\app\src\main\jniLibs\{arm64-v8a,x86_64}\libcinova_native.so`
3. **Build Debug & Release APKs + export to `dist/`:**
   ```powershell
   .\scripts\build-apks.ps1
   ```
   Fast single-ABI ARM64 build (Samsung Galaxy S21 / modern Android phones):
   ```powershell
   .\scripts\build-apks.ps1 -Abis arm64-v8a
   ```

Deliverables are placed in `dist\CINOVA-v1.4.0-native-debug.apk` and `dist\CINOVA-v1.4.0-native-release.apk`.

## Desktop Preview / UI Harness

You can preview and exercise the Slint desktop shell (outside Android platform APIs) with:
```powershell
cargo run -p cinova-app
```
