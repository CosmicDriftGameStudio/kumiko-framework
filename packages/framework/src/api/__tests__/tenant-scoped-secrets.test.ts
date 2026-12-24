import { expect, test } from "bun:test";
import {
  activeRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "../../db/row-level-security-scope.ts";
import type { TenantId } from "../../engine/types/index.ts";
import type { SecretsContext } from "../../secrets/index.ts";
import { tenantScopedSecrets } from "../tenant-scoped-secrets.ts";

const TENANT_A = "00000000-0000-4000-8000-00000000000a" as TenantId;
const TENANT_B = "00000000-0000-4000-8000-00000000000b" as TenantId;

/** Secrets that hold nothing and note the scope each call ran in. */
function observedSecrets() {
  const scopes: unknown[] = [];
  const observe = async <T>(value: T): Promise<T> => {
    scopes.push(activeRowLevelSecurityScope());
    return value;
  };
  const inner: SecretsContext = {
    withRunner: () => inner,
    get: () => observe(undefined),
    has: () => observe(true),
    set: () => observe(undefined),
    delete: () => observe(true),
  };
  return { scopes, secrets: tenantScopedSecrets(inner) };
}

test("each call runs in the scope of the tenant it names, and none leaks outside", async () => {
  const { scopes, secrets } = observedSecrets();

  await secrets.get(TENANT_A, "k");
  await secrets.has(TENANT_B, "k");
  await secrets.set(TENANT_A, "k", "v");
  await secrets.delete(TENANT_B, "k");

  const [scopeA, scopeB] = [TENANT_A, TENANT_B].map(tenantRowLevelSecurityScope);
  expect(scopes).toEqual([scopeA, scopeB, scopeA, scopeB]);
  expect(activeRowLevelSecurityScope()).toBeUndefined();
});

test("withRunner keeps the per-call scope", async () => {
  const { scopes, secrets } = observedSecrets();

  await secrets.withRunner({} as never).has(TENANT_A, "k");

  expect(scopes).toEqual([tenantRowLevelSecurityScope(TENANT_A)]);
});
