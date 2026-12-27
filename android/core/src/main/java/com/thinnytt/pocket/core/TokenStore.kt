package com.thinnytt.pocket.core

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.security.KeyStore
import java.security.GeneralSecurityException
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.AEADBadTagException
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * A store of the device token, keyed by the address of the daemon. The memory store serves
 * the tests; the device store keeps the token encrypted, so no token is ever at rest in
 * the clear.
 */
interface TokenStore {

  /** The token kept for this address of the daemon, or null when the device is not paired. */
  suspend fun read(base: String): String?

  /**
   * Keeps the token of the device for this address of the daemon. A caller whose write
   * fails must treat the pairing as not done.
   */
  suspend fun write(token: String, base: String)

  /** Forgets the token of this address. A token that is not there is not a failure. */
  suspend fun erase(base: String)
}

/** What the application reads from the store of the device, besides the tokens keyed by address. */
interface PairedStore : TokenStore {

  /** The address of the daemon the device works with now, or null when none is kept. */
  suspend fun readActiveBase(): String?

  /** Keeps the address the device works with now. */
  suspend fun writeActiveBase(base: String)

  /** Forgets the address at work. An address that is not there is not a failure. */
  suspend fun eraseActiveBase()

  /** The name the daemon gave this device for this address, or null when none is kept. */
  suspend fun readName(base: String): String?

  /** Keeps the name the daemon gave this device for this address. */
  suspend fun writeName(base: String, name: String)
}

/** A store in memory, guarded by a mutex. The tests use it. */
class MemoryTokenStore : TokenStore {

  private val mutex = Mutex()
  private val tokens = HashMap<String, String>()

  override suspend fun read(base: String): String? {
    return mutex.withLock { tokens[base] }
  }

  override suspend fun write(token: String, base: String) {
    mutex.withLock { tokens[base] = token }
  }

  override suspend fun erase(base: String) {
    mutex.withLock { tokens.remove(base) }
  }
}

/**
 * The framing of the token at rest: AES-256-GCM, the twelve-byte initial vector written in
 * front of the ciphertext and its tag. The cipher itself takes any [SecretKey]: the tests
 * prove the round trip with a software key of the JDK, the device uses a key of the
 * Android Keystore that never leaves it.
 */
object TokenCipher {

  private const val IV_SIZE_BYTES = 12
  private const val TAG_SIZE_BITS = 128

  private const val TRANSFORMATION = "AES/GCM/NoPadding"

  /** Seals the plaintext: the initial vector followed by the ciphertext and its tag. */
  fun encrypt(key: SecretKey, plaintext: ByteArray): ByteArray {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    val iv = cipher.iv
    val sealed = cipher.doFinal(plaintext)
    return iv + sealed
  }

  /**
   * Opens what [encrypt] sealed. Null when the payload is too short, was tampered with, or
   * was sealed by another key: the caller reads it as a lost token, not as a crash. A key
   * the Keystore cannot use at the moment throws instead: the token is not lost for that.
   */
  fun decrypt(key: SecretKey, payload: ByteArray): ByteArray? {
    if (payload.size <= IV_SIZE_BYTES) {
      return null
    }
    return try {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_SIZE_BITS, payload, 0, IV_SIZE_BYTES))
      cipher.doFinal(payload, IV_SIZE_BYTES, payload.size - IV_SIZE_BYTES)
    } catch (error: AEADBadTagException) {
      // Tampered with, or sealed by another key.
      null
    }
  }
}

/**
 * The AES-256-GCM key of this device, generated in the Android Keystore and never
 * exported. No authentication is asked: a widget or a complication reads the token while
 * the device is locked.
 */
object KeystoreTokenKey {

  private const val ANDROID_KEY_STORE = "AndroidKeyStore"
  private const val ALIAS = "thinnytt.pocket.token"
  private const val KEY_SIZE_BITS = 256

