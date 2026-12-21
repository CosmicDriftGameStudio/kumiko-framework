import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createSign, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ExtraRouteRejection,
  type SignatureExtraRouteDeps,
} from "@cosmicdrift/kumiko-framework/api";
import { type Logger, setProcessLogger } from "@cosmicdrift/kumiko-framework/logging";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Hono } from "hono";
import { DeliveryHandlers } from "../../delivery/constants.ts";
import { SCALEWAY_SNS_TRUST_CHAIN_PEM } from "../scaleway-trust-chain.ts";
import { createScalewayMailFeedbackRoutes } from "../webhook-routes.ts";

const TOPIC = "arn:scw:sns:fr-par:project-aaaa:own-topic";
const CERT_URL = "https://messaging.s3.fr-par.scw.cloud/fr-par/sns/cert-1.pem";
const ATTEMPT_ID = "6f1c1f0e-8f0e-4f6e-9a55-0b8f6d2f7a11";

type Pki = {
  readonly dir: string;
  readonly trustedChainPem: string;
  readonly leafPem: string;
  readonly leafKeyPem: string;
  readonly foreignLeafPem: string;
  readonly foreignLeafKeyPem: string;
};

function openssl(dir: string, ...args: string[]): void {
  execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
}

function issue(dir: string, name: string, subject: string, issuer: string, ext: string): void {
  writeFileSync(join(dir, `${name}.ext`), ext);
  openssl(
    dir,
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    `${name}.key`,
    "-out",
    `${name}.csr`,
    "-subj",
    `/CN=${subject}`,
  );
  openssl(
    dir,
    "x509",
    "-req",
    "-in",
    `${name}.csr`,
    "-CA",
    `${issuer}.pem`,
    "-CAkey",
    `${issuer}.key`,
    "-CAcreateserial",
    "-out",
    `${name}.pem`,
    "-days",
    "30",
    "-extfile",
    `${name}.ext`,
  );
}

function selfSigned(dir: string, name: string): void {
  writeFileSync(join(dir, `${name}.ext`), "basicConstraints=critical,CA:TRUE\n");
  openssl(
    dir,
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    `${name}.key`,
    "-out",
    `${name}.pem`,
    "-subj",
    `/CN=${name}`,
    "-days",
    "30",
    "-extensions",
    "v3_ca",
    "-config",
    configWithCa(dir),
  );
}

function configWithCa(dir: string): string {
  const path = join(dir, "ca.cnf");
  writeFileSync(
    path,
    "[req]\ndistinguished_name=dn\nx509_extensions=v3_ca\nprompt=no\n[dn]\nCN=x\n[v3_ca]\nbasicConstraints=critical,CA:TRUE\n",
  );
  return path;
}

function buildPki(): Pki {
  const dir = mkdtempSync(join(tmpdir(), "mail-feedback-pki-"));
  selfSigned(dir, "root");
  issue(dir, "mid", "mid", "root", "basicConstraints=critical,CA:TRUE\n");
  issue(dir, "leaf", "leaf", "mid", "basicConstraints=CA:FALSE\n");
  selfSigned(dir, "other-root");
  issue(dir, "other-leaf", "other-leaf", "other-root", "basicConstraints=CA:FALSE\n");
  const read = (file: string) => readFileSync(join(dir, file), "utf8");
  return {
    dir,
    trustedChainPem: `${read("mid.pem")}\n${read("root.pem")}`,
    leafPem: read("leaf.pem"),
    leafKeyPem: read("leaf.key"),
    foreignLeafPem: read("other-leaf.pem"),
    foreignLeafKeyPem: read("other-leaf.key"),
  };
}

type Fields = Record<string, string | undefined>;

function canonical(fields: Fields, names: readonly string[]): string {
  return names
    .filter((name) => fields[name] !== undefined)
    .map((name) => `${name}\n${fields[name]}\n`)
    .join("");
}

