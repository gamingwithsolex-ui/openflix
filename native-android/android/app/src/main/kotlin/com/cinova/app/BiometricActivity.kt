package com.cinova.app

import android.os.Build
import android.os.Bundle
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity

class BiometricActivity : FragmentActivity() {
  companion object {
    const val EXTRA_TITLE = "biometric_title"
    const val EXTRA_SUBTITLE = "biometric_subtitle"
  }

  private var deliveredResult = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val title = intent.getStringExtra(EXTRA_TITLE) ?: "Unlock CINOVA"
    val subtitle = intent.getStringExtra(EXTRA_SUBTITLE) ?: "Verify your fingerprint or biometrics"
    val bm = BiometricManager.from(this)

    val authenticators = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      BiometricManager.Authenticators.BIOMETRIC_STRONG or
        BiometricManager.Authenticators.BIOMETRIC_WEAK or
        BiometricManager.Authenticators.DEVICE_CREDENTIAL
    } else {
      BiometricManager.Authenticators.BIOMETRIC_STRONG or
        BiometricManager.Authenticators.BIOMETRIC_WEAK
    }

    val status = bm.canAuthenticate(authenticators)
    if (status != BiometricManager.BIOMETRIC_SUCCESS) {
      finishWithResult(false, "Biometric authentication is not enrolled on this device.")
      return
    }

    val executor = ContextCompat.getMainExecutor(this)
    val prompt = BiometricPrompt(
      this,
      executor,
      object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          super.onAuthenticationSucceeded(result)
          finishWithResult(true, "")
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          super.onAuthenticationError(errorCode, errString)
          finishWithResult(false, errString.toString())
        }

        override fun onAuthenticationFailed() {
          super.onAuthenticationFailed()
        }
      }
    )

    val builder = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setSubtitle(subtitle)
      .setConfirmationRequired(false)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      builder.setAllowedAuthenticators(authenticators)
    } else {
      builder.setAllowedAuthenticators(authenticators)
      builder.setNegativeButtonText("Cancel")
    }

    prompt.authenticate(builder.build())
  }

  private fun finishWithResult(success: Boolean, error: String) {
    if (!deliveredResult) {
      deliveredResult = true
      CinovaBridge.nativeOnBiometricResult(success, error)
    }
    finish()
    if (Build.VERSION.SDK_INT >= 34) {
      overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
    } else {
      @Suppress("DEPRECATION")
      overridePendingTransition(0, 0)
    }
  }

  override fun onDestroy() {
    if (!deliveredResult) {
      deliveredResult = true
      CinovaBridge.nativeOnBiometricResult(false, "Authentication cancelled.")
    }
    super.onDestroy()
  }
}
