import { describe, expect, test } from "bun:test";
import { createECDH } from "node:crypto";
import { createVapidAuthorization, encryptPushPayload, generateVapidKeys } from "../src/web-push";

/**
 * The protocol of Web Push, checked against the standards themselves. The vectors of RFC 5869 pin
 * HKDF, a decrypter written from RFC 8291 and RFC 8188 alone reads what the module sealed, and the
 * JWT of RFC 8292 is verified by WebCrypto itself. Every key of every test is made at run time:
 * no key stands in this file.
 */

/** A push endpoint as a push service hands one over: https, no query, no credentials. */
const ENDPOINT = "https://push.example.net/p/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV";

function text(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(new TextEncoder().encode(value));
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function encodeBase64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function decodeBase64url(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(value, "base64url"));
}

/** The message a refused input carries, or a mark when nothing was refused. */
async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "no refusal was raised";
}

async function hmacSha256(
  key: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", hmac, data));
}

/** HKDF-Extract (RFC 5869, section 2.2): PRK = HMAC-Hash(salt, IKM). */
async function hkdfExtract(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  // RFC 5869, section 2.2: a salt of no length stands for the zero string of the hash length.
  return hmacSha256(salt.length > 0 ? salt : new Uint8Array(32), ikm);
}

/** HKDF-Expand (RFC 5869, section 2.3): T(i) = HMAC-Hash(PRK, T(i-1) || info || i). */
async function hkdfExpand(
  prk: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const blocks: Uint8Array[] = [];
  let previous = new Uint8Array(0);
  let counter = 1;
  let total = 0;
  while (total < length) {
    previous = await hmacSha256(prk, concatBytes(previous, info, new Uint8Array([counter])));
    blocks.push(previous);
    total += previous.length;
    counter += 1;
  }
  return concatBytes(...blocks).slice(0, length);
}

/** One HKDF run as RFC 5869 defines it: extract with the salt, then expand to the length asked. */
async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return hkdfExpand(await hkdfExtract(salt, ikm), info, length);
}

interface RecordHeader {
  salt: Uint8Array<ArrayBuffer>;
  rs: number;
  idlen: number;
  keyid: Uint8Array<ArrayBuffer>;
}

/** The aes128gcm header (RFC 8188, section 2): salt (16) || rs (4) || idlen (1) || keyid. */
function readRecordHeader(body: Uint8Array<ArrayBuffer>): RecordHeader {
  if (body.length < 87) throw new Error("the body is too short for an aes128gcm header");
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
  const idlen = body[20];
  const keyid = body.slice(21, 21 + idlen);
  if (keyid.length !== idlen) throw new Error("the keyid of the header is cut");
  return { salt, rs, idlen, keyid };
}

/**
 * A decrypter written from RFC 8291 and RFC 8188 alone, apart from the module: it makes its own
 * ECDH with WebCrypto and its own HKDF with HMAC. It imports nothing of web-push.ts.
 */
async function decryptPushRecord(
  body: Uint8Array<ArrayBuffer>,
  uaPrivate: CryptoKey,
  uaPublic: Uint8Array<ArrayBuffer>,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const header = readRecordHeader(body);
  if (header.idlen !== 65) throw new Error(`the header carries idlen ${header.idlen}, a push record carries 65`);
  if (header.keyid[0] !== 0x04) throw new Error("the keyid of the header is not an uncompressed point");
  const record = body.slice(21 + header.idlen);
  if (record.length > header.rs) throw new Error("the record is longer than rs says");
  if (record.length < 17) throw new Error("the record is too short to hold a tag and a delimiter");

  // RFC 8291, section 3.3: HKDF(salt=auth_secret, IKM=ecdh_secret, info=key_info, L=32), where
  // key_info = "WebPush: info" || 0x00 || ua_public || as_public.
  const asPublic = await crypto.subtle.importKey("raw", header.keyid, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asPublic }, uaPrivate, 256));
  const keyInfo = concatBytes(text("WebPush: info"), new Uint8Array([0x00]), uaPublic, header.keyid);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  // RFC 8188, section 2, AEAD_AES_128_GCM: PRK from the salt of the header, then CEK and NONCE.
  const prk = await hkdfExtract(header.salt, ikm);
  const cek = await hkdfExpand(prk, concatBytes(text("Content-Encoding: aes128gcm"), new Uint8Array([0x00])), 16);
  const nonce = await hkdfExpand(prk, concatBytes(text("Content-Encoding: nonce"), new Uint8Array([0x00])), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  let plaintext: Uint8Array<ArrayBuffer>;
  try {
    plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, record));
  } catch {
    throw new Error("the record did not decrypt: wrong key or broken tag");
  }

  // RFC 8188, section 2: the padding delimiter is the last non-zero octet of the record; the last
  // record of a push message carries the value 2, and the octets after it are padding.
  let delimiter = -1;
  for (let index = plaintext.length - 1; index >= 0; index -= 1) {
    if (plaintext[index] !== 0) {
      delimiter = index;
      break;
    }
  }
  if (delimiter < 0) throw new Error("the record holds no padding delimiter");
  if (plaintext[delimiter] !== 0x02) {
    throw new Error(`the padding delimiter is 0x${plaintext[delimiter].toString(16)}, the last record carries 0x02`);
  }
  for (let index = delimiter + 1; index < plaintext.length; index += 1) {
    if (plaintext[index] !== 0) throw new Error("an octet stands after the padding delimiter");
  }
  return plaintext.slice(0, delimiter);
}

