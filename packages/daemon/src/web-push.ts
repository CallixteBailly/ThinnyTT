import { createECDH } from "node:crypto";

/**
 * Web Push, the protocol alone: the keys of VAPID (RFC 8292), the Authorization header of a push
 * request, and the sealed body of a message (RFC 8291, with the aes128gcm record coding of
 * RFC 8188 and the HKDF of RFC 5869). The module sends nothing: it has no fetch. Every input is
 * checked before a byte of the answer is built, and each refusal says what is wrong.
 */

/** RFC 8291, section 3.1: an uncompressed P-256 public key, 0x04 || x (32) || y (32). */
const P256_PUBLIC_KEY_BYTES = 65;
/** The scalar of a P-256 private key, 32 raw octets in base64url. */
const P256_PRIVATE_KEY_BYTES = 32;
/** RFC 8291, section 3.2: the authentication secret of a subscription is 16 octets. */
const AUTH_SECRET_BYTES = 16;
/** RFC 8188, section 2: the salt of the header is 16 octets. */
const SALT_BYTES = 16;
/** RFC 8188, section 2: the record size, which includes the 16 octets of the tag. */
const RECORD_SIZE = 4096;
/** The limit this project puts on a payload: 3 KB, well below what a push service must take. */
const MAX_PAYLOAD_BYTES = 3072;
/** The default life of the JWT: 12 hours, half of what RFC 8292, section 5 allows at most. */
const DEFAULT_EXPIRY_SECONDS = 43_200;
/** RFC 8292, section 5: the exp claim MUST NOT be more than 24 hours from the time of the request. */
const MAX_EXPIRY_SECONDS = 86_400;

/** A pair of VAPID keys as the Web Push ecosystem keeps them, both in base64url without padding. */
export interface VapidKeys {
  /** The 65 raw bytes of the uncompressed public point: the form applicationServerKey takes. */
  publicKey: string;
  /** The 32 raw bytes of the private scalar. */
  privateKey: string;
}

export interface VapidAuthorizationParams {
  /** The endpoint the push service gave the browser: its origin becomes the aud claim. */
  endpoint: string;
  /** The public key of VAPID, 65 raw bytes in base64url: the k parameter of the header. */
  publicKey: string;
  /** The private key of VAPID, 32 raw bytes in base64url: the key the JWT is signed with. */
  privateKey: string;
  /** A contact for the application server, as RFC 8292, section 5 asks: a mailto: or https: URI. */
  subject: string;
  /**
   * The exp claim, in epoch seconds. Left out, it stands 12 hours ahead; given, it must be an
   * integer in the future and at most 24 hours ahead (RFC 8292, section 5).
   */
  exp?: number;
}

export interface PushPayloadParams {
  /** The endpoint the push service gave the browser, checked before anything is sealed. */
  endpoint: string;
  /** The p256dh public key of the subscription, 65 raw bytes in base64url. */
  p256dh: string;
  /** The auth secret of the subscription, 16 raw bytes in base64url. */
  auth: string;
  /** The payload to seal, at most 3 KB. */
  payload: Uint8Array;
}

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

function encodeBase64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

/**
 * Decodes base64url without padding, and refuses anything else by name: the alphabet of RFC 4648
 * section 5 alone, no padding character, and a length that base64url cannot have.
 */
function decodeBase64url(value: string, label: string): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`${label} is not valid base64url`);
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  return new Uint8Array(Buffer.from(padded, "base64"));
}

/**
 * The endpoint of a subscription: https alone, no query string, no user information, a host to
 * call. A refusal says which of these is wrong, and nothing else is done with the endpoint.
 */
function assertEndpoint(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("the push endpoint is not a valid URL");
  }
  if (url.protocol !== "https:") throw new Error(`the push endpoint must use https:, got ${url.protocol}`);
  if (url.search !== "") throw new Error("the push endpoint must not hold a query string");
  if (url.username !== "" || url.password !== "") throw new Error("the push endpoint must not hold credentials");
  if (url.hostname === "") throw new Error("the push endpoint has no host");
  return url;
}

/** An uncompressed P-256 point, 65 bytes starting with 0x04 (RFC 8291, section 3.1). */
function assertUncompressedPoint(key: Uint8Array, label: string): void {
  if (key.length !== P256_PUBLIC_KEY_BYTES) {
    throw new Error(`${label} must decode to ${P256_PUBLIC_KEY_BYTES} bytes, got ${key.length}`);
  }
  if (key[0] !== 0x04) throw new Error(`${label} must be an uncompressed point starting with 0x04`);
}

