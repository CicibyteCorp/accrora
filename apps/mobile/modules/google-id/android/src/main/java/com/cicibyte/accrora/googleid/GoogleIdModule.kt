package com.cicibyte.accrora.googleid

import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// "Google ile oturum aç" (K157): Android Credential Manager'ın hesap seçme penceresi bir Google id_token verir.
// id_token'ın alıcısı sunucunun web istemcisidir (serverClientId) ve sunucunun verdiği tek kullanımlık nonce'u taşır;
// doğrulama yalnız sunucuda yapılır. Belirteç saklanmaz, günlüğe yazılmaz; yalnız JS'e döner.
class GoogleIdModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AccroraGoogleId")

    AsyncFunction("signIn") Coroutine { serverClientId: String, nonce: String ->
      val activity = appContext.currentActivity
        ?: throw CodedException("ERR_NO_ACTIVITY", "no activity to show the Google sign-in sheet", null)
      val option = GetSignInWithGoogleOption.Builder(serverClientId).setNonce(nonce).build()
      val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
      val credential = try {
        CredentialManager.create(activity).getCredential(activity, request).credential
      } catch (e: GetCredentialCancellationException) {
        throw CodedException("ERR_CANCELED", "the user closed the Google sign-in sheet", e)
      } catch (e: NoCredentialException) {
        throw CodedException("ERR_NO_ACCOUNT", "no Google account is available on this device", e)
      } catch (e: GetCredentialException) {
        throw CodedException("ERR_GOOGLE", e.type, e)
      }
      if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        throw CodedException("ERR_GOOGLE", "unexpected credential type", null)
      }
      try {
        GoogleIdTokenCredential.createFrom(credential.data).idToken
      } catch (e: GoogleIdTokenParsingException) {
        throw CodedException("ERR_GOOGLE", "the Google response could not be read", e)
      }
    }
  }
}
