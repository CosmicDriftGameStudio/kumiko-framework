import {
  BRANDING_QN,
  type BrandingTextName,
  readBrandingText,
} from "@cosmicdrift/kumiko-bundled-features/branding";
import { isSafeHttpsUrl } from "@cosmicdrift/kumiko-bundled-features/page-render";
import type { RendererContext } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  collectDocumentResourceKeys,
  companyConfigKey,
  flattenParagraphsToLineBreaks,
  isHexColor,
  type LayoutRegions,
  readTenantConfigText,
  sanitizeDocumentHtml,
  TemplateNotFoundError,
  type TemplateResolverApi,
  type TemplateResource,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  decryptTenantNames,
  TENANT_FEATURE,
  tenantTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  isUuid,
  SYSTEM_TENANT_ID,
  TENANT_CURRENCY_CONFIG_KEY,
  type TemplateVariables,
} from "@cosmicdrift/kumiko-framework/engine";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { TENANT_TIMEZONE_CONFIG_KEY } from "@cosmicdrift/kumiko-framework/pipeline";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import {
  DOCUMENT_FALLBACK_CURRENCY,
  type DocumentDateStyle,
  formatDocumentDate,
  formatDocumentMoney,
  formatDocumentPercent,
} from "@cosmicdrift/kumiko-renderer/headless";
import Handlebars from "handlebars";
import { convert as htmlToText } from "html-to-text";

// Handlebars instance, template resolution and resource lookup shared by the
// mail and PDF renderers, so both format money/dates and find images the same way.

const documentKitLogger = createFallbackLogger("renderer-mail-html");
const SAFE_LINK_PROTOCOL = /^(https?:|mailto:)/i;

export type DocumentFormat = {
  readonly locale: string;
  readonly currency: string;
  /** Tenant zone for `{{date x time=true}}`; absent = UTC. */
  readonly timeZone?: string;
};

function documentDateStyleOption(value: unknown): { dateStyle?: DocumentDateStyle } {
  return value === "short" || value === "long" ? { dateStyle: value } : {};
}

export function createDocumentHandlebars(format: DocumentFormat): typeof Handlebars {
  const hbs = Handlebars.create();
  hbs.registerHelper("money", (value: unknown): string =>
    formatDocumentMoney(value, format.currency, format.locale),
  );
  hbs.registerHelper("date", (value: unknown, options?: Handlebars.HelperOptions): string =>
    formatDocumentDate(value, format.locale, {
      time: options?.hash?.["time"] === true,
      ...documentDateStyleOption(options?.hash?.["dateStyle"]),
      ...(format.timeZone !== undefined && { timeZone: format.timeZone }),
    }),
  );
  hbs.registerHelper("percent", (value: unknown): string =>
    formatDocumentPercent(value, format.locale),
  );
  hbs.registerHelper(
    "richText",
    (value: unknown, options: Handlebars.HelperOptions): Handlebars.SafeString | string => {
      if (typeof value !== "string") return "";
      const sanitized = sanitizeDocumentHtml(value);
      if (sanitized.ok) {
        return new hbs.SafeString(
          options.hash["inline"] === true
            ? flattenParagraphsToLineBreaks(sanitized.html)
            : sanitized.html,
        );
      }
      // Rejected markup renders as visible text (escaped by Handlebars) instead of vanishing.
      documentKitLogger.warn("richText value rejected by sanitizer, rendered as escaped text", {
        violations: sanitized.violations.map((item) => item.code),
      });
      return value;
    },
  );
  hbs.registerHelper("richTextPlain", (value: unknown): string =>
    typeof value === "string"
      ? htmlToText(value, {
          wordwrap: false,
          selectors: [
            { selector: "a", options: { ignoreHref: true } },
            { selector: "img", format: "skip" },
          ],
        })
      : "",
  );
  hbs.registerHelper("link", (value: unknown): string =>
    typeof value === "string" && SAFE_LINK_PROTOCOL.test(value.trim()) ? value : "#",
  );
  hbs.registerHelper(
    "stepIs",
    function stepIs(
      this: unknown,
      value: unknown,
      index: unknown,
      keys: unknown,
      state: unknown,
      options: Handlebars.HelperOptions,
    ): string {
      return isStepInState(value, index, keys, state) ? options.fn(this) : options.inverse(this);
    },
  );
  return hbs;
}

