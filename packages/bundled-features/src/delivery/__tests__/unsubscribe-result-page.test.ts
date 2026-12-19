import { beforeAll, describe, expect, test } from "bun:test";
import { localeEs } from "@cosmicdrift/kumiko-locale-es";
import { renderUnsubscribeResultPage } from "../unsubscribe.ts";
import { renderUnsubscribePage } from "../unsubscribe-page.ts";
import { DELIVERY_RESUBSCRIBE_PATH } from "../web/public-names.ts";
import type { UnsubscribePlan } from "../web/settings-types.ts";

beforeAll(() => {
  localeEs();
});

describe("renderUnsubscribeResultPage", () => {
  test("unsubscribed with a token offers the undo form, escaped", () => {
    const html = renderUnsubscribeResultPage({
      kind: "unsubscribed",
      resubscribeToken: 'tok"en',
      locale: "en",
    });
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("<title>Unsubscribed</title>");
    expect(html).toContain(`action="${DELIVERY_RESUBSCRIBE_PATH}"`);
    expect(html).toContain('value="tok&quot;en"');
  });

  test("unsubscribed without a token has no undo form", () => {
    const html = renderUnsubscribeResultPage({ kind: "unsubscribed", locale: "en" });
    expect(html).not.toContain("<form");
  });

  test("speaks the requested locale when its mail translations are registered", () => {
    const html = renderUnsubscribeResultPage({ kind: "unsubscribed", locale: "es" });
    expect(html).toContain('<html lang="es">');
    expect(html).toContain("<title>Baja confirmada</title>");
    expect(html).toContain("Ya no recibirás estos correos.");
  });

  test("resubscribed and failed pages", () => {
    expect(renderUnsubscribeResultPage({ kind: "resubscribed", locale: "es" })).toContain(
      "Suscripción restablecida",
    );
    expect(renderUnsubscribeResultPage({ kind: "failed" })).toContain('<html lang="en">');
  });

  test("an app's own dead link gets the link-invalid page without a form", () => {
    const html = renderUnsubscribeResultPage({ kind: "invalid", locale: "es" });
    expect(html).toContain("<title>Enlace no válido</title>");
    expect(html).not.toContain("<form");
  });

  test("shows an inline raster logo and drops a data URI that is not a raster image", () => {
    const chromeWith = (logoUrl: string) => ({ tenantName: "Muster AG", brandSuffix: "", logoUrl });
    const inline = "data:image/png;base64,iVBORw0KGgo=";
    expect(
      renderUnsubscribeResultPage({ kind: "invalid", locale: "es", chrome: chromeWith(inline) }),
    ).toContain(`<img src="${inline}" alt="">`);
    const svg = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=";
    expect(
      renderUnsubscribeResultPage({ kind: "invalid", locale: "es", chrome: chromeWith(svg) }),
    ).not.toContain("<img");
  });
});

describe("the confirmation page promises only the ways the category has", () => {
  const confirmHtml = (ways: Pick<UnsubscribePlan, "hasInAppChannel" | "hasPushChannel">) =>
    renderUnsubscribePage({
      state: {
        kind: "confirm",
        token: "tok",
        plan: {
          entries: [{ tenantId: "t1", state: "will-unsubscribe" }],
          maskedAddress: null,
          linkTenantId: "t1",
          topic: "Deadlines",
          ...ways,
        },
      },
      locale: "en",
    }).html;

  test.each([
    [{ hasInAppChannel: true, hasPushChannel: true }, "In the app and on your phone everything"],
    [{ hasInAppChannel: true, hasPushChannel: false }, "In the app everything stays as before."],
    [{ hasInAppChannel: false, hasPushChannel: true }, "On your phone everything stays as before."],
  ])("names %o", (ways, sentence) => {
    const html = confirmHtml(ways);
    expect(html).toContain("You will no longer get these emails.");
    expect(html).toContain(sentence);
  });

  test("a category without app or phone says only that the emails stop", () => {
    const html = confirmHtml({ hasInAppChannel: false, hasPushChannel: false });
    expect(html).toContain("You will no longer get these emails.");
    expect(html).not.toContain("stays as before");
  });
});
