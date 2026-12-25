// Test-only: a throwaway self-signed certificate for one DNS name, built in memory so no
// private key is checked in and no openssl binary is needed.

import { createSign, generateKeyPairSync } from "node:crypto";

const OID_COMMON_NAME = "2.5.4.3";
const OID_SUBJECT_ALT_NAME = "2.5.29.17";
const OID_SHA256_WITH_RSA = "1.2.840.113549.1.1.11";
const TAG_INTEGER = 0x02;
const TAG_BIT_STRING = 0x03;
const TAG_OCTET_STRING = 0x04;
const TAG_NULL = 0x05;
const TAG_OID = 0x06;
const TAG_UTF8_STRING = 0x0c;
const TAG_GENERALIZED_TIME = 0x18;
const TAG_SEQUENCE = 0x30;
const TAG_SET = 0x31;
const TAG_DNS_NAME = 0x82;
const TAG_CONTEXT_0 = 0xa0;
const TAG_CONTEXT_3 = 0xa3;
const X509_VERSION_3 = 2;

function derLength(length: number): Buffer {
  if (length < 128) return Buffer.from([length]);
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 255);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
}

function derOid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const bytes = [first * 40 + second];
  for (const arc of rest) {
    const groups = [arc & 127];
    for (let remaining = arc >> 7; remaining > 0; remaining >>= 7) {
      groups.unshift((remaining & 127) | 128);
    }
    bytes.push(...groups);
  }
  return der(TAG_OID, Buffer.from(bytes));
}

function derName(commonName: string): Buffer {
  return der(
    TAG_SEQUENCE,
    der(
      TAG_SET,
      der(TAG_SEQUENCE, derOid(OID_COMMON_NAME), der(TAG_UTF8_STRING, Buffer.from(commonName))),
    ),
  );
}

function pem(label: string, body: Buffer): string {
  const lines = body.toString("base64").match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export type SelfSignedCert = { readonly cert: string; readonly key: string };

export function createSelfSignedCert(hostname: string): SelfSignedCert {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const signatureAlgorithm = der(
    TAG_SEQUENCE,
    derOid(OID_SHA256_WITH_RSA),
    Buffer.from([TAG_NULL, 0]),
  );
  const subjectAltName = der(
    TAG_SEQUENCE,
    derOid(OID_SUBJECT_ALT_NAME),
    der(TAG_OCTET_STRING, der(TAG_SEQUENCE, der(TAG_DNS_NAME, Buffer.from(hostname)))),
  );
  const toBeSigned = der(
    TAG_SEQUENCE,
    der(TAG_CONTEXT_0, der(TAG_INTEGER, Buffer.from([X509_VERSION_3]))),
    der(TAG_INTEGER, Buffer.from([1])),
    signatureAlgorithm,
    derName(hostname),
    der(
      TAG_SEQUENCE,
      der(TAG_GENERALIZED_TIME, Buffer.from("20250101000000Z")),
      der(TAG_GENERALIZED_TIME, Buffer.from("21250101000000Z")),
    ),
    derName(hostname),
    publicKey.export({ type: "spki", format: "der" }),
    der(TAG_CONTEXT_3, der(TAG_SEQUENCE, subjectAltName)),
  );
  const signature = createSign("sha256").update(toBeSigned).sign(privateKey);
  const certificate = der(
    TAG_SEQUENCE,
    toBeSigned,
    signatureAlgorithm,
    der(TAG_BIT_STRING, Buffer.from([0]), signature),
  );
  return {
    cert: pem("CERTIFICATE", certificate),
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}