function stepKeyOf(value: unknown): string | undefined {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : undefined;
}

// An unknown stage value reaches no stage: the row shows all stages as open. A list holds the stages
// actually passed, the last one being current: an earlier stage missing from it is not shown.
function isStepInState(value: unknown, index: unknown, keys: unknown, state: unknown): boolean {
  if (typeof index !== "number" || typeof keys !== "string") return false;
  const stepKeys = keys.split(",");
  const passed = Array.isArray(value) ? value.map(stepKeyOf) : undefined;
  const currentKey = stepKeyOf(passed === undefined ? value : passed.at(-1));
  const current = currentKey === undefined ? -1 : stepKeys.indexOf(currentKey);
  if (state === "shown") {
    return passed === undefined || index >= current || passed.includes(stepKeys[index]);
  }
  if (current < 0) return false;
  return state === "current" ? index === current : index <= current;
}

const LINE_BREAKS = /\r\n|\r|\n/g;
const HAS_LINE_BREAK = /[\r\n]/;

// A text variable that spans lines keeps them in the mail body. The value is escaped first and
// only then gets its breaks, so markup typed into it stays visible text. Single-line values stay
// plain strings: a link or attribute reference never sees the wrapper.
export function withTextLineBreaks(
  hbs: typeof Handlebars,
  context: Readonly<Record<string, unknown>>,
  variables: TemplateVariables,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = { ...context };
  for (const [name, def] of Object.entries(variables)) {
    const value = context[name];
    if (def.type !== "text" || typeof value !== "string" || !HAS_LINE_BREAK.test(value)) continue;
    out[name] = new hbs.SafeString(hbs.escapeExpression(value).replace(LINE_BREAKS, "<br>"));
  }
  return out;
}

const KNOWN_HELPERS = {
  each: true,
  if: true,
  money: true,
  date: true,
  link: true,
  richText: true,
  stepIs: true,
  percent: true,
  richTextPlain: true,
} as const;

export function compileDocumentSource(
  hbs: typeof Handlebars,
  source: string,
  options: { readonly noEscape?: boolean } = {},
): HandlebarsTemplateDelegate {
  return hbs.compile(source, {
    knownHelpers: KNOWN_HELPERS,
    knownHelpersOnly: true,
    strict: false,
    ...options,
  });
}

// A key only exists in the registry when its feature is mounted; reading an
// unregistered key through the accessor would throw instead of falling back.
async function readConfigText(ctx: RendererContext, key: string): Promise<string | undefined> {
  if (ctx.config === undefined || ctx.registry.getConfigKey(key) === undefined) return undefined;
  const value = await ctx.config(key);
  return typeof value === "string" && value !== "" ? value : undefined;
}

// Same registry guard as readConfigText, but values stored under the keys branding had
// before it became its own feature still count.
async function readBrandingConfigText(
  ctx: RendererContext,
  name: BrandingTextName,
): Promise<string | undefined> {
  if (ctx.config === undefined || ctx.registry.getConfigKey(BRANDING_QN[name]) === undefined) {
    return undefined;
  }
  const value = await readBrandingText(ctx.config, name);
  return value !== "" ? value : undefined;
}

// Dates and numbers follow the template locale, the language the document is
// read in; the tenant's locale setting must not turn a German invoice into
// "Oct 1, 2026". The currency is a tenant fact and still comes from its settings.
export async function readDocumentFormat(
  ctx: RendererContext,
  templateLocale: string,
): Promise<DocumentFormat> {
  const currency = await readConfigText(ctx, TENANT_CURRENCY_CONFIG_KEY);
  const zone = await readConfigText(ctx, TENANT_TIMEZONE_CONFIG_KEY);
  if (zone !== undefined && !isValidIanaTimeZone(zone)) {
    documentKitLogger.warn("tenant time zone is not a valid IANA zone, documents print UTC times", {
      tenantId: ctx.tenantId,
      configKey: TENANT_TIMEZONE_CONFIG_KEY,
      zone,
    });
  }
  return {
    locale: templateLocale,
    currency: currency ?? DOCUMENT_FALLBACK_CURRENCY,
    ...(zone !== undefined && isValidIanaTimeZone(zone) && { timeZone: zone }),
  };
}

export async function readBrandingTitle(ctx: RendererContext): Promise<string | undefined> {
  return readBrandingConfigText(ctx, "title");
}

