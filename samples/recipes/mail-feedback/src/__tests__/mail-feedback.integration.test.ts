// A signed "mailbox not found" report arrives, and the next mail to that address is not sent.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { MAIL_TOPIC_ARN, mailFeedbackRoutes, shopFeature } from "../feature";

const TENANT = testTenantId(1);
const admin = createTestUser({ id: 1, roles: ["Admin"], tenantId: TENANT });
const transport = createInMemoryTransport();

// Stands in for Scaleway: an own root certificate and a signing certificate issued by it.
const pkiDir = mkdtempSync(join(tmpdir(), "mail-feedback-sample-"));
const openssl = (...args: string[]) =>
  execFileSync("openssl", args, { cwd: pkiDir, stdio: "pipe" });
const pem = (file: string) => readFileSync(join(pkiDir, file), "utf8");
writeFileSync(
  join(pkiDir, "ca.cnf"),
  "[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=root\n[ca]\nbasicConstraints=critical,CA:TRUE\n",
);
const newKey = ["-newkey", "rsa:2048", "-nodes"];
openssl("req", "-x509", ...newKey, "-keyout", "root.key", "-out", "root.pem", "-config", "ca.cnf");
openssl("req", ...newKey, "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", "/CN=leaf");
openssl(
  ...["x509", "-req", "-in", "leaf.csr", "-CA", "root.pem", "-CAkey", "root.key"],
  ...["-CAcreateserial", "-days", "1", "-out", "leaf.pem"],
);

configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelEmailFeature({
      transport,
      resolveEmail: async () => "gone@example.com",
    }),
    shopFeature,
  ],
  extraRoutes: mailFeedbackRoutes({
    trustedCaPems: pem("root.pem"),
    fetchCertificate: async () => pem("leaf.pem"),
  }),
  extraContext: (deps) =>
    createDeliveryTestContext(deps, {
      idempotencyRedis: deps.redis,
      addressCipher: createTestEnvelopeCipher(),
    }),
}));

let customerId: string;

beforeAll(async () => {
  await seedNotificationTemplates(stack.db, stack.registry);
  await seedTenant(stack.db, { id: TENANT, key: "acme", name: "Acme" });
  ({ id: customerId } = await seedUser(stack.db, {
    email: "gone@example.com",
    displayName: "Customer",
    passwordHash: "x",
    emailVerified: true,
  }));
  await seedTenantMembership(stack.db, { userId: customerId, tenantId: TENANT, roles: ["User"] });
});

afterAll(() => {
  configureBlindIndexKey(undefined);
  rmSync(pkiDir, { recursive: true, force: true });
});

function signedReport(attemptId: string): string {
  const fields = {
    Message: JSON.stringify({
      id: "evt-1",
      type: "email_mailbox_not_found",
      email_to: "gone@example.com",
      email_headers: [{ key: "X-Kumiko-Attempt", value: attemptId }],
    }),
    MessageId: "msg-1",
    Timestamp: new Date().toISOString(),
    TopicArn: MAIL_TOPIC_ARN,
    Type: "Notification",
  };
  const signed = Object.entries(fields)
    .map(([name, value]) => `${name}\n${value}\n`)
    .join("");
  return JSON.stringify({
    ...fields,
    SignatureVersion: "1",
    SigningCertURL: "https://messaging.s3.fr-par.scw.cloud/fr-par/sns/cert-1.pem",
    Signature: createSign("RSA-SHA1").update(signed).sign(pem("leaf.key"), "base64"),
  });
}

const ship = (orderId: string) =>
  stack.http.writeOk("shop:write:order:ship", { orderId, customerId }, admin);

test("a missing mailbox is recorded and gets no more mail", async () => {
  await ship("A-1");
  const attemptId = transport.sent[0]?.headers?.["X-Kumiko-Attempt"] ?? "";

  const response = await stack.app.request("/api/mail-feedback/scaleway", {
    method: "POST",
    body: signedReport(attemptId),
  });
  expect(await response.json()).toEqual({ status: "recorded" });

  await ship("A-2");
  expect(transport.sent).toHaveLength(1);
});