  /** The key of the device, generated once and read back from the Keystore afterwards. */
  fun getOrCreate(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEY_STORE).apply { load(null) }
    val existing = keyStore.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry
    if (existing != null) {
      return existing.secretKey
    }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEY_STORE)
    generator.init(
      KeyGenParameterSpec.Builder(
        ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(KEY_SIZE_BITS)
        // No user authentication is asked: the store reads for any caller of the process.
        .setUserAuthenticationRequired(false)
        .build()
    )
    return generator.generateKey()
  }
}

/** The DataStore of this process that holds the sealed tokens of every paired daemon. */
private val Context.tokenDataStore by preferencesDataStore(name = "thinnytt.pocket.tokens")

/**
 * The store of the device: the token encrypted with the Keystore key, the ciphertext and
 * the kept name of the device in DataStore. The file of DataStore
 * (`datastore/thinnytt.pocket.tokens.preferences_pb`) is excluded from the backups by the
 * rules of `app` and `wear`: the ciphertext does not travel either.
 */
class DeviceTokenStore(
  private val context: Context,
  private val key: SecretKey,
) : PairedStore {

  private fun sealedKey(base: String) = stringPreferencesKey("sealed.$base")
  private fun nameKey(base: String) = stringPreferencesKey("name.$base")
  private val activeBaseKey = stringPreferencesKey("activeBase")

  /** The address of the daemon this device is paired to, kept beside the sealed token. */
  override suspend fun readActiveBase(): String? {
    val preferences = context.tokenDataStore.data.first()
    return preferences[activeBaseKey]
  }

  override suspend fun writeActiveBase(base: String) {
    context.tokenDataStore.edit { preferences ->
      preferences[activeBaseKey] = base
    }
  }

  override suspend fun eraseActiveBase() {
    context.tokenDataStore.edit { preferences ->
      preferences.remove(activeBaseKey)
    }
  }

  override suspend fun read(base: String): String? {
    val preferences = context.tokenDataStore.data.first()
    val payload = preferences[sealedKey(base)] ?: return null
    val plaintext = try {
      TokenCipher.decrypt(key, decodeBase64(payload))
    } catch (error: GeneralSecurityException) {
      // The Keystore cannot use its key at this moment: a failure of the provider, not a
      // lost token. It reads as absent, and nothing is erased.
      return null
    } catch (error: ProviderException) {
      return null
    }
    if (plaintext == null) {
      // The key of the Keystore changed (a restored backup, a factory reset): the token is
      // gone. Erase what cannot be opened any more.
      erase(base)
      return null
    }
    return plaintext.decodeToString()
  }

  override suspend fun write(token: String, base: String) {
    val payload = TokenCipher.encrypt(key, token.toByteArray(Charsets.UTF_8))
    context.tokenDataStore.edit { preferences ->
      preferences[sealedKey(base)] = encodeBase64(payload)
    }
  }

  override suspend fun erase(base: String) {
    context.tokenDataStore.edit { preferences ->
      preferences.remove(sealedKey(base))
      preferences.remove(nameKey(base))
    }
  }

  /** Keeps the name the daemon gave this device, beside its sealed token. */
  override suspend fun writeName(base: String, name: String) {
    context.tokenDataStore.edit { preferences ->
      preferences[nameKey(base)] = name
    }
  }

  override suspend fun readName(base: String): String? {
    val preferences = context.tokenDataStore.data.first()
    return preferences[nameKey(base)]
  }

  companion object {

    /**
     * Opens the store of the device with the key of the Android Keystore. A failure (a
     * corrupted KeyStore, a key the device refuses to generate) is returned, never thrown:
     * the application then opens on its pairing and says so, instead of crashing at its
     * launch.
     */
    fun open(context: Context): Result<DeviceTokenStore> {
      return runCatching { DeviceTokenStore(context.applicationContext, KeystoreTokenKey.getOrCreate()) }
    }
  }
}

/** Base64 of the store: the standard alphabet, no line breaks. */
internal fun encodeBase64(payload: ByteArray): String {
  return java.util.Base64.getEncoder().encodeToString(payload)
}

internal fun decodeBase64(payload: String): ByteArray {
  return java.util.Base64.getDecoder().decode(payload)
}