// Without the branding feature there is no branding title; the tenant record's own name is the fallback.
export async function readTenantName(ctx: RendererContext): Promise<string> {
  const branded = await readBrandingTitle(ctx);
  if (branded !== undefined) return branded;
  if (ctx.registry.getFeature(TENANT_FEATURE) === undefined) return "";
  const rows = await selectMany<{ name?: unknown }>(ctx.db, tenantTable, { id: ctx.tenantId });
  const [row] = await decryptTenantNames(rows, "renderer-mail-html:tenant-name");
  return typeof row?.name === "string" ? row.name : "";
}

// The one name printed on a tenant's documents. Handlers pass the tenant of the acting user.
export async function readCompanyName(ctx: RendererContext): Promise<string> {
  const entered = await readTenantConfigText(ctx, companyConfigKey("companyName"));
  return entered.trim() !== "" ? entered : readTenantName(ctx);
}

export async function readBrandingAccentColor(ctx: RendererContext): Promise<string | undefined> {
  const value = await readBrandingConfigText(ctx, "accentColor");
  return value !== undefined && isHexColor(value) ? value : undefined;
}

export async function readBrandingSiteUrl(ctx: RendererContext): Promise<string | undefined> {
  return readBrandingConfigText(ctx, "siteUrl");
}

export const LOGO_RESOURCE_KEY = "logo";

// Lookup order: the template's own link, the system template it overrides, and for
// "logo" the tenant's branding logo. The system lookup is skipped for system templates.
export async function resolveResourceFileRefs(
  tplApi: TemplateResolverApi,
  ctx: RendererContext,
  template: TemplateResource,
  keys: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (keys.length === 0) return new Map();
  let systemLinks: Readonly<Record<string, string>> = {};
  if (template.scope === "tenant") {
    try {
      systemLinks = (
        await tplApi.resolveTemplate({
          tenantId: SYSTEM_TENANT_ID,
          slug: template.slug,
          kind: template.kind,
          locale: template.locale,
        })
      ).linkedResources;
    } catch (e) {
      if (!(e instanceof TemplateNotFoundError)) throw e;
    }
  }
  const brandingLogo = keys.includes(LOGO_RESOURCE_KEY) ? await readBrandingLogo(ctx) : undefined;
  const fileRefIds = new Map<string, string>();
  for (const key of keys) {
    const fileRefId =
      ownLink(template.linkedResources, key) ??
      ownLink(systemLinks, key) ??
      (key === LOGO_RESOURCE_KEY ? brandingLogo : undefined);
    if (fileRefId !== undefined) fileRefIds.set(key, fileRefId);
  }
  return fileRefIds;
}

// The token is a free field of the tenant admin and the send reader also reaches the system
// tenant's files, so only a file of the rendering tenant itself counts.
export async function readBrandingLogo(ctx: RendererContext): Promise<string | undefined> {
  const fileRefId = await readBrandingConfigText(ctx, "logoFile");
  if (fileRefId === undefined || !isUuid(fileRefId)) return undefined;
  const [row] = await selectMany<{ id: string }>(ctx.db, fileRefsTable, {
    id: fileRefId,
    tenantId: ctx.tenantId,
    isDeleted: false,
  });
  return row === undefined ? undefined : fileRefId;
}

// The branding mask also stores a logo address instead of an upload. Mail clients load it
// themselves; the PDF renderer must not, since the server would fetch an arbitrary URL.
export async function readBrandingLogoUrl(ctx: RendererContext): Promise<string | undefined> {
  const value = await readBrandingConfigText(ctx, "logoUrl");
  return value !== undefined && isSafeHttpsUrl(value) ? value : undefined;
}

function ownLink(links: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(links, key) && links[key] !== "" ? links[key] : undefined;
}

export function collectRegionResourceKeys(regions: LayoutRegions): readonly string[] {
  return collectDocumentResourceKeys([regions.header, regions.signature, regions.footer].join(""));
}

// A cid or data URI per key can point to one file only, so a key the body already
// resolved keeps the body's file even when the layout links another one.
export function mergeResourceFileRefs(
  bodyRefs: ReadonlyMap<string, string>,
  layoutRefs: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  return new Map([...layoutRefs, ...bodyRefs]);
}

export function describeError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