const NOTIFICATION_NAMES = ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"];
const CONFIRMATION_NAMES = [
  "Message",
  "MessageId",
  "SubscribeURL",
  "Timestamp",
  "Token",
  "TopicArn",
  "Type",
];

function signEnvelope(
  fields: Fields,
  keyPem: string,
  options: { version?: "1" | "2"; certUrl?: string } = {},
): string {
  const version = options.version ?? "1";
  const names = fields["Type"] === "Notification" ? NOTIFICATION_NAMES : CONFIRMATION_NAMES;
  const signer = createSign(version === "1" ? "RSA-SHA1" : "RSA-SHA256");
  signer.update(canonical(fields, names), "utf8");
  return JSON.stringify({
    ...fields,
    SignatureVersion: version,
    SigningCertURL: options.certUrl ?? CERT_URL,
    Signature: signer.sign(keyPem, "base64"),
  });
}

function scalewayEvent(
  type: string,
  extra: Record<string, unknown> = {},
  withAttempt = true,
): string {
  return JSON.stringify({
    id: "evt-1",
    type,
    email_to: "someone@example.test",
    email_headers: withAttempt ? [{ key: "X-Kumiko-Attempt", value: ATTEMPT_ID }] : [],
    ...extra,
  });
}

let pki: Pki;
let nowInstant = Temporal.Now.instant();

beforeAll(() => {
  pki = buildPki();
});
afterAll(() => rmSync(pki.dir, { recursive: true, force: true }));

type Harness = {
  readonly post: (body: string) => Promise<Response>;
  readonly dispatched: { handlerQn: string; payload: unknown; tenantId: string }[];
  readonly certFetches: string[];
  readonly confirmed: string[];
};

function harness(
  options: {
    topicArns?: readonly string[];
    handlerFails?: boolean;
    confirmResult?: boolean;
    certPem?: string;
    certFetchFails?: boolean;
    trustedCaPems?: string;
  } = {},
): Harness {
  const dispatched: Harness["dispatched"] = [];
  const certFetches: string[] = [];
  const confirmed: string[] = [];
  const [route] = createScalewayMailFeedbackRoutes({
    topicArns: options.topicArns ?? [TOPIC],
    trustedCaPems: options.trustedCaPems ?? pki.trustedChainPem,
    now: () => nowInstant,
    fetchCertificate: async (url) => {
      certFetches.push(url);
      if (options.certFetchFails === true) throw new Error("unreachable");
      return options.certPem ?? pki.leafPem;
    },
    confirmSubscription: async (url) => {
      confirmed.push(url);
      return options.confirmResult ?? true;
    },
  });
  if (route === undefined || route.entry !== "signature" || route.binaryBody !== undefined) {
    throw new Error("route missing");
  }
  const signatureRoute = route;
  const deps = {
    dispatchSystemWrite: async (args: {
      handlerQn: string;
      payload: unknown;
      tenantId: string;
    }) => {
      dispatched.push(args);
      return options.handlerFails === true
        ? { isSuccess: false as const, error: { code: "boom" } }
        : { isSuccess: true as const, data: {} };
    },
  } as unknown as SignatureExtraRouteDeps;
  const app = new Hono();
  app.post(signatureRoute.path, async (c) => {
    let verified: unknown;
    try {
      verified = await signatureRoute.verify(
        { rawBody: await c.req.text(), headers: {}, params: {}, query: {}, rawUrl: c.req.url },
        { registry: undefined as never },
      );
    } catch (err) {
      if (err instanceof ExtraRouteRejection) return c.json(err.body, err.status);
      return c.json({ error: "invalid" }, 401);
    }
    return signatureRoute.handler(c, verified, deps);
  });
  return {
    post: (body) => Promise.resolve(app.request(signatureRoute.path, { method: "POST", body })),
    dispatched,
    certFetches,
    confirmed,
  };
}