/** RFC 8292, section 5: the sub claim is a mailto: or an https: URI. */
function assertSubject(subject: string): void {
  if (!subject.startsWith("mailto:") && !subject.startsWith("https:")) {
    throw new Error(`the subject of VAPID must be a mailto: or https: address, got ${subject}`);
  }
}

/** The exp claim: in the future, an integer, and at most 24 hours ahead (RFC 8292, section 5). */
function assertExpiry(exp: number | undefined, nowSeconds: number): number {
  if (exp === undefined) return nowSeconds + DEFAULT_EXPIRY_SECONDS;
  if (!Number.isSafeInteger(exp)) throw new Error("the exp claim must be an integer number of seconds");
  if (exp <= nowSeconds) throw new Error(`the exp claim ${exp} is already in the past`);
  if (exp > nowSeconds + MAX_EXPIRY_SECONDS) throw new Error(`the exp claim ${exp} is more than 24 hours ahead`);
  return exp;
}

/**
 * The public point a private scalar gives back, through the ECDH of node:crypto. A pair that does
 * not fit is refused before anything is signed: a JWT signed with one key and advertised with
 * another is refused by every push service, and the refusal of the service says nothing of the
 * real mistake.
 */
function assertVapidKeyPair(privateKey: Uint8Array, publicKey: Uint8Array): void {
  let derived: Uint8Array;
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(privateKey);
    derived = new Uint8Array(ecdh.getPublicKey());
  } catch {
    throw new Error("the VAPID private key is not a valid P-256 scalar");
  }
  for (let index = 0; index < P256_PUBLIC_KEY_BYTES; index += 1) {
    if (derived[index] !== publicKey[index]) {
      throw new Error("the VAPID public key does not match the private key");
    }
  }
}

/** One HKDF run (RFC 5869): extract with the salt, then expand to the length asked. */
async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, base, bytes * 8),
  );
}

function be32(value: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

function base64urlJson(value: unknown): string {
  return encodeBase64url(text(JSON.stringify(value)));
}

/**
 * The signature of ES256 as JWS keeps it: the raw 64 octets r || s (RFC 7518, section 3.4). A
 * WebCrypto engine may answer the DER form instead, a SEQUENCE of two INTEGERs: both are read
 * here, so the module behaves the same on every engine. Bun answers the raw form.
 */
function es256RawSignature(signed: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (signed.length === 64) return signed;
  if (signed.length < 8 || signed[0] !== 0x30 || signed[1] !== signed.length - 2) {
    throw new Error("the ES256 signature is neither the raw r || s form nor DER");
  }
  let at = 2;
  const readInteger = (): Uint8Array => {
    if (signed[at] !== 0x02) throw new Error("the ES256 signature is not a DER SEQUENCE of two INTEGERs");
    const length = signed[at + 1];
    let content = signed.slice(at + 2, at + 2 + length);
    if (content.length === 33 && content[0] === 0x00) content = content.slice(1);
    if (content.length > 32) throw new Error("the ES256 signature holds an integer of more than 32 bytes");
    const value = new Uint8Array(32);
    value.set(content, 32 - content.length);
    at += 2 + length;
    return value;
  };
  const r = readInteger();
  const s = readInteger();
  if (at !== signed.length) throw new Error("the ES256 signature holds octets after the two INTEGERs");
  return concatBytes(r, s);
}

/**
 * A pair of VAPID keys: P-256, the private key as the 32 raw bytes of its scalar in base64url, the
 * public one as the 65 raw bytes of the uncompressed point in base64url, which is the form the
 * browser takes in applicationServerKey. A fresh pair every call: the keys live in a secret store
 * of the caller, never in this file.
 */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { publicKey: encodeBase64url(publicKey), privateKey: encodeBase64url(decodeJwkScalar(jwk.d)) };
}

/** The d member of an exported EC JWK is the 32 raw bytes of the scalar in base64url. */
function decodeJwkScalar(d: string | undefined): Uint8Array {
  if (d === undefined) throw new Error("the private key of VAPID could not be exported");
  return decodeBase64url(d, "the private key of VAPID");
}

/**
 * The Authorization header of a push request (RFC 8292, section 4): `vapid t=<jwt>, k=<public
 * key>`. The JWT carries the header {"typ":"JWT","alg":"ES256"}, the origin of the endpoint as
 * aud, an exp at most 24 hours ahead, and the subject given by the caller; it is signed ES256 over
 * the two first parts, as the raw 64 bytes r || s (RFC 7518, section 3.4).
 */
