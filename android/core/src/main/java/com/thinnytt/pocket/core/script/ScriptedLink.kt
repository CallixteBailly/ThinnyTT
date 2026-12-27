package com.thinnytt.pocket.core.script

import com.thinnytt.pocket.core.DaemonEvent
import com.thinnytt.pocket.core.LinkFactory
import com.thinnytt.pocket.core.LinkListener
import com.thinnytt.pocket.core.LinkSocket

/**
 * A factory of link that never opens a socket. The listener of each socket is kept: a test
 * says that the link opened, pushes its frames, drops it, or refuses it.
 */
class ScriptedLink : LinkFactory {

  /** One socket the link opened, with the address, the headers and the listener it gave. */
  class Socket(
    val url: String,
    val headers: Map<String, String>,
    val listener: LinkListener,
  ) : LinkSocket {

    /** True once the link itself closed the socket (a stop, or the end of a dropped one). Volatile: [ScriptedLink.live] reads it from the thread of the test while the link closes from another. */
    @Volatile
    var closed = false
      private set

    /** The texts the link sent over this socket, in order. */
    private val texts = ArrayList<String>()

    override fun send(text: String) {
      synchronized(texts) { texts.add(text) }
    }

    /** What the link sent so far, in order. */
    fun sent(): List<String> = synchronized(texts) { texts.toList() }

    override fun close(code: Int, reason: String?) {
      closed = true
    }
  }

  private val opened = ArrayList<Socket>()

  /** The sockets the link opened, in the order it opened them. */
  val sockets: List<Socket> get() = synchronized(opened) { opened.toList() }

  /** How many sockets the link opened so far. */
  val opens: Int get() = synchronized(opened) { opened.size }

  /** Says every socket not closed that it opened. */
  fun openAll() {
    live().forEach { socket -> socket.listener.onOpen() }
  }

  /** Gives one frame, as text, to every socket not closed, in the order they opened. */
  fun push(frame: String) {
    live().forEach { socket -> socket.listener.onText(frame) }
  }

  /** Gives the frame of one event to every socket not closed. */
  fun push(event: DaemonEvent) {
    push(event.frame())
  }

  /** Says every socket not closed that the daemon closed it. */
  fun drop() {
    live().forEach { socket -> socket.listener.onClosed() }
  }

  /** Says every socket not closed that the upgrade was refused with this status. */
  fun refuse(status: Int) {
    live().forEach { socket -> socket.listener.onLost(status) }
  }

  /** The sockets still open, in the order they opened. A closed socket hears nothing more. */
  private fun live(): List<Socket> = sockets.filter { socket -> !socket.closed }

  override fun open(url: String, headers: Map<String, String>, listener: LinkListener): LinkSocket {
    val socket = Socket(url, LinkedHashMap(headers), listener)
    synchronized(opened) { opened.add(socket) }
    return socket
  }
}
