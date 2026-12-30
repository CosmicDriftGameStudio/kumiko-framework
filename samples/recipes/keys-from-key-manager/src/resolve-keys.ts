import { resolvePlatformKeks } from "@cosmicdrift/kumiko-framework/crypto";
import { kmsSlotsOf } from "@cosmicdrift/kumiko-framework/env";
import { z } from "zod";

const key = z.string().meta({ kumiko: { kms: true } });

export const appEnvSchema = z.object({
  PLATFORM_KEK: key,
  KUMIKO_BLIND_INDEX_KEY: key,
  KUMIKO_SECRETS_MASTER_KEY_V1: key,
});

// A slot with only NAME_CIPHERTEXT is decrypted; a plaintext NAME wins without a request.
export const resolveAppKeys = (
  env: Record<string, string | undefined>,
  options?: Pick<Parameters<typeof resolvePlatformKeks>[1], "fetch" | "log">,
): ReturnType<typeof resolvePlatformKeks> =>
  resolvePlatformKeks(env, {
    ...options,
    logPrefix: "[my-app]",
    slots: kmsSlotsOf(appEnvSchema),
  });
