package com.thinnytt.pocket.core

import java.net.URLEncoder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

private const val BASE = "https://home.example.net:47321"
private const val CODE = "123456"

class PairingLinkTest {

  // MARK: The round trip of build and parse

  @Test
  fun theLinkRoundTripsWithoutAName() {
    // A refusal left over by an earlier parse goes away once a good one is read.
    PairingLink.parse("not a link at all")
    assertEquals(PairingLink.Refusal.NOT_A_LINK, PairingLink.refusal)
    val link = PairingLink.build(BASE, CODE)
    assertEquals("thinnytt://pair?base=${URLEncoder.encode(BASE, "UTF-8")}&code=$CODE", link)
    val parts = PairingLink.parse(link ?: "") ?: throw AssertionError("a good link reads")
    assertEquals(BASE, parts.base)
    assertEquals(CODE, parts.code)
    assertNull("a link without a name reads no name", parts.name)
    assertNull("a good parse leaves no refusal", PairingLink.refusal)
  }

  @Test
  fun theLinkRoundTripsWithAFrenchName() {
    val name = "Téléphone de test"
    val link = PairingLink.build(BASE, CODE, name) ?: throw AssertionError("a good link builds")
    // The name travels encoded as a form: no accent and no space in the link itself.
    assertFalse("the name is not carried in clear", link.contains(name))
    val parts = PairingLink.parse(link) ?: throw AssertionError("a good link reads")
    assertEquals(BASE, parts.base)
    assertEquals(CODE, parts.code)
    assertEquals(name, parts.name)
    assertNull(PairingLink.refusal)
  }

  // MARK: The refusals

  @Test
  fun aLinkOfAnotherSchemeOrHostReadsNotALink() {
    val good = PairingLink.build(BASE, CODE) ?: throw AssertionError("a good link builds")
    val wrongScheme = good.replaceFirst("thinnytt://pair", "https://pair")
    assertNull(wrongScheme, PairingLink.parse(wrongScheme))
    assertEquals(PairingLink.Refusal.NOT_A_LINK, PairingLink.refusal)
    val wrongHost = good.replaceFirst("thinnytt://pair", "thinnytt://other")
    assertNull(wrongHost, PairingLink.parse(wrongHost))
    assertEquals(PairingLink.Refusal.NOT_A_LINK, PairingLink.refusal)
    assertNull("a text that is no URI at all", PairingLink.parse("a word, not a link"))
    assertEquals(PairingLink.Refusal.NOT_A_LINK, PairingLink.refusal)
  }

  @Test
  fun anAddressOffTheLoopbackReadsBadAddress() {
    val base = "http://10.0.2.2:47322"
    val link = "thinnytt://pair?base=${URLEncoder.encode(base, "UTF-8")}&code=$CODE"
    assertNull(PairingLink.parse(link))
    assertEquals(PairingLink.Refusal.BAD_ADDRESS, PairingLink.refusal)
  }

  @Test
  fun aCodeOfFiveDigitsReadsBadCode() {
    val link = "thinnytt://pair?base=${URLEncoder.encode(BASE, "UTF-8")}&code=12345"
    assertNull(PairingLink.parse(link))
    assertEquals(PairingLink.Refusal.BAD_CODE, PairingLink.refusal)
  }

  @Test
  fun aLinkWithoutABaseReadsBadAddress() {
    assertNull(PairingLink.parse("thinnytt://pair?code=$CODE"))
    assertEquals(PairingLink.Refusal.BAD_ADDRESS, PairingLink.refusal)
  }

  @Test
  fun anEmptyOrBlankNameReadsNoName() {
    val empty = "thinnytt://pair?base=${URLEncoder.encode(BASE, "UTF-8")}&code=$CODE&name="
    val parts = PairingLink.parse(empty) ?: throw AssertionError("a link with an empty name reads")
    assertEquals(BASE, parts.base)
    assertEquals(CODE, parts.code)
    assertNull("an empty name reads no name", parts.name)
    val blank = "thinnytt://pair?base=${URLEncoder.encode(BASE, "UTF-8")}&code=$CODE&name=" +
      URLEncoder.encode("   ", "UTF-8")
    assertNull("a name of spaces alone reads no name", PairingLink.parse(blank)?.name)
    assertNull(PairingLink.refusal)
  }

  @Test
  fun aMalformedEscapeReadsNotALink() {
    val link = "thinnytt://pair?base=${URLEncoder.encode(BASE, "UTF-8")}&code=$CODE&name=%zz"
    assertNull(PairingLink.parse(link))
    assertEquals(PairingLink.Refusal.NOT_A_LINK, PairingLink.refusal)
  }

  @Test
  fun aLongNameIsCutToTheLimitOfTheDaemon() {
    val longName = "Téléphone ".repeat(12)
    val link = "thinnytt://pair?base=${URLEncoder.encode(BASE, "UTF-8")}&code=$CODE&name=" +
      URLEncoder.encode(longName, "UTF-8")
    val parts = PairingLink.parse(link) ?: throw AssertionError("a long name reads")
    assertEquals(Pairing.DEVICE_NAME_LIMIT, parts.name?.length ?: -1)
    assertEquals("Téléphone ".repeat(6), parts.name)
  }

  @Test
  fun anUppercaseSchemeAndHostReadAsTheLowercaseOnes() {
    val link = "THINNYTT://PAIR?base=${URLEncoder.encode(BASE, "UTF-8")}&code=$CODE"
    val parts = PairingLink.parse(link) ?: throw AssertionError("an uppercase link reads")
    assertEquals(BASE, parts.base)
    assertEquals(CODE, parts.code)
    assertNull(parts.name)
    assertNull(PairingLink.refusal)
  }

  // MARK: What build refuses

  @Test
  fun buildRefusesABadAddressOrABadCode() {
    assertNull("an http address off the loopback builds nothing", PairingLink.build("http://10.0.2.2:47322", CODE))
    assertNull("a code that is not six digits builds nothing", PairingLink.build(BASE, "12a456"))
  }
}
