import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  configuredPiiSubjectKms,
  decryptPiiValueForSubject,
  type KmsContext,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { ConfigKeyDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { EnvelopeCipher } from "@cosmicdrift/kumiko-framework/secrets";
import { assertUnreachable, parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";

export function deserializeValue(
  raw: string | null,
  type: ConfigKeyDefinition["type"],
): string | number | boolean | undefined {
  if (raw === null || raw === undefined) return undefined;
  const parsed = parseJsonOrThrow<unknown>(raw, `config value (type=${type})`);
  switch (type) {
    case "number": {
      const n = typeof parsed === "number" ? parsed : Number(parsed);
      if (!Number.isFinite(n)) {
        throw new Error(`config value (type=number): "${raw}" does not deserialize to a number.`);
      }
      return n;
    }
    case "boolean":
      return typeof parsed === "boolean" ? parsed : parsed === "true";
    case "text":
    case "select":
      return String(parsed);
    default:
      assertUnreachable(type, "config key type");
  }
}

// An encrypted row without a cipher MUST throw: handing the ciphertext through as the value
// would feed base64 garbage to whatever consumes the key (e.g. an SMTP password).
async function decryptEncrypted(
  cipher: EnvelopeCipher | undefined,
  raw: string,
  qualifiedKey: string,
): Promise<string> {
  if (!cipher) {
    throw new InternalError({
      message:
        `[config] key "${qualifiedKey}" is encrypted but no cipher is wired — the boot must ` +
        `provide a master key (KUMIKO_SECRETS_MASTER_KEY_V<n>) or pass ConfigResolverOptions.cipher.`,
      i18nKey: "config.errors.cipher_missing",
    });
  }
  return cipher.decrypt(raw);
}

// The subject lives inside the ciphertext (kumiko-pii:v1:<subject>:...), so the same call
// works for a user-row or a tenant-row value without resolving a scope.
async function decryptPiiEncrypted(raw: string, qualifiedKey: string): Promise<string> {
  const kms = configuredPiiSubjectKms();
  if (!kms) {
    throw new InternalError({
      message:
        `[config] key "${qualifiedKey}" is piiEncrypted but no PII subject-KMS is wired — the ` +
        `boot must configure one via runProdApp({ kms }) / configurePiiSubjectKms(adapter).`,
      i18nKey: "config.errors.cipher_missing",
    });
  }
  const kmsCtx: KmsContext = { requestId: requestContext.get()?.requestId ?? "config:resolver" };
  return decryptPiiValueForSubject(kms, raw, kmsCtx, qualifiedKey);
}

// Plaintext form of a stored config_values.value for every read path (resolver,
// bootstrap idempotency check).
export async function decryptStoredValue(
  raw: string,
  keyDef: ConfigKeyDefinition,
  cipher: EnvelopeCipher | undefined,
  qualifiedKey: string,
): Promise<string> {
  if (keyDef.encrypted) return decryptEncrypted(cipher, raw, qualifiedKey);
  if (keyDef.piiEncrypted) return decryptPiiEncrypted(raw, qualifiedKey);
  return raw;
}
