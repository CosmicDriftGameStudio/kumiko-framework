import { beforeAll } from "bun:test";
import {
  createSystemUser,
  type TenantId,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { ConfigAccessor } from "@cosmicdrift/kumiko-types/config";
import { createBrandingFeature } from "../../branding/feature.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import {
  collectRendererPlugins,
  type RendererContext,
  type RenderRequest,
  selectRendererPlugin,
} from "../../renderer-foundation/index.ts";
import { mailParagraph } from "../../shared/index.ts";
import { mailerFeature, templateSuite } from "../../template-resolver/__tests__/template-stage.ts";
import { seedNotificationTemplates } from "../../template-resolver/seeding.ts";
import { createTenantSettingsFeature } from "../../tenant-settings/feature.ts";
import { createRendererMailHtmlFeature } from "../feature.ts";
import type { MailHtmlRenderOptions } from "../mail-brand.ts";

type MailPayload = Extract<RenderRequest, { kind: "mail" }>["payload"];

export const WELCOME = "mail-demo:notify:welcome";
export const REPLY = "mail-demo:notify:reply";
export const NOTE = "mail-demo:notify:note";
export const INVOICE = "mail-demo:notify:invoice";

export const UNSUBSCRIBE_URL = "https://example.com/unsub";
export const UNSUBSCRIBE_LINK = `href="${UNSUBSCRIBE_URL}"`;

export const WELCOME_VARIABLES = {
  name: "Anna",
  url: "https://example.com/confirm",
  total: 123456,
  due: "2026-03-05",
  lines: [{ label: "Posten A", price: 1000 }],
};

const value = (name: string) => `<span data-variable="${name}"></span>`;

const mailDemo = mailerFeature("mail-demo", {
  welcome: {
    variables: {
      name: templateVariable.text({ required: true }),
      url: templateVariable.link(),
      total: templateVariable.money(),
      due: templateVariable.date(),
      lines: templateVariable.list({
        label: templateVariable.text(),
        price: templateVariable.money(),
      }),
    },
    template: {
      de: {
        body: [
          `<p>Hallo ${value("name")},</p>`,
          '<p><a href="{{url}}">Bestätigen</a></p>',
          `<p>Summe ${value("total")} fällig ${value("due")}</p>`,
          `<table><tbody><tr data-each="lines"><td><p>${value("label")}</p></td>`,
          `<td><p>${value("price")}</p></td></tr></tbody></table>`,
        ].join(""),
      },
    },
    meta: { de: { subject: "Willkommen {{name}}", previewText: "Summe {{total}} fällig {{due}}" } },
  },
  reply: {
    variables: { note: templateVariable.richText() },
    template: { de: { body: "<p>Antwort</p>" } },
    meta: { de: { subject: "Re: {{note}}" } },
  },
  note: {
    variables: { text: templateVariable.text({ required: true }) },
    template: { de: { body: mailParagraph("{text}") } },
    meta: { de: { subject: "Hinweis" } },
  },
  invoice: {
    variables: { total: templateVariable.money(), due: templateVariable.date() },
    template: {
      de: {
        body: `<p>Summe ${value("total")} fällig ${value("due")} bei ${value("tenantName")}</p>`,
      },
    },
    meta: { de: { subject: "Rechnung" } },
  },
});

type MailSuiteOptions = {
  /** Mounts the tenant feature, whose records carry the tenant names. */
  readonly tenants?: boolean;
  /** Mounts tenants and branding, and renders with these options and the tenant's config. */
  readonly branded?: MailHtmlRenderOptions;
};

/** The template suite with the mail renderer and the seeded mails of `mailDemo`. */
export function mailSuite({ tenants = false, branded }: MailSuiteOptions = {}) {
  const suite = templateSuite({
    identity: tenants || branded !== undefined,
    openSlugs: [WELCOME, "default"],
    features: [
      ...(branded ? [createTenantSettingsFeature(), createBrandingFeature()] : []),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(branded),
      mailDemo,
    ],
  });
  const { stack, as } = suite;
  beforeAll(() => seedNotificationTemplates(stack.db, stack.registry));

  const configFor = (tenantId: TenantId): ConfigAccessor =>
    createConfigAccessorFactory(
      stack.registry,
      createConfigResolver(),
    )({
      user: { id: createSystemUser(tenantId).id, tenantId },
      db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
    });
  const contextFor = (tenantId: TenantId): RendererContext => ({
    db: stack.db,
    registry: stack.registry,
    tenantId,
    ...(branded && { config: configFor(tenantId) }),
  });
  const plugin = () => selectRendererPlugin(collectRendererPlugins(stack.registry), "mail");

  /** The welcome mail of the tenant in German; `payload` changes the request. */
  async function render(tenantId: TenantId, payload: Partial<MailPayload> = {}) {
    const defaults = { slug: WELCOME, locale: "de", variables: WELCOME_VARIABLES };
    const request = { kind: "mail" as const, payload: { ...defaults, ...payload } };
    const result = await plugin().render(request, contextFor(tenantId));
    if (result.kind !== "mail") throw new Error(`unexpected render kind ${result.kind}`);
    return result;
  }

  async function configure(user: ReturnType<typeof userOfNewTenant>, values: object) {
    for (const [key, stored] of Object.entries(values)) {
      const setting = { key, value: stored, scope: "tenant" };
      await stack.http.writeOk("config:write:set", setting, user);
    }
  }

  return {
    ...suite,
    plugin,
    contextFor,
    render,
    configure,
    /** The mail of an unsaved draft. */
    renderDraft: (
      tenantId: TenantId,
      content: string,
      meta: object = {},
      payload: Partial<MailPayload> = {},
    ) =>
      render(tenantId, { draft: { content, meta: { subject: "Hinweis", ...meta } }, ...payload }),
    /** An admin of a new tenant that stored these config values. */
    async adminWith(values: object) {
      const admin = as(userOfNewTenant());
      await configure(admin.user, values);
      return admin;
    },
  };
}
