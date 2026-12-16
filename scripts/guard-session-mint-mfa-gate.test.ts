import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";

// A route that mints a session without passing the MFA gate silently bypasses
// the requiredPolicy. Every session-issuing path must be listed here with the
// way it is gated, so adding a new one forces a conscious decision.

const PACKAGES_DIR = join(import.meta.dir, "..", "packages");
// mintSessionAndRespond lives in the route context; the route groups are split
// across api/auth-routes-*.ts and are scanned as one source, context first.
const AUTH_MINT_FILE = "framework/src/api/auth-routes-context.ts";

// evidence: the token the route block must contain to show where its gate runs.
type MintGate =
  | {
      readonly kind: "handler-gate" | "route-gate" | "signed-link";
      readonly evidence: string;
    }
  | { readonly kind: "second-factor" }
  // Mints through loginOutcomeResponse, whose MFA branches are asserted separately below.
  | { readonly kind: "outcome-gate" }
  // Deliberately mints without a separate MFA step; the reason must say why that is safe.
  | { readonly kind: "no-mfa-step"; readonly reason: string }
  // The route cannot run a second factor at all, so boot refuses it next to auth-mfa; evidence lives in that boot file.
  | { readonly kind: "boot-refused"; readonly file: string; readonly evidence: string };

const JWT_SIGN_FILES: Record<string, string> = {
  [AUTH_MINT_FILE]: "mintSessionAndRespond is the single production mint point",
  "framework/src/api/auth-routes-device-session.ts":
    "a renewal keeps its session, so it signs without mintSessionAndRespond, behind passRenewalMfaGate",
  "testing/src/stack/request-helper.ts": "test helper signs fixture sessions",
  "dev-server/src/create-kumiko-server-html.ts":
    "dev server without auth config auto-signs the dev user",
};

const MINTING_ROUTES: Record<string, MintGate> = {
  authLogin: { kind: "outcome-gate" },
  authLoginWithCode: { kind: "outcome-gate" },
  // User verification on the authenticator (PIN/biometric) plus possession of the device is two factors, so a passkey sign-in skips the MFA step on purpose.
  authPasskeyLoginVerify: {
    kind: "no-mfa-step",
    reason: "passkey with user verification is possession plus PIN/biometric",
  },
  authInviteAcceptWithLogin: { kind: "handler-gate", evidence: "mfaSetupRequired" },
  authSignupConfirm: { kind: "handler-gate", evidence: "pendingMfaStepResponse(" },
  authInviteSignupComplete: { kind: "handler-gate", evidence: "pendingMfaStepResponse(" },
  authSwitchTenant: { kind: "route-gate", evidence: "switchTenantMfaGate(" },
  authMfaVerify: { kind: "second-factor" },
  authMfaPreauthConfirm: { kind: "second-factor" },
  // Only mounted when previewLogin is configured (preview deployments); Studio signs the link after its own login, so the preview app's MFA policy is deliberately not applied.
  PREVIEW_LOGIN_PATH: { kind: "signed-link", evidence: "isValidPreviewLoginLink(" },
  authSessionExchange: {
    kind: "boot-refused",
    file: "server-runtime/src/boot/shared-boot-steps.ts",
    evidence: "session-exchange handlers cannot enforce MFA yet",
  },
};