/** A subscription as a browser hands one over: p256dh and auth in base64url, keys made now. */
async function makeSubscription(): Promise<{
  p256dh: string;
  auth: string;
  uaPrivate: CryptoKey;
  uaPublic: Uint8Array<ArrayBuffer>;
  authBytes: Uint8Array<ArrayBuffer>;
}> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const authBytes = crypto.getRandomValues(new Uint8Array(16)) as Uint8Array<ArrayBuffer>;
  return {
    p256dh: encodeBase64url(uaPublic),
    auth: encodeBase64url(authBytes),
    uaPrivate: pair.privateKey,
    uaPublic,
    authBytes,
  };
}

/** The claims of the JWT inside a vapid authorization, read by the test alone. */
function claimsOf(authorization: string): { aud: string; exp: number; sub: string } {
  const token = authorization.slice("vapid t=".length).split(", ")[0].slice(2);
  const claimsPart = token.split(".")[1];
  return JSON.parse(Buffer.from(claimsPart, "base64url").toString()) as { aud: string; exp: number; sub: string };
}

const RFC_5869_VECTORS: Array<{ name: string; ikm: string; salt: string; info: string; length: number; prk: string; okm: string }> = [
  {
    name: "test case 1: a basic run of SHA-256",
    ikm: "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b",
    salt: "000102030405060708090a0b0c",
    info: "f0f1f2f3f4f5f6f7f8f9",
    length: 42,
    prk: "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5",
    okm: "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
  },
  {
    name: "test case 2: longer inputs and output",
    ikm: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f404142434445464748494a4b4c4d4e4f",
    salt: "606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9fa0a1a2a3a4a5a6a7a8a9aaabacadaeaf",
    info: "b0b1b2b3b4b5b6b7b8b9babbbcbdbebfc0c1c2c3c4c5c6c7c8c9cacbcccdcecfd0d1d2d3d4d5d6d7d8d9dadbdcdddedfe0e1e2e3e4e5e6e7e8e9eaebecedeeeff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff",
    length: 82,
    prk: "06a6b88c5853361a06104c9ceb35b45cef760014904671014a193f40c15fc244",
    okm: "b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71cc30c58179ec3e87c14c01d5c1f3434f1d87",
  },
  {
    name: "test case 3: a salt and an info of no length",
    ikm: "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b",
    salt: "",
    info: "",
    length: 42,
    prk: "19ef24a32c717b167f33a91d6f648bdf96596776afdb6377ac434c1c293ccb04",
    okm: "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8",
  },
];

describe("the HKDF primitive under the vectors of RFC 5869", () => {
  for (const vector of RFC_5869_VECTORS) {
    test(vector.name, async () => {
      const prk = await hkdfExtract(hexToBytes(vector.salt), hexToBytes(vector.ikm));
      expect(bytesToHex(prk)).toBe(vector.prk);
      const okm = await hkdfExpand(prk, hexToBytes(vector.info), vector.length);
      expect(bytesToHex(okm)).toBe(vector.okm);
    });
  }
});

