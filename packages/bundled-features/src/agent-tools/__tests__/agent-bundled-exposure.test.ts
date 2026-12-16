import { describe, expect, test } from "bun:test";
import {
  type AgentRisk,
  type FeatureDefinition,
  resolveAgentExposure,
} from "@cosmicdrift/kumiko-framework/engine";
import { createAuthMfaFeature, mfaVerifierFromFeature } from "../../auth-mfa/index.ts";
import { createAuthPasskeyFeature } from "../../auth-passkey/feature.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createCryptoShreddingFeature } from "../../crypto-shredding/index.ts";
import { createHelpdeskFeature } from "../../helpdesk/index.ts";
import { createInboundMailFoundationFeature } from "../../inbound-mail-foundation/index.ts";
import { createLedgerFeature } from "../../ledger/index.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/index.ts";
import { createSecretsFeature } from "../../secrets/index.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createTierEngineFeature } from "../../tier-engine/index.ts";
import { createUserFeature } from "../../user/index.ts";
import { createUserDataRightsFeature } from "../../user-data-rights/index.ts";

// Pins the agent-exposure decision of security-relevant bundled handlers: dropping
// `agent: { expose: false }` from a token/secret flow or `risk: "high"` from a
// PII-reading or irreversible handler must turn a test red, not silently widen what
// an agent may run without approval.

type ExposureCase = {
  readonly feature: FeatureDefinition;
  readonly kind: "write" | "query";
  readonly handlerName: string;
  readonly expose: boolean;
  readonly risk?: AgentRisk;
};

const mfa = createAuthMfaFeature({
  setupTokenSecret: "test-mfa-setup-secret-at-least-32-bytes!!",
  issuer: "Kumiko Test",
  challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
  factors: ["totp", "email"],
});
const passkey = createAuthPasskeyFeature({
  rpId: "example.test",
  rpName: "Kumiko Test",
  origins: ["https://login.example.test"],
});
const tenant = createTenantFeature();
const sessions = createSessionsFeature();
const userDataRights = createUserDataRightsFeature();
const pat = createPersonalAccessTokensFeature({
  scopes: {},
  mfaVerifier: mfaVerifierFromFeature(mfa),
});
const secrets = createSecretsFeature();
const cryptoShredding = createCryptoShreddingFeature();
const inboundMail = createInboundMailFoundationFeature();
const helpdesk = createHelpdeskFeature({ appName: "Acme", telegram: true });

const CASES: readonly ExposureCase[] = [
  { feature: tenant, kind: "query", handlerName: "members", expose: true, risk: "high" },
  { feature: tenant, kind: "query", handlerName: "invitations", expose: true, risk: "high" },
  {
    feature: sessions,
    kind: "query",
    handlerName: "user-session:detail",
    expose: true,
    risk: "high",
  },
  {
    feature: userDataRights,
    kind: "query",
    handlerName: "list-download-attempts",
    expose: true,
    risk: "high",
  },
  {
    feature: userDataRights,
    kind: "write",
    handlerName: "request-deletion-by-email",
    expose: false,
    risk: "high",
  },
  { feature: mfa, kind: "write", handlerName: "enable-confirm", expose: false, risk: "high" },
  { feature: mfa, kind: "write", handlerName: "enable-email-confirm", expose: false, risk: "high" },
  { feature: mfa, kind: "write", handlerName: "disable", expose: false, risk: "high" },
  {
    feature: mfa,
    kind: "write",
    handlerName: "disable-email-confirm",
    expose: false,
    risk: "high",
  },
  { feature: passkey, kind: "write", handlerName: "delete", expose: false, risk: "high" },
  { feature: tenant, kind: "write", handlerName: "disable", expose: true, risk: "high" },
  { feature: tenant, kind: "write", handlerName: "enable", expose: true, risk: "mid" },
  { feature: tenant, kind: "write", handlerName: "updateMemberRoles", expose: true, risk: "high" },
  {
    feature: createUserFeature(),
    kind: "write",
    handlerName: "user:update",
    expose: true,
    risk: "high",
  },
  {
    feature: createTierEngineFeature(),
    kind: "write",
    handlerName: "set-tenant-tier",
    expose: true,
    risk: "high",
  },
  {
    feature: createLedgerFeature(),
    kind: "write",
    handlerName: "create-transaction",
    expose: true,
    risk: "high",
  },
  {
    feature: createLedgerFeature(),
    kind: "write",
    handlerName: "reverse-transaction",
    expose: true,
    risk: "high",
  },
  { feature: createConfigFeature(), kind: "write", handlerName: "set", expose: true, risk: "high" },
  {
    feature: createConfigFeature(),
    kind: "write",
    handlerName: "reset",
    expose: true,
    risk: "high",
  },
  { feature: userDataRights, kind: "write", handlerName: "run-forget-cleanup", expose: false },
  { feature: cryptoShredding, kind: "write", handlerName: "forget-subject", expose: false },
  { feature: mfa, kind: "write", handlerName: "enable-start", expose: false },
  { feature: mfa, kind: "write", handlerName: "enable-confirm-preauth", expose: false },
  { feature: mfa, kind: "write", handlerName: "regenerate-recovery", expose: false },
  { feature: pat, kind: "write", handlerName: "create", expose: false },
  { feature: secrets, kind: "write", handlerName: "set", expose: false },
  { feature: inboundMail, kind: "write", handlerName: "connect-account", expose: false },
  { feature: inboundMail, kind: "write", handlerName: "reactivate-account", expose: false },
  { feature: inboundMail, kind: "write", handlerName: "set-trusted-authserv-id", expose: false },
  {
    feature: inboundMail,
    kind: "write",
    handlerName: "disconnect-account",
    expose: true,
    risk: "high",
  },
  // Reads stay open to the agent; anything that sends or changes state is a human action, since request text is anonymous input.
  { feature: helpdesk, kind: "query", handlerName: "helpdesk-request:list", expose: true },
  { feature: helpdesk, kind: "query", handlerName: "request-detail", expose: true },
  { feature: helpdesk, kind: "query", handlerName: "replies", expose: true },
  { feature: helpdesk, kind: "query", handlerName: "request-delivery", expose: true },
  { feature: helpdesk, kind: "write", handlerName: "reply", expose: false },
  { feature: helpdesk, kind: "write", handlerName: "mark-done", expose: false },
  { feature: helpdesk, kind: "write", handlerName: "send-test", expose: false },
  { feature: helpdesk, kind: "write", handlerName: "forward-request", expose: false },
  { feature: helpdesk, kind: "write", handlerName: "submit", expose: false },
  { feature: helpdesk, kind: "write", handlerName: "report", expose: false },
];

describe("bundled handlers keep their agent exposure and risk", () => {
  for (const { feature, kind, handlerName, expose, risk } of CASES) {
    test(`${feature.name}:${kind}:${handlerName} -> expose ${expose}${risk ? `, risk ${risk}` : ""}`, () => {
      const handlers = kind === "write" ? feature.writeHandlers : feature.queryHandlers;
      const def = handlers[handlerName];
      if (def === undefined) {
        throw new Error(`${feature.name} has no ${kind} handler "${handlerName}"`);
      }
      const resolved = resolveAgentExposure(def, kind);
      expect(resolved.expose).toBe(expose);
      if (risk !== undefined) expect(resolved.risk).toBe(risk);
    });
  }
});