export async function createVapidAuthorization(params: VapidAuthorizationParams): Promise<string> {
  const endpoint = assertEndpoint(params.endpoint);
  const publicKey = decodeBase64url(params.publicKey, "the VAPID public key");
  assertUncompressedPoint(publicKey, "the VAPID public key");
  const privateKey = decodeBase64url(params.privateKey, "the VAPID private key");
  if (privateKey.length !== P256_PRIVATE_KEY_BYTES) {
    throw new Error(`the VAPID private key must decode to ${P256_PRIVATE_KEY_BYTES} bytes, got ${privateKey.length}`);
  }
  assertSubject(params.subject);
  const exp = assertExpiry(params.exp, Math.floor(Date.now() / 1000));
  assertVapidKeyPair(privateKey, publicKey);

  const key = await crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: encodeBase64url(privateKey),
      x: encodeBase64url(publicKey.slice(1, 33)),
      y: encodeBase64url(publicKey.slice(33, 65)),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // RFC 6454, section 6.1: the Unicode serialization of the origin, which is what url.origin gives.
  const head = base64urlJson({ typ: "JWT", alg: "ES256" });
  const claims = base64urlJson({ aud: endpoint.origin, exp, sub: params.subject });
  const signedData = concatBytes(text(head), new Uint8Array([0x2e]), text(claims));
  const signed = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, signedData));
  const signature = encodeBase64url(es256RawSignature(signed));
  return `vapid t=${head}.${claims}.${signature}, k=${encodeBase64url(publicKey)}`;
}

/**
 * The body of a push message (RFC 8291, sealed in the aes128gcm record coding of RFC 8188): a
 * header of salt, record size and ephemeral public key, then one record sealed by AES-128-GCM.
 * The private key of VAPID never takes part here: RFC 8292 keeps signing and encryption keys
 * separate.
 */
export async function encryptPushPayload(params: PushPayloadParams): Promise<Uint8Array<ArrayBuffer>> {
  assertEndpoint(params.endpoint);
  if (!(params.payload instanceof Uint8Array)) throw new Error("the payload must be a Uint8Array");
  if (params.payload.length > MAX_PAYLOAD_BYTES) {
    throw new Error(`the payload is ${params.payload.length} bytes, a push message carries at most ${MAX_PAYLOAD_BYTES} bytes`);
  }
  const uaPublic = decodeBase64url(params.p256dh, "the p256dh key of the subscription");
  assertUncompressedPoint(uaPublic, "the p256dh key of the subscription");
  const authSecret = decodeBase64url(params.auth, "the auth secret of the subscription");
  if (authSecret.length !== AUTH_SECRET_BYTES) {
    throw new Error(`the auth secret of the subscription must decode to ${AUTH_SECRET_BYTES} bytes, got ${authSecret.length}`);
  }

  // RFC 8291, section 3.1: a fresh ephemeral P-256 key pair for each message.
  const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ephemeral.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, ephemeral.privateKey, 256));

  // RFC 8291, section 3.3: the auth secret of the subscription IS part of aes128gcm. It is the
  // salt of the HKDF that mixes the ECDH secret into the keying material, not a leftover of the
  // older "webpush" content coding. Dropping it here would derive keys the browser can never
  // agree on, and the message would fail the tag on the phone.
  const keyInfo = concatBytes(text("WebPush: info"), new Uint8Array([0x00]), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  // RFC 8291, section 3.4, over the salt of the message: cek_info and nonce_info hold no keyid and
  // no subscriber key, and the sequence number of the single record is zero.
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES)) as Uint8Array<ArrayBuffer>;
  const cek = await hkdf(salt, ikm, concatBytes(text("Content-Encoding: aes128gcm"), new Uint8Array([0x00])), 16);
  const nonce = await hkdf(salt, ikm, concatBytes(text("Content-Encoding: nonce"), new Uint8Array([0x00])), 12);

  // RFC 8188, section 2: the header of the record, then one record. The plaintext of the last
  // record is the payload and the delimiter 0x02; padding is optional and none is added. The
  // additional data of the AEAD is the zero-length sequence: the tag covers the record alone.
  const header = concatBytes(salt, be32(RECORD_SIZE), new Uint8Array([P256_PUBLIC_KEY_BYTES]), asPublic);
  const plaintext = concatBytes(params.payload, new Uint8Array([0x02]));
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, plaintext));
  return concatBytes(header, sealed);
}
