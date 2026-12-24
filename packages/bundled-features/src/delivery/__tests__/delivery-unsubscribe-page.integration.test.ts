// The pages behind a mailed unsubscribe link wear the tenant's mail look: brand
// row, accent, footer, in the mail's language, under a CSP that admits only them.

import { beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  type AnonymousExtraRoute,
  makeDispatchSystemQuery,
} from "@cosmicdrift/kumiko-framework/api";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { localeDe } from "@cosmicdrift/kumiko-locale-de";
import { localeEs } from "@cosmicdrift/kumiko-locale-es";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as jose from "jose";
import { BRANDING_QN, createBrandingFeature } from "../../branding/index.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import {
  DELIVERY_RESUBSCRIBE_PATH,
  DELIVERY_UNSUBSCRIBE_PATH,
  DeliveryQueries,
} from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { createDeliveryTestContext } from "../testing.ts";
import {
  createUnsubscribePageChromeReader,
  createUnsubscribeRoutes,
  renderUnsubscribeResultPage,
  type UnsubscribePageChromeReader,
} from "../unsubscribe.ts";
import { signUnsubscribeToken } from "../unsubscribe-tokens.ts";
import { UNSUBSCRIBE_SECRET } from "./delivery-stage.ts";

const LOGO_URL = "https://cdn.muster.example/logo.png";
const PLAIN_ACCENT = "--accent:#1f5468";

const brandedAdmin = userOfNewTenant(["TenantAdmin"]);
const branded = brandedAdmin.tenantId;
const plain = userOfNewTenant([]).tenantId;

// An app's legacy unsubscribe landing: the tenant comes from the Host, never from the request
// input, and the chrome reader is bound once the dispatcher exists (the wire hook in an app).
const LEGACY_PATH = "/legacy/unsubscribe";
const tenantByHost = new Map([
  ["muster.example", branded],
  ["plain.example", plain],
]);
let readLegacyChrome: UnsubscribePageChromeReader | undefined;
const legacyUnsubscribeRoute: AnonymousExtraRoute = {
  method: "GET",
  path: LEGACY_PATH,
  entry: "anonymous",
  handler: async (c) => {
    const tenantId = tenantByHost.get(c.req.header("host") ?? "");
    if (tenantId === undefined || readLegacyChrome === undefined) return c.text("not found", 404);
    const chrome = await readLegacyChrome(tenantId, "de");
    return c.html(renderUnsubscribeResultPage({ kind: "unsubscribed", locale: "de", chrome }));
  },
};

const target = { notificationType: "page-probe:notify:status", channel: "email" };
const tokenFor = (tenantId: TenantId, locale?: string) =>
  signUnsubscribeToken(
    { userId: "subscriber-1", tenantId, ...target, ...(locale !== undefined && { locale }) },
    UNSUBSCRIBE_SECRET,
  );
const signedBy = (secret: string, expiresAt: number, more = {}) =>
  new jose.SignJWT({ tenantId: branded, ...target, ...more })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("subscriber-1")
    .setIssuer("kumiko:unsubscribe")
    .setIssuedAt(expiresAt - 3600)
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(secret));

async function pageOf(response: Response) {
  const html = await response.text();
  return {
    status: response.status,
    html,
    title: /<title>(.*?)<\/title>/.exec(html)?.[1],
    header: (name: string) => response.headers.get(name) ?? "",
    token: /<input type="hidden" name="token" value="([^"]+)">/.exec(html)?.[1] ?? "",
  };
}
const open = async (token: string) =>
  pageOf(
    await stack.app.request(`${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`),
  );
const postToken = async (path: string, token: string, headers: Record<string, string> = {}) =>
  pageOf(
    await stack.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: `token=${encodeURIComponent(token)}`,
    }),
  );

function expectParts(html: string, parts: readonly string[], absent: readonly string[] = []) {
  for (const part of parts) expect(html).toContain(part);
  for (const part of absent) expect(html).not.toContain(part);
}

const stack = setupTestStackForSuite(() => {
  localeDe();
  localeEs();
  const resolver = createConfigResolver();

  return {
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createBrandingFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature({
        footer: ({ locale }) => ({
          text: locale === "de" ? "Versendet über Statusdienst" : "Sent via Statusdienst",
          imprint: { url: "https://statusdienst.example/imprint" },
          privacy: { url: "https://statusdienst.example/privacy" },
        }),
        brandSuffix: () => "Status",
      }),
      createDeliveryFeature(),
    ],
    extraContext: (deps) => {
      const accessorFactory = createConfigAccessorFactory(deps.registry, resolver);
      return {
        ...createDeliveryTestContext(deps, {
          tenantConfigFor: (tenantId) =>
            accessorFactory({
              user: { id: createSystemUser(tenantId).id, tenantId },
              db: createTenantDb({ db: deps.db, tenantId }),
            }),
        }),
        configResolver: resolver,
        configAccessorFactory: accessorFactory,
      };
    },
    extraRoutes: [
      ...createUnsubscribeRoutes({ secret: UNSUBSCRIBE_SECRET }),
      legacyUnsubscribeRoute,
    ],
    // No default tenant: the X-Tenant header picks any tenant for an anonymous /api caller.
    anonymousAccess: {},
  };
});

