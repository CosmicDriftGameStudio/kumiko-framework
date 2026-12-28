import { createHash } from "node:crypto";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import type { MailChrome, MailChromeLink } from "../renderer-foundation/index.ts";
import { webHost } from "../shared/index.ts";
import { DELIVERY_RESUBSCRIBE_PATH, DELIVERY_UNSUBSCRIBE_PATH } from "./web/public-names.ts";
import type { UnsubscribePlan } from "./web/settings-types.ts";
import "./unsubscribe-page-strings.ts";

export type UnsubscribePageState =
  // `plan` is present for notifications with a catalog entry: it names where the link takes effect.
  // Without a plan the recipient may have no account: then the masked address says who is meant.
  | {
      readonly kind: "confirm";
      readonly token: string;
      readonly plan?: UnsubscribePlan;
      readonly maskedAddress?: string | undefined;
      readonly changeLink?: MailChromeLink | undefined;
    }
  // Without a resubscribeToken the page offers no undo button. subscribeAgain: the button leads
  // on to the app's subscribe page. resubscribeUrl is a plain link for apps' own pages.
  | {
      readonly kind: "unsubscribed";
      readonly resubscribeToken?: string;
      readonly resubscribeUrl?: string | undefined;
      readonly subscribeAgain?: boolean;
      readonly plan?: UnsubscribePlan;
      // Names the value the undo button restores; "previous" when tenants differ.
      readonly undoMode?: UndoMode;
    }
  // "So lassen" on the confirmation page: the person looked and changed nothing.
  | { readonly kind: "kept" }
  // Nothing was changed because every tenant keeps a locked team default; never shown as done.
  | { readonly kind: "locked"; readonly plan: UnsubscribePlan }
  | { readonly kind: "resubscribed" }
  // `resubscribeToken` is present when some tenants were switched off before the failure.
  | {
      readonly kind: "failed";
      readonly resubscribeToken?: string;
      readonly undoMode?: UndoMode;
    }
  | { readonly kind: "resubscribeLimitReached" }
  | { readonly kind: "invalid" };

export type UndoMode = "immediate" | "when-unread" | "previous";

const UNDO_BUTTON_KEY: Record<UndoMode, string> = {
  immediate: "mail.unsubscribe.undoButtonImmediate",
  "when-unread": "mail.unsubscribe.undoButtonWhenUnread",
  previous: "mail.unsubscribe.undoButtonPrevious",
};

export type UnsubscribePageInput = {
  readonly state: UnsubscribePageState;
  /** A locale with registered mail translations (see resolveMailLocale). */
  readonly locale: string;
  /** The tenant's mail look; without it the page shows the plain card. */
  readonly chrome?: MailChrome | null | undefined;
};

// Same values as the in-code mail layout of renderer-mail-html, so the page reads as the mail's sequel.
const DEFAULT_ACCENT_COLOR = "#1f5468";
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const FONT_URL_PREFIX = "/assets/kumiko/fonts/ibm-plex-sans-latin-";

function accentOf(chrome: MailChrome | null | undefined): string {
  const accent = chrome?.accentColor;
  return accent !== undefined && HEX_COLOR.test(accent) ? accent : DEFAULT_ACCENT_COLOR;
}

