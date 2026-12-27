package com.thinnytt.pocket.core.script

import com.thinnytt.pocket.core.MemoryTokenStore
import com.thinnytt.pocket.core.PairedStore
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * The twin in memory of the store of the device, for the tests: a [MemoryTokenStore] for the
 * tokens, plus the address at work and the names, guarded by a mutex. Like the store of the
 * device, the erase of an address takes its token and its name, and leaves the address at
 * work alone.
 */
class MemoryPairedStore : PairedStore {

  private val mutex = Mutex()
  private val tokens = MemoryTokenStore()
  private var activeBase: String? = null
  private val names = HashMap<String, String>()

  override suspend fun readActiveBase(): String? {
    return mutex.withLock { activeBase }
  }

  override suspend fun writeActiveBase(base: String) {
    mutex.withLock { activeBase = base }
  }

  override suspend fun eraseActiveBase() {
    mutex.withLock { activeBase = null }
  }

  override suspend fun read(base: String): String? {
    return tokens.read(base)
  }

  override suspend fun write(token: String, base: String) {
    tokens.write(token, base)
  }

  override suspend fun erase(base: String) {
    tokens.erase(base)
    mutex.withLock { names.remove(base) }
  }

  override suspend fun readName(base: String): String? {
    return mutex.withLock { names[base] }
  }

  override suspend fun writeName(base: String, name: String) {
    mutex.withLock { names[base] = name }
  }
}