describe("the body of a push message (RFC 8291 sealed as aes128gcm of RFC 8188)", () => {
  test("seals a payload the decrypter written from the RFC reads back", async () => {
    const subscription = await makeSubscription();
    const payload = concatBytes(text("Deux mots, ünïcode, ☂"), new Uint8Array([0x00, 0x01, 0xff, 0x00]));
    const body = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      payload,
    });
    // 86 bytes of header, the payload, the delimiter of the last record, the tag of the AEAD.
    expect(body.length).toBe(86 + payload.length + 1 + 16);
    const round = await decryptPushRecord(body, subscription.uaPrivate, subscription.uaPublic, subscription.authBytes);
    expect(bytesEqual(round, payload)).toBe(true);
  });

  test("carries a header of salt 16, rs 4096, idlen 65 and the ephemeral point as keyid", async () => {
    const subscription = await makeSubscription();
    const body = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      payload: text("payload"),
    });
    expect(body[20]).toBe(65);
    expect(Array.from(body.slice(16, 20))).toEqual([0x00, 0x00, 0x10, 0x00]);
    const keyid = body.slice(21, 86);
    expect(keyid.length).toBe(65);
    expect(keyid[0]).toBe(0x04);
    // WebCrypto refuses a raw key that is not a point of the curve: the import is the check.
    const asPublic = await crypto.subtle.importKey("raw", keyid, { name: "ECDH", namedCurve: "P-256" }, false, []);
    expect(asPublic.type).toBe("public");
    // A fresh ephemeral key pair and a fresh salt stand in every message.
    const second = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      payload: text("payload"),
    });
    expect(bytesEqual(second.slice(21, 86), keyid)).toBe(false);
    expect(bytesEqual(second.slice(0, 16), body.slice(0, 16))).toBe(false);
  });

  test("seals for one subscription alone: another one fails the tag", async () => {
    const first = await makeSubscription();
    const second = await makeSubscription();
    const body = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: first.p256dh,
      auth: first.auth,
      payload: text("secret"),
    });
    await expect(decryptPushRecord(body, second.uaPrivate, second.uaPublic, second.authBytes)).rejects.toThrow(
      "did not decrypt",
    );
  });

  test("a flipped octet of the record breaks the tag", async () => {
    const subscription = await makeSubscription();
    const body = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      payload: text("secret"),
    });
    const broken = body.slice();
    broken[90] ^= 0x01;
    await expect(
      decryptPushRecord(broken, subscription.uaPrivate, subscription.uaPublic, subscription.authBytes),
    ).rejects.toThrow("did not decrypt");
  });

  test("an empty payload is the delimiter alone and reads back empty", async () => {
    const subscription = await makeSubscription();
    const body = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      payload: new Uint8Array(0),
    });
    expect(body.length).toBe(86 + 1 + 16);
    const round = await decryptPushRecord(body, subscription.uaPrivate, subscription.uaPublic, subscription.authBytes);
    expect(round.length).toBe(0);
  });

  test("the payload at the 3 KB limit seals, one byte more is refused", async () => {
    const subscription = await makeSubscription();
    const atLimit = new Uint8Array(3072).fill(0xab);
    const body = await encryptPushPayload({
      endpoint: ENDPOINT,
      p256dh: subscription.p256dh,
      auth: subscription.auth,
      payload: atLimit,
    });
    const round = await decryptPushRecord(body, subscription.uaPrivate, subscription.uaPublic, subscription.authBytes);
    expect(bytesEqual(round, atLimit)).toBe(true);
    expect(
      await refusal(() =>
        encryptPushPayload({
          endpoint: ENDPOINT,
          p256dh: subscription.p256dh,
          auth: subscription.auth,
          payload: new Uint8Array(3073),
        }),
      ),
    ).toBe("the payload is 3073 bytes, a push message carries at most 3072 bytes");
  });
});