function httpsOrigin(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

const INLINE_LOGO_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

function isShowableLogoSrc(src: string | undefined): boolean {
  return src !== undefined && (httpsOrigin(src) !== undefined || INLINE_LOGO_RE.test(src));
}

const SAFE_LINK_URL = /^(https?:|mailto:)/i;

function linkHtml(link: MailChromeLink): string {
  const url = link.url.trim();
  if (!SAFE_LINK_URL.test(url) || link.label.trim() === "") return "";
  return `<a href="${escapeHtmlAttr(url)}">${escapeHtml(link.label)}</a>`;
}

// The style block is static apart from the validated hex accent and the markup carries
// no style attributes, so the CSP admits exactly this block by its hash.
// guard:dup-ok one template-literal stylesheet; only the shape matches unrelated string builders
function pageStyle(accent: string): string {
  return `@font-face{font-family:"IBM Plex Sans";font-style:normal;font-weight:400;font-display:swap;src:url("${FONT_URL_PREFIX}400.woff2") format("woff2")}
@font-face{font-family:"IBM Plex Sans";font-style:normal;font-weight:600;font-display:swap;src:url("${FONT_URL_PREFIX}600.woff2") format("woff2")}
:root{--accent:${accent}}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#ecedea;color:#2a2f3a;font-family:"IBM Plex Sans",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.65;-webkit-font-smoothing:antialiased}
.page{max-width:560px;margin:0 auto;padding:48px 16px}
.card{background:#fff;border:1px solid #dcdfda;border-radius:14px;overflow:hidden}
.accent{height:4px;background:var(--accent)}
.brand{display:flex;align-items:center;gap:10px;padding:32px 40px 0}
.brand img{height:28px;width:auto;max-width:140px;display:block}
.tile{width:28px;height:28px;line-height:28px;border-radius:8px;background:var(--accent);color:#fff;font-weight:600;font-size:14px;text-align:center;flex:none}
.name{font-size:15px;font-weight:600;color:#0b0d12}
.suffix{font-size:13px;color:#5a6170}
.content{padding:28px 40px 36px}
h1{margin:0 0 8px;font-size:22px;line-height:1.3;font-weight:600;color:#0b0d12}
p{margin:0}
p+p{margin-top:10px}
form{margin:24px 0 0}
.button{display:inline-block;font:inherit;font-weight:600;font-size:15px;line-height:1.4;padding:10px 20px;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff;cursor:pointer}
.button.secondary{background:#fff;color:var(--accent)}
.button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:24px}
.actions form{margin:0}
a.button{text-decoration:none}
.hint{margin-top:24px;font-size:14px;color:#5a6170}
.hint+form{margin-top:12px}
.band{background:#fbfbfa;border-top:1px solid #ecedea;padding:16px 40px;font-size:13px;color:#5a6170}
.band a{color:#4a515e}
.footer{padding:20px 24px 0;text-align:center;font-size:12px;color:#5a6170}
.footer a{color:#5a6170}
@media (max-width:480px){.page{padding:24px 12px}.brand{padding:24px 20px 0}.content{padding:20px 20px 28px}.band{padding:14px 20px}h1{font-size:20px}.button{width:100%;text-align:center}.actions{flex-direction:column;align-items:stretch}}`;
}

function brandRowHtml(chrome: MailChrome): string {
  const name = chrome.tenantName.trim();
  const initial = Array.from(name)[0]?.toLocaleUpperCase() ?? "";
  const mark =
    isShowableLogoSrc(chrome.logoUrl) && chrome.logoUrl !== undefined
      ? `<img src="${escapeHtmlAttr(chrome.logoUrl)}" alt="">`
      : initial === ""
        ? ""
        : `<span class="tile" aria-hidden="true">${escapeHtml(initial)}</span>`;
  const suffix = chrome.brandSuffix.trim();
  if (mark === "" && name === "") return "";
  return `<div class="brand">${mark}${name === "" ? "" : `<span class="name">${escapeHtml(name)}</span>`}${suffix === "" ? "" : `<span class="suffix">${escapeHtml(suffix)}</span>`}</div>`;
}

function bandHtml(chrome: MailChrome): string {
  const host = chrome.siteUrl === undefined ? null : webHost(chrome.siteUrl);
  if (host === null || chrome.siteUrl === undefined) return "";
  return `<div class="band"><a href="${escapeHtmlAttr(chrome.siteUrl)}">${escapeHtml(host)}</a></div>`;
}

function footerHtml(chrome: MailChrome): string {
  const text = chrome.footerText?.trim() ?? "";
  const links = [chrome.imprint, chrome.privacy]
    .map((link) => (link === undefined ? "" : linkHtml(link)))
    .filter((html) => html !== "");
  const lineHtmls = [
    ...(text === "" ? [] : [escapeHtml(text)]),
    ...(links.length === 0 ? [] : [links.join(" · ")]),
  ];
  const linesHtml = lineHtmls.join("<br>");
  return linesHtml === "" ? "" : `<footer class="footer">${linesHtml}</footer>`;
}

// guard:dup-ok one escaped template-literal form; only the shape matches other HTML snippets
function tokenForm(action: string, token: string, label: string, variant: string): string {
  return `<form method="post" action="${escapeHtmlAttr(action)}">
<input type="hidden" name="token" value="${escapeHtmlAttr(token)}">
<button type="submit" class="${escapeHtmlAttr(variant)}">${escapeHtml(label)}</button>
</form>`;
}

type PageText = { readonly title: string; readonly bodyHtml: string };

function isWorking(entry: UnsubscribePlan["entries"][number]): boolean {
  return entry.state !== "locked";
}

function isLockedHere(plan: UnsubscribePlan): boolean {
  return plan.entries.some((entry) => !isWorking(entry) && entry.tenantId === plan.linkTenantId);
}

// Only the ways the category really has are promised as unchanged.
function otherWaysKey(plan: UnsubscribePlan): string | null {
  if (plan.hasInAppChannel && plan.hasPushChannel) return "mail.unsubscribe.scopeRestAppPhone";
  if (plan.hasInAppChannel) return "mail.unsubscribe.scopeRestApp";
  return plan.hasPushChannel ? "mail.unsubscribe.scopeRestPhone" : null;
}

function worksSentenceKey(scope: {
  readonly lockedHere: boolean;
  readonly mixedElsewhere: boolean;
  readonly done: boolean;
}): string {
  const { lockedHere, mixedElsewhere, done } = scope;
  if (!lockedHere) {
    return done ? "mail.unsubscribe.scopeWorksDone" : "mail.unsubscribe.scopeWorks";
  }
  if (mixedElsewhere) {
    return done
      ? "mail.unsubscribe.scopeMixedElsewhereDone"
      : "mail.unsubscribe.scopeMixedElsewhere";
  }
  return done ? "mail.unsubscribe.scopeWorksElsewhereDone" : "mail.unsubscribe.scopeWorksElsewhere";
}

// Where the link takes effect and where it does not; names of workspaces and people stay in the app's settings.
function scopeHtml(plan: UnsubscribePlan, lang: string, done: boolean): string {
  const lines: string[] = [];
  const works = plan.entries.some(isWorking);
  const locked = plan.entries.filter((entry) => !isWorking(entry));
  const lockedHere = isLockedHere(plan);
  const lockedElsewhere = locked.some((entry) => entry.tenantId !== plan.linkTenantId);
  // Separate "elsewhere it stops" and "elsewhere it keeps coming" sentences would contradict each other.
  const mixedElsewhere = lockedHere && works && lockedElsewhere;
  // The mail's own workspace comes first, so "these emails stop" never sits right above "they keep coming".
  if (lockedHere) lines.push(mailT(lang, "mail.unsubscribe.scopeLockedHere"));
  if (works) {
    lines.push(mailT(lang, worksSentenceKey({ lockedHere, mixedElsewhere, done })));
    const restKey = otherWaysKey(plan);
    if (restKey !== null) lines.push(mailT(lang, restKey));
  }
  if (lockedElsewhere && !mixedElsewhere) {
    lines.push(mailT(lang, "mail.unsubscribe.scopeLocked"));
  }
  if (!done && plan.maskedAddress !== null && works) {
    lines.push(mailT(lang, "mail.unsubscribe.scopeAddress", { address: plan.maskedAddress }));
  }
  return lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n");
}

function confirmText(state: UnsubscribePageState & { kind: "confirm" }, lang: string): PageText {
  const { plan, maskedAddress, changeLink } = state;
  if (plan !== undefined && !plan.entries.some(isWorking)) return lockedText(plan, lang);
  const keepUrl = `${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(state.token)}&keep=1`;
  const paragraph = (key: string, params?: Record<string, string>): string =>
    `<p>${escapeHtml(mailT(lang, key, params))}</p>`;
  const aboutHtml =
    plan === undefined
      ? [
          paragraph("mail.unsubscribe.confirmQuestion"),
          maskedAddress === undefined
            ? ""
            : paragraph("mail.unsubscribe.forAddress", { address: maskedAddress }),
        ].join("")
      : scopeHtml(plan, lang, false);
  const buttonKey =
    plan === undefined ? "mail.unsubscribe.confirmButton" : "mail.unsubscribe.topicButton";
  return {
    title:
      plan === undefined
        ? mailT(lang, "mail.unsubscribe.confirmTitle")
        : mailT(lang, "mail.unsubscribe.topicTitle", { topic: plan.topic }),
    bodyHtml: `${aboutHtml}
<div class="actions">
${tokenForm(DELIVERY_UNSUBSCRIBE_PATH, state.token, mailT(lang, buttonKey), "button")}
<a class="button secondary" href="${escapeHtmlAttr(keepUrl)}">${escapeHtml(mailT(lang, "mail.unsubscribe.keepButton"))}</a>
</div>
<p class="hint">${escapeHtml(mailT(lang, "mail.unsubscribe.confirmWhy"))}</p>${
      changeLink === undefined
        ? ""
        : // Not linkHtml: the app configures a path on this host, not an absolute URL.
          `\n<p><a href="${escapeHtmlAttr(changeLink.url)}">${escapeHtml(changeLink.label)}</a></p>`
    }`,
  };
}

function lockedText(plan: UnsubscribePlan, lang: string): PageText {
  // A plan without tenants means a notification nobody can switch off.
  const messageKey =
    plan.entries.length === 0
      ? "mail.unsubscribe.alwaysOnMessage"
      : "mail.unsubscribe.lockedMessage";
  return {
    title: mailT(lang, "mail.unsubscribe.lockedTitle"),
    bodyHtml: `<p>${escapeHtml(mailT(lang, messageKey))}</p>`,
  };
}

function doneText(state: UnsubscribePageState & { kind: "unsubscribed" }, lang: string): PageText {
  const scope = state.plan === undefined ? "" : `\n${scopeHtml(state.plan, lang, true)}`;
  // The topic page stays short: its button already says what comes back.
  const undoHint =
    state.plan === undefined && state.subscribeAgain !== true
      ? `\n<p class="hint">${escapeHtml(mailT(lang, "mail.unsubscribe.undoHint"))}</p>`
      : "";
  const undoKey = state.subscribeAgain
    ? "mail.unsubscribe.resubscribeLink"
    : state.undoMode === undefined
      ? "mail.unsubscribe.undoButton"
      : UNDO_BUTTON_KEY[state.undoMode];
  const undo =
    state.resubscribeToken === undefined
      ? ""
      : `${undoHint}
${tokenForm(DELIVERY_RESUBSCRIBE_PATH, state.resubscribeToken, mailT(lang, undoKey), "button secondary")}`;
  // The topic page carries the name of the topic; the message is then the per-tenant sentence.
  if (state.plan !== undefined) {
    const titleKey = isLockedHere(state.plan)
      ? "mail.unsubscribe.topicDoneElsewhereTitle"
      : "mail.unsubscribe.topicDoneTitle";
    return {
      title: mailT(lang, titleKey, { topic: state.plan.topic }),
      bodyHtml: `${scope.trimStart()}${undo}`,
    };
  }
  // Not linkHtml: the app configures a path on this host, not an absolute URL.
  const again =
    state.resubscribeUrl === undefined
      ? ""
      : `\n<div class="actions"><a class="button secondary" href="${escapeHtmlAttr(state.resubscribeUrl)}">${escapeHtml(mailT(lang, "mail.unsubscribe.resubscribeLink"))}</a></div>`;
  return {
    title: mailT(lang, "mail.unsubscribe.doneTitle"),
    bodyHtml: `<p>${escapeHtml(mailT(lang, "mail.unsubscribe.doneMessage"))}</p>${scope}${undo}${again}`,
  };
}

function pageText(state: UnsubscribePageState, lang: string): PageText {
  const paragraph = (key: string): string => `<p>${escapeHtml(mailT(lang, key))}</p>`;
  switch (state.kind) {
    case "confirm":
      return confirmText(state, lang);
    case "unsubscribed":
      return doneText(state, lang);
    case "locked":
      return lockedText(state.plan, lang);
    case "kept":
      return {
        title: mailT(lang, "mail.unsubscribe.keptTitle"),
        bodyHtml: paragraph("mail.unsubscribe.keptMessage"),
      };
    case "resubscribed":
      return {
        title: mailT(lang, "mail.unsubscribe.resubscribedTitle"),
        bodyHtml: paragraph("mail.unsubscribe.resubscribedMessage"),
      };
    case "failed":
      return {
        title: mailT(lang, "mail.unsubscribe.failedTitle"),
        bodyHtml: `${paragraph("mail.unsubscribe.failed")}${
          state.resubscribeToken === undefined
            ? ""
            : `\n${tokenForm(DELIVERY_RESUBSCRIBE_PATH, state.resubscribeToken, mailT(lang, state.undoMode === undefined ? "mail.unsubscribe.undoButton" : UNDO_BUTTON_KEY[state.undoMode]), "button secondary")}`
        }`,
      };
    case "resubscribeLimitReached":
      return {
        title: mailT(lang, "mail.unsubscribe.failedTitle"),
        bodyHtml: paragraph("mail.unsubscribe.resubscribeLimitReached"),
      };
    case "invalid":
      return {
        title: mailT(lang, "mail.unsubscribe.invalidTitle"),
        bodyHtml: paragraph("mail.unsubscribe.invalidMessage"),
      };
  }
}

export type RenderedUnsubscribePage = {
  readonly html: string;
  readonly contentSecurityPolicy: string;
};

// The page loads nothing but its own style block, the same-origin font and, with
// branding, the tenant's https logo. Forms only post back to the same origin.
function contentSecurityPolicy(style: string, chrome: MailChrome | null | undefined): string {
  const styleHash = createHash("sha256").update(style).digest("base64");
  const logoOrigin = httpsOrigin(chrome?.logoUrl);
  return [
    "default-src 'none'",
    `style-src 'sha256-${styleHash}'`,
    "font-src 'self'",
    `img-src 'self' data:${logoOrigin === undefined ? "" : ` ${logoOrigin}`}`,
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function renderUnsubscribePage(input: UnsubscribePageInput): RenderedUnsubscribePage {
  const { state, locale, chrome } = input;
  const { title, bodyHtml } = pageText(state, locale);
  const style = pageStyle(accentOf(chrome));
  const branded = chrome !== null && chrome !== undefined;
  // html-ok: static CSS whose only variable is the hex-validated accent; escaping would break its quotes and the CSP hash.
  const styleBlockHtml = `<style>${style}</style>`;
  const html = `<!doctype html>
<html lang="${escapeHtmlAttr(locale)}">
<head>
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
${styleBlockHtml}
</head>
<body>
<main class="page">
<div class="card">
<div class="accent"></div>
${branded ? brandRowHtml(chrome) : ""}
<div class="content">
<h1>${escapeHtml(title)}</h1>
${bodyHtml}
</div>
${branded ? bandHtml(chrome) : ""}
</div>
${branded ? footerHtml(chrome) : ""}
</main>
</body>
</html>`;
  return { html, contentSecurityPolicy: contentSecurityPolicy(style, chrome) };
}