function stripComments(source: string): string {
  return source.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function readCode(relativePath: string): string {
  return stripComments(readFileSync(join(PACKAGES_DIR, relativePath), "utf8"));
}

const OUTCOME_FN = /export async function loginOutcomeResponse\([\s\S]*?\n}\n/;

function authRouteSource(): string {
  const routeFiles = [...new Glob("framework/src/api/auth-routes*.ts").scanSync({ cwd: PACKAGES_DIR })]
    .filter((f) => f !== AUTH_MINT_FILE)
    .sort();
  return [AUTH_MINT_FILE, ...routeFiles].map(readCode).join("\n");
}

// loginOutcomeResponse is the shared mint point of the sign-in routes, not a route; it is
// analysed on its own so its mint call is not attributed to whichever route precedes it.
function loginOutcomeFunction(): string {
  return OUTCOME_FN.exec(authRouteSource())?.[0] ?? "";
}

function authRouteCode(): string {
  return authRouteSource().replace(OUTCOME_FN, "");
}

function productionSourceFiles(): string[] {
  return [...new Glob("*/src/**/*.ts").scanSync({ cwd: PACKAGES_DIR })]
    .filter(
      (f) =>
        !f.includes("__tests__/") &&
        !f.includes("/dist/") &&
        !f.endsWith(".test.ts") &&
        !f.endsWith(".d.ts"),
    )
    .sort();
}

const ROUTE_START = /(?:api|app)\.(?:post|get)\((?:Routes\.)?(\w+)/g;

function routeStarts(code: string): { name: string; index: number }[] {
  return [...code.matchAll(ROUTE_START)].map((m) => ({
    name: m[1] as string,
    index: m.index,
  }));
}

function mintingRouteNames(code: string): string[] {
  const starts = routeStarts(code);
  const names = new Set<string>();
  for (const call of code.matchAll(/\b(?:mintSessionAndRespond|loginOutcomeResponse)\(/g)) {
    const owner = starts.filter((s) => s.index < call.index).at(-1);
    // The definition is `function mintSessionAndRespond(` before any route.
    if (owner === undefined) continue;
    names.add(owner.name);
  }
  return [...names].sort();
}

function routeBlock(code: string, routeName: string): string {
  const start = routeStarts(code).find((s) => s.name === routeName)?.index ?? -1;
  const rest = code.slice(start + 1);
  const next = rest.search(/(?:api|app)\.(?:post|get)\(|registerToken\w*Route\(/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("session minting stays behind the MFA gate", () => {
  it("jwt.sign( appears only in the known files", () => {
    const found = productionSourceFiles().filter((f) =>
      /\bjwt\.sign\(/.test(readCode(f)),
    );
    expect(found).toEqual(Object.keys(JWT_SIGN_FILES).sort());
  });

  it("the auth route context signs exactly once", () => {
    const hits = readCode(AUTH_MINT_FILE).match(/\bjwt\.sign\(/g) ?? [];
    expect(hits).toHaveLength(1);
  });

  it("the session renewal runs its MFA gate before it signs", () => {
    const code = readCode("framework/src/api/auth-routes-device-session.ts");
    const gate = code.indexOf("await passRenewalMfaGate(");
    expect(gate).toBeGreaterThan(-1);
    expect(code.match(/\bjwt\.sign\(/g) ?? []).toHaveLength(1);
    expect(gate).toBeLessThan(code.indexOf("jwt.sign("));
  });

  it("every route calling mintSessionAndRespond is registered with its MFA gate in MINTING_ROUTES", () => {
    expect(mintingRouteNames(authRouteCode())).toEqual(
      Object.keys(MINTING_ROUTES).sort(),
    );
  });

  it("every mintSessionAndRespond call sits in exactly one listed route", () => {
    const code = authRouteCode();
    const callsIncludingDefinition = code.match(/\bmintSessionAndRespond\(/g) ?? [];
    const directMinters = Object.values(MINTING_ROUTES).filter(
      (g) => g.kind !== "outcome-gate" && g.kind !== "no-mfa-step",
    );
    expect(callsIncludingDefinition).toHaveLength(directMinters.length + 1);
    const firstRoute = routeStarts(code)[0]?.index ?? -1;
    expect(code.indexOf("function mintSessionAndRespond(")).toBeLessThan(firstRoute);
  });

  it("loginOutcomeResponse answers both MFA steps before it mints", () => {
    const fn = loginOutcomeFunction();
    const mint = fn.indexOf("mintSessionAndRespond(");
    expect(mint).toBeGreaterThan(-1);
    for (const step of ['"mfa-setup-required"', '"mfa-challenge"']) {
      const at = fn.indexOf(step);
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(mint);
    }
  });

  for (const [routeName, gate] of Object.entries(MINTING_ROUTES)) {
    if (gate.kind === "outcome-gate") {
      it(`${routeName} (outcome-gate) leaves through loginOutcomeResponse`, () => {
        expect(routeBlock(authRouteCode(), routeName)).toContain("loginOutcomeResponse(");
      });
      continue;
    }
    if (gate.kind === "no-mfa-step") {
      it(`${routeName} (no-mfa-step) states why and leaves through loginOutcomeResponse`, () => {
        expect(gate.reason.length).toBeGreaterThan(20);
        expect(routeBlock(authRouteCode(), routeName)).toContain("loginOutcomeResponse(");
      });
      continue;
    }
    if (gate.kind === "second-factor") continue;
    it(`${routeName} (${gate.kind}) shows its MFA gate`, () => {
      const source =
        gate.kind === "boot-refused" ? readCode(gate.file) : routeBlock(authRouteCode(), routeName);
      expect(source).toContain(gate.evidence);
    });
  }
});