describe("the authorization of VAPID (RFC 8292)", () => {
  test("answers vapid t=, k= with a JWT that WebCrypto verifies", async () => {
    const keys = await generateVapidKeys();
    const authorization = await createVapidAuthorization({
      endpoint: ENDPOINT,
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      subject: "mailto:owner@example.com",
    });
    expect(authorization.startsWith("vapid t=")).toBe(true);
    const [jwt, keyPart] = authorization.slice("vapid t=".length).split(", ");
    expect(keyPart).toBe(`k=${keys.publicKey}`);
    const [head, claimsPart, signaturePart] = jwt.split(".");
    expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = claimsOf(authorization);
    expect(claims.aud).toBe("https://push.example.net");
    expect(claims.sub).toBe("mailto:owner@example.com");
    expect(Number.isInteger(claims.exp)).toBe(true);
    // RFC 8292, section 5: ES256 signs the two first parts, as the raw 64 bytes r || s.
    const signedData = text(`${head}.${claimsPart}`);
    const raw = decodeBase64url(signaturePart);
    expect(raw.length).toBe(64);
    const verifyKey = await crypto.subtle.importKey(
      "raw",
      decodeBase64url(keys.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, raw, signedData)).toBe(true);
    // A claims part one character away: the same signature does not cover it.
    const flipped = claimsPart.startsWith("a") ? `b${claimsPart.slice(1)}` : `a${claimsPart.slice(1)}`;
    const tampered = text(`${head}.${flipped}`);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, raw, tampered)).toBe(false);
  });

  test("the audience is the origin of the endpoint, port included when it is not the default", async () => {
    const keys = await generateVapidKeys();
    const parameters = { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:owner@example.com" };
    expect(claimsOf(await createVapidAuthorization({ endpoint: "https://push.example.net/p/abc", ...parameters })).aud).toBe(
      "https://push.example.net",
    );
    expect(
      claimsOf(await createVapidAuthorization({ endpoint: "https://push.example.net:8443/p/abc", ...parameters })).aud,
    ).toBe("https://push.example.net:8443");
    expect(
      claimsOf(await createVapidAuthorization({ endpoint: "https://push.example.net:443/p/abc", ...parameters })).aud,
    ).toBe("https://push.example.net");
  });

  test("exp stands in the future, at most 24 hours ahead", async () => {
    const keys = await generateVapidKeys();
    const parameters = { endpoint: ENDPOINT, publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:owner@example.com" };
    const before = Math.floor(Date.now() / 1000);
    const byDefault = claimsOf(await createVapidAuthorization(parameters)).exp;
    expect(byDefault - before).toBeGreaterThanOrEqual(43_199);
    expect(byDefault - before).toBeLessThanOrEqual(43_201);
    const atTwentyFourHours = claimsOf(await createVapidAuthorization({ ...parameters, exp: before + 86_400 })).exp;
    expect(atTwentyFourHours).toBe(before + 86_400);
    expect(
      await refusal(() => createVapidAuthorization({ ...parameters, exp: before - 10 })),
    ).toBe(`the exp claim ${before - 10} is already in the past`);
    expect(
      await refusal(() => createVapidAuthorization({ ...parameters, exp: before + 90_000 })),
    ).toBe(`the exp claim ${before + 90_000} is more than 24 hours ahead`);
    expect(await refusal(() => createVapidAuthorization({ ...parameters, exp: before + 0.5 }))).toBe(
      "the exp claim must be an integer number of seconds",
    );
  });

  test("the subject must be a mailto: or https: address", async () => {
    const keys = await generateVapidKeys();
    const parameters = { endpoint: ENDPOINT, publicKey: keys.publicKey, privateKey: keys.privateKey };
    expect(await refusal(() => createVapidAuthorization({ ...parameters, subject: "http://example.com/owner" }))).toBe(
      "the subject of VAPID must be a mailto: or https: address, got http://example.com/owner",
    );
    expect(await refusal(() => createVapidAuthorization({ ...parameters, subject: "owner@example.com" }))).toBe(
      "the subject of VAPID must be a mailto: or https: address, got owner@example.com",
    );
  });
});

describe("the keys of VAPID", () => {
  test("two calls give two different pairs", async () => {
    const first = await generateVapidKeys();
    const second = await generateVapidKeys();
    expect(first.publicKey).not.toBe(second.publicKey);
    expect(first.privateKey).not.toBe(second.privateKey);
  });

  test("the public key is 65 bytes starting 0x04 and derives from the 32-byte private key", async () => {
    const keys = await generateVapidKeys();
    const publicKey = decodeBase64url(keys.publicKey);
    const privateKey = decodeBase64url(keys.privateKey);
    expect(publicKey.length).toBe(65);
    expect(publicKey[0]).toBe(0x04);
    expect(privateKey.length).toBe(32);
    // The scalar alone gives the point back: the private key is imported from its 32 bytes.
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(privateKey);
    expect(bytesEqual(new Uint8Array(ecdh.getPublicKey()), publicKey)).toBe(true);
  });
});

