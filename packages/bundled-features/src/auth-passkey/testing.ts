// Software WebAuthn authenticator for tests: an ES256 (P-256) key pair that produces
// "none"-attestation registrations and signed assertions with user verification set.

import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_CREDENTIAL_DATA = 0x40;

type CborValue = number | string | Uint8Array | Map<CborValue, CborValue>;

function cborHead(majorType: number, length: number): Buffer {
  const major = majorType << 5;
  if (length < 24) return Buffer.from([major | length]);
  if (length < 256) return Buffer.from([major | 24, length]);
  return Buffer.from([major | 25, length >> 8, length & 0xff]);
}

function cborEncode(value: CborValue): Buffer {
  if (typeof value === "number") {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "utf8");
    return Buffer.concat([cborHead(3, bytes.length), bytes]);
  }
  if (value instanceof Uint8Array) {
    return Buffer.concat([cborHead(2, value.length), value]);
  }
  const parts: Buffer[] = [cborHead(5, value.size)];
  for (const [key, entry] of value) parts.push(cborEncode(key), cborEncode(entry));
  return Buffer.concat(parts);
}

function sha256(data: Uint8Array | string): Buffer {
  return createHash("sha256").update(data).digest();
}

function counterBytes(counter: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(counter);
  return bytes;
}

type CreationOptions = { readonly challenge: string };
type RequestOptions = { readonly challenge: string };

export type SoftAssertOptions = {
  readonly origin: string;
  // Defaults to the previous counter plus one; pass an explicit value to simulate a clone.
  readonly counter?: number;
};

export type SoftAuthenticator = {
  readonly credentialId: string;
  register(options: CreationOptions, origin: string): Record<string, unknown>;
  assert(options: RequestOptions, opts: SoftAssertOptions): Record<string, unknown>;
};

export function createSoftAuthenticator(rpId: string, startCounter = 0): SoftAuthenticator {
  const { publicKey, privateKey }: { publicKey: KeyObject; privateKey: KeyObject } =
    generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x ?? "", "base64url");
  const y = Buffer.from(jwk.y ?? "", "base64url");
  const credentialIdBytes = randomBytes(32);
  const credentialId = credentialIdBytes.toString("base64url");
  const rpIdHash = sha256(rpId);
  let counter = startCounter;

  const coseKey = cborEncode(
    new Map<CborValue, CborValue>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, x],
      [-3, y],
    ]),
  );

  function clientData(type: string, challenge: string, origin: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  return {
    credentialId,
    register(options, origin) {
      const flags = FLAG_USER_PRESENT | FLAG_USER_VERIFIED | FLAG_ATTESTED_CREDENTIAL_DATA;
      const idLength = Buffer.alloc(2);
      idLength.writeUInt16BE(credentialIdBytes.length);
      const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([flags]),
        counterBytes(counter),
        Buffer.alloc(16),
        idLength,
        credentialIdBytes,
        coseKey,
      ]);
      const attestationObject = cborEncode(
        new Map<CborValue, CborValue>([
          ["fmt", "none"],
          ["attStmt", new Map<CborValue, CborValue>()],
          ["authData", authData],
        ]),
      );
      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientData("webauthn.create", options.challenge, origin).toString(
            "base64url",
          ),
          attestationObject: attestationObject.toString("base64url"),
          transports: ["internal"],
        },
      };
    },
    assert(options, opts) {
      counter = opts.counter ?? counter + 1;
      const authData = Buffer.concat([
        rpIdHash,
        Buffer.from([FLAG_USER_PRESENT | FLAG_USER_VERIFIED]),
        counterBytes(counter),
      ]);
      const clientDataJson = clientData("webauthn.get", options.challenge, opts.origin);
      const signature = sign(
        "sha256",
        Buffer.concat([authData, sha256(clientDataJson)]),
        privateKey,
      );
      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientDataJson.toString("base64url"),
          authenticatorData: authData.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      };
    },
  };
}
