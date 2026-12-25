package com.thinnytt.pocket.core

import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TokenStoreTest {

  /** A software AES-256 key of the JDK: the round trip of the cipher needs no Keystore. */
  private fun softwareKey(): SecretKey {
    val generator = KeyGenerator.getInstance("AES")
    generator.init(256)
    return generator.generateKey()
  }

  // MARK: The store in memory

  @Test
  fun theMemoryStoreKeepsOneTokenPerAddress() = runBlocking {
    val store = MemoryTokenStore()
    val base = "https://home.example.net:47321"
    assertNull("an empty store reads null", store.read(base))
    store.write("tdv_one", base)
    assertEquals("tdv_one", store.read(base))
    store.write("tdv_two", "https://other.example.net")
    assertEquals("tdv_two", store.read("https://other.example.net"))
    assertEquals("a second address leaves the first token alone", "tdv_one", store.read(base))
    store.erase(base)
    assertNull("an erased token reads null", store.read(base))
    assertEquals("an erase leaves the other addresses alone", "tdv_two", store.read("https://other.example.net"))
    store.erase(base)
    assertNull("erasing a token that is not there is not a failure", store.read(base))
  }

  // MARK: The cipher, with a software key of the JDK

  @Test
  fun theCipherRoundTripsThroughItsOwnFraming() {
    val key = softwareKey()
    val plaintext = "tdv_round_trip_token".toByteArray(Charsets.UTF_8)
    val payload = TokenCipher.encrypt(key, plaintext)
    assertEquals("the plaintext never rides in the clear", false, payload.decodeToString().contains("tdv_"))
    val opened = TokenCipher.decrypt(key, payload)
    assertEquals(plaintext.toList(), opened?.toList())
  }

  @Test
  fun theCipherRefusesATamperedPayloadAWrongKeyAndAShortPayload() {
    val key = softwareKey()
    val otherKey = softwareKey()
    val payload = TokenCipher.encrypt(key, "tdv_secret".toByteArray(Charsets.UTF_8))
    val tampered = payload.copyOf().also { it[it.size - 1] = (it[it.size - 1] + 1).toByte() }
    assertNotEquals(payload.toList(), tampered.toList())
    assertNull("a tampered payload opens to nothing", TokenCipher.decrypt(key, tampered))
    assertNull("a payload of another key opens to nothing", TokenCipher.decrypt(otherKey, payload))
    assertNull("a payload shorter than an initial vector opens to nothing", TokenCipher.decrypt(key, ByteArray(8)))
    assertNull("an empty payload opens to nothing", TokenCipher.decrypt(key, ByteArray(0)))
  }

  @Test
  fun eachSealingWritesANewInitialVector() {
    val key = softwareKey()
    val plaintext = "tdv_iv_token".toByteArray(Charsets.UTF_8)
    val first = TokenCipher.encrypt(key, plaintext)
    val second = TokenCipher.encrypt(key, plaintext)
    assertNotEquals("the same plaintext seals twice to two payloads", first.toList(), second.toList())
  }
}