describe("the refusals of the inputs", () => {
  test("an endpoint that is not https:, or holds a query string, credentials or no host", async () => {
    const keys = await generateVapidKeys();
    const subscription = await makeSubscription();
    const vapidParameters = { publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:owner@example.com" };
    const cases: Array<[string, string]> = [
      ["http://push.example.net/p/abc", "the push endpoint must use https:, got http:"],
      ["https://push.example.net/p/abc?token=1", "the push endpoint must not hold a query string"],
      ["https://user:pass@push.example.net/p/abc", "the push endpoint must not hold credentials"],
      ["user@push.example.net/p/abc", "the push endpoint is not a valid URL"],
    ];
    for (const [endpoint, message] of cases) {
      expect(await refusal(() => createVapidAuthorization({ endpoint, ...vapidParameters }))).toBe(message);
      expect(
        await refusal(() =>
          encryptPushPayload({ endpoint, p256dh: subscription.p256dh, auth: subscription.auth, payload: text("payload") }),
        ),
      ).toBe(message);
    }
  });

  test("a key that does not decode or does not have the bytes it must have", async () => {
    const keys = await generateVapidKeys();
    const subscription = await makeSubscription();
    const vapidParameters = { endpoint: ENDPOINT, publicKey: keys.publicKey, privateKey: keys.privateKey, subject: "mailto:owner@example.com" };
    const encrypt = (p256dh: string, auth: string) =>
      encryptPushPayload({ endpoint: ENDPOINT, p256dh, auth, payload: text("payload") });
    const shortPublic = encodeBase64url(decodeBase64url(keys.publicKey).slice(0, 40));
    expect(await refusal(() => createVapidAuthorization({ ...vapidParameters, publicKey: shortPublic }))).toBe(
      "the VAPID public key must decode to 65 bytes, got 40",
    );
    const compressed = encodeBase64url(new Uint8Array([0x03, ...decodeBase64url(keys.publicKey).slice(1)]));
    expect(await refusal(() => createVapidAuthorization({ ...vapidParameters, publicKey: compressed }))).toBe(
      "the VAPID public key must be an uncompressed point starting with 0x04",
    );
    expect(await refusal(() => createVapidAuthorization({ ...vapidParameters, privateKey: encodeBase64url(new Uint8Array(31)) }))).toBe(
      "the VAPID private key must decode to 32 bytes, got 31",
    );
    const shortP256dh = encodeBase64url(decodeBase64url(subscription.p256dh).slice(0, 64));
    expect(await refusal(() => encrypt(shortP256dh, subscription.auth))).toBe(
      "the p256dh key of the subscription must decode to 65 bytes, got 64",
    );
    const compressedP256dh = encodeBase64url(new Uint8Array([0x02, ...decodeBase64url(subscription.p256dh).slice(1)]));
    expect(await refusal(() => encrypt(compressedP256dh, subscription.auth))).toBe(
      "the p256dh key of the subscription must be an uncompressed point starting with 0x04",
    );
    const shortAuth = encodeBase64url(new Uint8Array(15));
    expect(await refusal(() => encrypt(subscription.p256dh, shortAuth))).toBe(
      "the auth secret of the subscription must decode to 16 bytes, got 15",
    );
  });

  test("a base64url that does not decode", async () => {
    const keys = await generateVapidKeys();
    const subscription = await makeSubscription();
    const vapidParameters = { endpoint: ENDPOINT, privateKey: keys.privateKey, subject: "mailto:owner@example.com" };
    expect(await refusal(() => createVapidAuthorization({ ...vapidParameters, publicKey: "not base64!!" }))).toBe(
      "the VAPID public key is not valid base64url",
    );
    expect(
      await refusal(() => encryptPushPayload({ endpoint: ENDPOINT, p256dh: "abcde", auth: subscription.auth, payload: text("payload") })),
    ).toBe("the p256dh key of the subscription is not valid base64url");
  });

  test("a public key of VAPID that does not match its private key", async () => {
    const first = await generateVapidKeys();
    const second = await generateVapidKeys();
    expect(
      await refusal(() =>
        createVapidAuthorization({
          endpoint: ENDPOINT,
          publicKey: second.publicKey,
          privateKey: first.privateKey,
          subject: "mailto:owner@example.com",
        }),
      ),
    ).toBe("the VAPID public key does not match the private key");
  });
});