function notification(message: string, overrides: Fields = {}, signOptions = {}): string {
  return signEnvelope(
    {
      Type: "Notification",
      MessageId: "m-1",
      TopicArn: TOPIC,
      Message: message,
      Timestamp: nowInstant.toString(),
      ...overrides,
    },
    pki.leafKeyPem,
    signOptions,
  );
}

beforeEach(() => {
  nowInstant = Temporal.Now.instant();
});

describe("scaleway mail feedback route", () => {
  test("the embedded trust chain holds a root and an intermediate from the provider", () => {
    const certs = SCALEWAY_SNS_TRUST_CHAIN_PEM.match(
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    );
    const parsed = (certs ?? []).map((pem) => new X509Certificate(pem));
    expect(parsed.map((c) => c.subject)).toEqual(["CN=Scaleway MnQ Root", "CN=Scaleway MnQ"]);
    expect(parsed.every((c) => c.ca)).toBe(true);
  });

  test("the per-address limit leaves room for a bulk send and can be changed", () => {
    const routeWith = (requestsPerMinutePerIp?: number) =>
      createScalewayMailFeedbackRoutes({ topicArns: [TOPIC], requestsPerMinutePerIp })[0];
    expect(routeWith()).toMatchObject({
      rateLimit: { per: "ip+handler", limit: 6000, windowSeconds: 60 },
    });
    expect(routeWith(100)).toMatchObject({ rateLimit: { limit: 100 } });
  });

  test("a valid delivered event reaches the handler as a system write", async () => {
    const h = harness();
    const res = await h.post(notification(scalewayEvent("email_delivered")));
    expect(res.status).toBe(200);
    expect(h.dispatched).toEqual([
      {
        handlerQn: DeliveryHandlers.recordMailFeedback,
        tenantId: SYSTEM_TENANT_ID,
        payload: {
          deliveryAttemptId: ATTEMPT_ID,
          outcome: "delivered",
          blocksAddress: false,
          providerEventId: "evt-1",
        },
      },
    ]);
  });

  test("signature version 2 (SHA-256) is accepted and a Subject is part of the signed text", async () => {
    const h = harness();
    const body = notification(scalewayEvent("email_delivered"), { Subject: "s" }, { version: "2" });
    expect((await h.post(body)).status).toBe(200);
    expect(h.dispatched).toHaveLength(1);
  });

  test("a wrong signature is rejected", async () => {
    const h = harness();
    const forged = JSON.parse(notification(scalewayEvent("email_delivered")));
    forged.Signature = Buffer.from("not the signature").toString("base64");
    expect((await h.post(JSON.stringify(forged))).status).toBe(401);
    expect(h.dispatched).toHaveLength(0);
  });

  test("a changed Message field breaks the signature", async () => {
    const h = harness();
    const tampered = JSON.parse(notification(scalewayEvent("email_delivered")));
    tampered.Message = scalewayEvent("email_mailbox_not_found");
    expect((await h.post(JSON.stringify(tampered))).status).toBe(401);
    expect(h.dispatched).toHaveLength(0);
  });

  test("a validly signed message for a foreign topic is rejected before any certificate is loaded", async () => {
    const h = harness();
    const body = notification(scalewayEvent("email_mailbox_not_found"), {
      TopicArn: "arn:scw:sns:fr-par:project-evil:topic",
    });
    expect((await h.post(body)).status).toBe(401);
    expect(h.certFetches).toHaveLength(0);
    expect(h.dispatched).toHaveLength(0);
  });

  test("a certificate from a foreign CA is rejected", async () => {
    const h = harness({ certPem: pki.foreignLeafPem });
    const body = signEnvelope(
      {
        Type: "Notification",
        MessageId: "m",
        TopicArn: TOPIC,
        Message: scalewayEvent("email_delivered"),
        Timestamp: nowInstant.toString(),
      },
      pki.foreignLeafKeyPem,
    );
    expect((await h.post(body)).status).toBe(401);
    expect(h.dispatched).toHaveLength(0);
  });

  test("an expired certificate is rejected", async () => {
    const h = harness();
    const later = nowInstant.add({ hours: 24 * 60 });
    nowInstant = later;
    const body = notification(scalewayEvent("email_delivered"));
    expect((await h.post(body)).status).toBe(401);
    expect(h.dispatched).toHaveLength(0);
  });

  for (const [label, url] of [
    ["a foreign host", "https://messaging.s3.fr-par.scw.cloud.evil.test/fr-par/sns/cert-1.pem"],
    ["a port", "https://messaging.s3.fr-par.scw.cloud:8443/fr-par/sns/cert-1.pem"],
    ["a user in the host", "https://messaging.s3.fr-par.scw.cloud@evil.test/fr-par/sns/cert-1.pem"],
    ["plain http", "http://messaging.s3.fr-par.scw.cloud/fr-par/sns/cert-1.pem"],
    ["a path outside sns", "https://messaging.s3.fr-par.scw.cloud/other/cert-1.pem"],
    ["a query string", "https://messaging.s3.fr-par.scw.cloud/fr-par/sns/cert-1.pem?x=1"],
  ] as const) {
    test(`SigningCertURL with ${label} is rejected without a download`, async () => {
      const h = harness();
      const body = notification(scalewayEvent("email_delivered"), {}, { certUrl: url });
      expect((await h.post(body)).status).toBe(401);
      expect(h.certFetches).toHaveLength(0);
    });
  }

  test("a message older than 24 hours is rejected, a slightly future one is accepted", async () => {
    const h = harness();
    const old = notification(scalewayEvent("email_delivered"), {
      Timestamp: nowInstant.subtract({ hours: 25 }).toString(),
    });
    expect((await h.post(old)).status).toBe(401);
    const future = notification(scalewayEvent("email_delivered"), {
      Timestamp: nowInstant.add({ minutes: 2 }).toString(),
    });
    expect((await h.post(future)).status).toBe(200);
    const tooFar = notification(scalewayEvent("email_delivered"), {
      Timestamp: nowInstant.add({ minutes: 10 }).toString(),
    });
    expect((await h.post(tooFar)).status).toBe(401);
  });

  test("the certificate is downloaded once per URL", async () => {
    const h = harness();
    await h.post(notification(scalewayEvent("email_delivered")));
    await h.post(notification(scalewayEvent("email_delivered")));
    expect(h.certFetches).toHaveLength(1);
  });

  test("an unreachable certificate answers 503 so the provider delivers again", async () => {
    const h = harness({ certFetchFails: true });
    const response = await h.post(notification(scalewayEvent("email_delivered")));
    expect(response.status).toBe(503);
    expect(h.dispatched).toHaveLength(0);
  });

  test("a body over 256 KB is rejected", async () => {
    const h = harness();
    expect((await h.post(" ".repeat(256 * 1024 + 1))).status).toBe(401);
  });

  describe("subscription confirmation", () => {
    function confirmation(subscribeUrl: string): string {
      return signEnvelope(
        {
          Type: "SubscriptionConfirmation",
          MessageId: "m-2",
          TopicArn: TOPIC,
          Message: "confirm",
          Timestamp: nowInstant.toString(),
          SubscribeURL: subscribeUrl,
          Token: "tok",
        },
        pki.leafKeyPem,
      );
    }

    test("calls the provider's SubscribeURL and answers 200", async () => {
      const h = harness();
      const url = "https://messaging.fr-par.scaleway.com/confirm?token=x";
      expect((await h.post(confirmation(url))).status).toBe(200);
      expect(h.confirmed).toEqual([url]);
    });

    test("a SubscribeURL on a foreign host is never called", async () => {
      const h = harness();
      expect((await h.post(confirmation("https://evil.test/confirm"))).status).toBe(401);
      expect(h.confirmed).toHaveLength(0);
    });

    test("a failed confirmation answers 503 so the provider retries", async () => {
      const h = harness({ confirmResult: false });
      const res = await h.post(confirmation("https://messaging.fr-par.scaleway.com/confirm"));
      expect(res.status).toBe(503);
    });
  });

  describe("event mapping", () => {
    const cases: readonly [string, Record<string, unknown>, string, boolean][] = [
      ["email_delivered", {}, "delivered", false],
      ["email_mailbox_not_found", {}, "undeliverable", true],
      ["email_dropped", {}, "undeliverable", false],
      ["email_blocklisted", { blocklist_type: "mailbox_not_found" }, "undeliverable", true],
      ["email_blocklisted", { blocklist_type: "mailbox_full" }, "mailbox_full", false],
      ["email_spam", {}, "spam", false],
    ];
    for (const [type, extra, outcome, blocksAddress] of cases) {
      test(`${type} ${JSON.stringify(extra)} maps to ${outcome}, blocks ${blocksAddress}`, async () => {
        const h = harness();
        expect((await h.post(notification(scalewayEvent(type, extra)))).status).toBe(200);
        expect(h.dispatched[0]?.payload).toEqual({
          deliveryAttemptId: ATTEMPT_ID,
          outcome,
          blocksAddress,
          providerEventId: "evt-1",
        });
      });
    }

    test("the seventh case: other event types do nothing", async () => {
      const h = harness();
      for (const type of ["email_queued", "email_deferred", "blocklist_created"]) {
        expect((await h.post(notification(scalewayEvent(type)))).status).toBe(200);
      }
      expect(
        (
          await h.post(
            notification(scalewayEvent("email_blocklisted", { blocklist_type: "other" })),
          )
        ).status,
      ).toBe(200);
      expect(h.dispatched).toHaveLength(0);
    });

    test("an event without the attempt header is answered 200 and not recorded", async () => {
      const h = harness();
      expect((await h.post(notification(scalewayEvent("email_delivered", {}, false)))).status).toBe(
        200,
      );
      expect(h.dispatched).toHaveLength(0);
    });

    test("an attempt header that is not a UUID is treated as missing", async () => {
      const h = harness();
      const message = scalewayEvent("email_delivered", {
        email_headers: [{ key: "x-kumiko-attempt", value: "nope" }],
      });
      expect((await h.post(notification(message))).status).toBe(200);
      expect(h.dispatched).toHaveLength(0);
    });

    describe("a signed event that cannot be read", () => {
      const warnings: { msg: string; data: unknown }[] = [];
      const recordingLogger: Logger = {
        info: () => undefined,
        warn: (msg, data) => {
          warnings.push({ msg, data });
        },
        error: () => undefined,
        debug: () => undefined,
        child: () => recordingLogger,
      };
      beforeEach(() => {
        warnings.length = 0;
        setProcessLogger(recordingLogger);
      });
      afterAll(() => setProcessLogger(null));

      test("is answered 200 and logged with the schema paths, never the payload", async () => {
        const h = harness();
        const message = JSON.stringify({
          id: "evt-1",
          type: null,
          email: "private.person@example.com",
        });
        expect((await h.post(notification(message))).status).toBe(200);
        expect(h.dispatched).toHaveLength(0);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]?.data).toEqual({ problems: ["type:invalid_type"] });
        expect(JSON.stringify(warnings)).not.toContain("private.person");
      });

      test("a message that is not JSON is logged as such", async () => {
        const h = harness();
        expect((await h.post(notification("private.person@example.com"))).status).toBe(200);
        expect(warnings.map((w) => w.data)).toEqual([{ problems: ["invalid_json"] }]);
      });

      test("an event type of no interest is not logged", async () => {
        const h = harness();
        expect((await h.post(notification(scalewayEvent("email_queued")))).status).toBe(200);
        expect(warnings).toHaveLength(0);
      });
    });

    test("a handler failure answers 500 so the provider delivers again", async () => {
      const h = harness({ handlerFails: true });
      expect((await h.post(notification(scalewayEvent("email_delivered")))).status).toBe(500);
    });
  });
});
