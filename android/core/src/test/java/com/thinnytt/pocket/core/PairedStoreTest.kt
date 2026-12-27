package com.thinnytt.pocket.core

import com.thinnytt.pocket.core.script.MemoryPairedStore
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BASE = "https://home.example.net:47321"

class PairedStoreTest {

  // MARK: The store in memory, the twin of the store of the device

  @Test
  fun theMemoryStoreKeepsTheAddressAtWorkTheTokenAndTheName() = runBlocking {
    val store = MemoryPairedStore()
    assertNull("an empty store keeps no address at work", store.readActiveBase())
    store.writeActiveBase(BASE)
    assertEquals(BASE, store.readActiveBase())
    assertNull("an empty store keeps no token", store.read(BASE))
    store.write("token-of-a-test", BASE)
    assertEquals("token-of-a-test", store.read(BASE))
    assertNull("an empty store keeps no name", store.readName(BASE))
    store.writeName(BASE, "Téléphone de test")
    assertEquals("Téléphone de test", store.readName(BASE))
    store.erase(BASE)
    assertNull("the erase takes the token", store.read(BASE))
    assertNull("the erase takes the name", store.readName(BASE))
    assertEquals("the erase leaves the address at work", BASE, store.readActiveBase())
    store.eraseActiveBase()
    assertNull("the address at work is erased alone", store.readActiveBase())
  }

  @Test
  fun theMemoryStoreKeepsOneTokenPerAddress() = runBlocking {
    val store = MemoryPairedStore()
    store.write("token-of-a-test", BASE)
    store.write("token-of-another-test", "https://other.example.net")
    assertEquals("token-of-a-test", store.read(BASE))
    assertEquals("token-of-another-test", store.read("https://other.example.net"))
    store.erase(BASE)
    assertEquals("an erase leaves the other addresses alone", "token-of-another-test", store.read("https://other.example.net"))
  }

  // MARK: The store of the device declares the interface

  @Test
  fun theDeviceStoreDeclaresThePairedStoreInterface() {
    assertTrue(PairedStore::class.java.isAssignableFrom(DeviceTokenStore::class.java))
  }
}
