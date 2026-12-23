// resolveTokenVerifier + the tokenVerifier multiplicity boot-check.
// Mock providers registered via r.applyExtension({ name: EXT_TOKEN_VERIFIER, ... }) in
// throwaway test-features — no real JWT/PAT provider exists yet.

import { describe, expect, test } from "bun:test";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createRegistry, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import type { Redis } from "ioredis";
import { validateTokenVerifierMultiplicity } from "../boot-checks.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../feature.ts";
import {
  type AuthProviderPlugin,
  EXT_SESSION_STORE,
  EXT_TOKEN_VERIFIER,
  type SessionStore,
  type SessionStoreProvider,
} from "../types.ts";

// Mock providers never read `deps.db` — a real provider (personal-access-
// tokens/resolver.ts) does a point-read + live-role-resolution against it.
const fakeRedis = {} as Redis; // @cast-boundary test fixture, unused by mock providers
const fakeDb = {} as DbConnection; // @cast-boundary test fixture, unused by mock providers

function jwtLikeUser(): SessionUser {
  return { id: "u-jwt", tenantId: "t1", roles: ["User"] } as SessionUser; // @cast-boundary test fixture
}

function prefixProvider(entityName: string, prefix: string): ReturnType<typeof defineFeature> {
  const plugin: AuthProviderPlugin = {
    shape: { kind: "prefix", prefix },
    build: () => async (rawToken) => (rawToken === `${prefix}valid` ? jwtLikeUser() : null),
  };
  return defineFeature(`mock-${entityName}`, (r) => {
    r.applyExtension({ name: EXT_TOKEN_VERIFIER, entity: entityName, ...plugin });
  });
}

function jwtProvider(entityName = "jwt-mock"): ReturnType<typeof defineFeature> {
  const plugin: AuthProviderPlugin = {
    shape: { kind: "jwt" },
    build: () => async () => jwtLikeUser(),
  };
  return defineFeature(`mock-${entityName}`, (r) => {
    r.applyExtension({ name: EXT_TOKEN_VERIFIER, entity: entityName, ...plugin });
  });
}

function mockStore(): SessionStore {
  return {
    creator: async () => "sid-1",
    revoker: async () => undefined,
    checker: async () => "live",
  };
}

function storeProvider(entityName = "mock-store"): ReturnType<typeof defineFeature> {
  const plugin: SessionStoreProvider = { build: () => mockStore() };
  return defineFeature(`mock-${entityName}`, (r) => {
    r.applyExtension({ name: EXT_SESSION_STORE, entity: entityName, ...plugin });
  });
}

type Feature = ReturnType<typeof defineFeature>;

const withAuth = (...features: Feature[]) =>
  createRegistry([createAuthFoundationFeature(), ...features]);
const patProvider = () => prefixProvider("pat-mock", "kpat_");

function bootCheck(...features: Feature[]): () => void {
  const registry = withAuth(...features);
  return () => validateTokenVerifierMultiplicity([...registry.features.values()]);
}

describe("resolveTokenVerifier — middleware finds the matching provider", () => {
  test.each([
    [
      "routes a prefixed token to the prefix-shape provider",
      [patProvider()],
      "kpat_valid",
      "u-jwt",
    ],
    [
      "routes a dot-separated token to the jwt-shape provider",
      [jwtProvider()],
      "header.payload.sig",
      "u-jwt",
    ],
    ["no provider's shape matches → null", [patProvider()], "not-a-pat-token", null],
    ["no providers registered at all → null", [], "anything", null],
  ])("%s", async (_, providers, token, userId) => {
    const registry = withAuth(...providers);
    const user = await resolveTokenVerifier(
      { db: fakeDb, redis: fakeRedis, effectiveFeatures: () => new Set<string>(), registry },
      token,
    );
    expect(user === null ? null : user.id).toBe(userId);
  });
});

describe("validateTokenVerifierMultiplicity", () => {
  test.each([
    ["0 tokenVerifier + sessionStore (session-only)", [storeProvider()]],
    ["tokenVerifier alone (PAT-only)", [patProvider()]],
    ["1 provider per shape", [jwtProvider(), patProvider()]],
  ])("%s → no throw", (_, features) => {
    expect(bootCheck(...features)).not.toThrow();
  });

  test("0 tokenVerifier + 0 sessionStore → throws (neither auth path mounted)", () => {
    expect(bootCheck()).toThrow(/no tokenVerifier providers and no sessionStore registered/);
  });

  test("≥2 providers claiming the same shape → throws a conflict error", () => {
    expect(bootCheck(jwtProvider("jwt-mock-a"), jwtProvider("jwt-mock-b"))).toThrow(
      /same shape "jwt"/,
    );
  });

  test("wrong-shape registration → throws a malformed-plugin error", () => {
    const broken = defineFeature("mock-broken", (r) => {
      // @ts-expect-error malformed plugin (no build) — proves the runtime guard rejects it too.
      r.applyExtension({ name: EXT_TOKEN_VERIFIER, entity: "broken", shape: { kind: "prefix" } });
    });
    expect(bootCheck(broken)).toThrow(/without a valid AuthProviderPlugin/);
  });

  test("malformed shape (build present, prefix missing) → throws a malformed-plugin error", () => {
    const broken = defineFeature("mock-broken-shape", (r) => {
      r.applyExtension({
        name: EXT_TOKEN_VERIFIER,
        entity: "broken-shape", // @ts-expect-error malformed shape (prefix missing) — proves the runtime guard rejects it too.
        shape: { kind: "prefix" },
        build: () => async () => null,
      });
    });
    expect(bootCheck(broken)).toThrow(/without a valid AuthProviderPlugin/);
  });
});