beforeAll(async () => {
  readLegacyChrome = createUnsubscribePageChromeReader({
    dispatchSystemQuery: makeDispatchSystemQuery(stack.dispatcher),
  });
  for (const [key, value] of [
    [BRANDING_QN.title, "Muster AG"],
    [BRANDING_QN.accentColor, "#7a3e9d"],
    [BRANDING_QN.logoUrl, LOGO_URL],
    [BRANDING_QN.siteUrl, "https://muster.example"],
  ] as const) {
    await stack.http.writeOk("config:write:set", { key, value, scope: "tenant" }, brandedAdmin);
  }
});

describe("unsubscribe pages in the tenant's mail look", () => {
  test("the confirmation has brand, accent, site and footer, and a CSP for just that", async () => {
    const token = await tokenFor(branded, "de");
    const page = await open(token);
    expect(page).toMatchObject({ status: 200, title: "Abbestellen", token });
    expectParts(
      page.html,
      [
        '<html lang="de">',
        `<img src="${LOGO_URL}" alt="">`,
        '<span class="name">Muster AG</span>',
        '<span class="suffix">Status</span>',
        "--accent:#7a3e9d",
        '<a href="https://muster.example">muster.example</a>',
        "Versendet über Statusdienst",
        '<a href="https://statusdienst.example/imprint">Impressum</a>',
        '<a href="https://statusdienst.example/privacy">Datenschutz</a>',
        "/assets/kumiko/fonts/ibm-plex-sans-latin-400.woff2",
      ],
      ["fonts.googleapis", " style="],
    );
    expect(page.header("referrer-policy")).toBe("no-referrer");
    expect(page.header("cache-control")).toBe("no-store");

    const style = /<style>([\s\S]*?)<\/style>/.exec(page.html)?.[1] ?? "";
    expect(style).toContain("--accent");
    const styleHash = createHash("sha256").update(style).digest("base64");
    expectParts(
      page.header("content-security-policy"),
      [
        `style-src 'sha256-${styleHash}'`,
        "default-src 'none'",
        "font-src 'self'",
        "img-src 'self' data: https://cdn.muster.example",
        "form-action 'self'",
      ],
      ["unsafe-inline"],
    );
  });

  test("unsubscribe and undo keep the look and the language", async () => {
    const done = await postToken(DELIVERY_UNSUBSCRIBE_PATH, await tokenFor(branded, "es"));
    expect(done).toMatchObject({ status: 200, title: "Baja confirmada" });
    expectParts(done.html, ["Muster AG", `action="${DELIVERY_RESUBSCRIBE_PATH}"`, "Deshacer"]);

    const undone = await postToken(DELIVERY_RESUBSCRIBE_PATH, done.token);
    expect(undone).toMatchObject({ status: 200, title: "Suscripción restablecida" });
    expectParts(undone.html, ["Muster AG"], ["<form"]);
  });

  test("an expired link says so in the tenant's look and language", async () => {
    const aMinuteAgo = Math.floor(Date.now() / 1000) - 60;
    const page = await open(await signedBy(UNSUBSCRIBE_SECRET, aMinuteAgo, { locale: "de" }));
    expect(page).toMatchObject({ status: 400, title: "Link nicht mehr gültig" });
    expectParts(page.html, ["Muster AG"], ["<form"]);
  });

  test("a forged link gets the plain page in the browser's language", async () => {
    const inAnHour = Math.floor(Date.now() / 1000) + 3600;
    const forged = await signedBy("a-different-secret-that-is-also-32-chars-long", inAnHour);
    const browser = { "accept-language": "es-ES,es;q=0.9" };
    const page = await postToken(DELIVERY_UNSUBSCRIBE_PATH, forged, browser);
    expect(page).toMatchObject({ status: 400, title: "Enlace no válido" });
    expectParts(page.html, [], ["Muster AG", 'class="brand"']);
    expect(page.header("content-security-policy")).toContain("img-src 'self' data:;");
  });

  test("a tenant without branding gets the plain card and no foreign look", async () => {
    const page = await open(await tokenFor(plain));
    expect(page).toMatchObject({ status: 200, title: "Unsubscribe" });
    expectParts(page.html, [PLAIN_ACCENT, "Sent via Statusdienst"], ["Muster AG", LOGO_URL]);
  });
});

describe("an app route reading the chrome for its own tenant", () => {
  test("each host gets the look of its tenant", async () => {
    const pageAt = async (host: string) =>
      pageOf(await stack.app.request(LEGACY_PATH, { headers: { host } }));
    const own = await pageAt("muster.example");
    expect(own).toMatchObject({ status: 200, title: "Abbestellt" });
    expectParts(own.html, ['<span class="name">Muster AG</span>', "Versendet über Statusdienst"]);

    const other = await pageAt("plain.example");
    expect(other.status).toBe(200);
    expectParts(other.html, [PLAIN_ACCENT, "Versendet über Statusdienst"], ["Muster AG"]);
  });

  test("an anonymous caller cannot query the chrome of a tenant over /api/query", async () => {
    const type = DeliveryQueries.unsubscribePageChrome;
    for (const tenantId of [branded, plain]) {
      const res = await stack.app.request("/api/query", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Tenant": tenantId },
        body: JSON.stringify({ type, payload: { locale: "de" } }),
      });
      expect(res.status).toBe(401);
      // Rejected by the handler's access rule, so the anonymous session did reach the dispatcher.
      const handler = '"handler":"delivery:query:unsubscribe-page-chrome"';
      expectParts(await res.text(), [handler], ["Statusdienst"]);
    }
  });
});
