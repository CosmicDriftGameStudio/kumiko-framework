import { expect, test } from "bun:test";
import type { HandlerContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createMfaCodeVerifier } from "../mfa-code-verifier.ts";

test("a context with neither systemDb nor db fails closed instead of widening to all tenants", async () => {
  const ctx = { services: {} } as unknown as HandlerContext;
  const verify = createMfaCodeVerifier();

  await expect(verify(ctx, "user-1", "tenant-1" as TenantId, "123456")).rejects.toThrow(
    "neither systemDb nor db",
  );
});
