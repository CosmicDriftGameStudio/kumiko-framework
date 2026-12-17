import type {
  MailFooterNote,
  RendererContext,
} from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { escapeHtml, escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { webHost } from "../shared/index.ts";
import { mailChromeText } from "./mail-strings.ts";

/** Without a label the imprint and privacy links use the framework's text in the mail locale. */
export type MailFooterLink = { readonly label?: string; readonly url: string };

export type MailFooter = {
  readonly text?: string;
  readonly imprint?: MailFooterLink;
  readonly privacy?: MailFooterLink;
};

export type MailFooterResolver = (input: {
  readonly locale: string;
  readonly ctx: RendererContext;
}) => MailFooter | null | Promise<MailFooter | null>;

const SAFE_FOOTER_URL = /^(https?:|mailto:)/i;
const BAND_LINK_COLOR = "#4A515E";

type LabeledLink = { readonly label: string; readonly url: string };

function linkHtml(link: LabeledLink, color = "#888"): string | null {
  const url = link.url.trim();
  if (!SAFE_FOOTER_URL.test(url) || link.label.trim() === "") return null;
  return `<a href="${escapeHtmlAttr(url)}" style="color:${escapeHtmlAttr(color)}">${escapeHtml(link.label)}</a>`;
}

// The link that unsubscribes, named after the topic when the mail carries a note. A note without
// topicLink (locked team default) shows none.
function unsubscribeLinkOf(
  input: { readonly unsubscribeUrl: string; readonly locale: string },
  note: MailFooterNote | undefined,
): LabeledLink | null {
  if (note === undefined) {
    return {
      label: mailChromeText(input.locale, "mail.footer.unsubscribe"),
      url: input.unsubscribeUrl,
    };
  }
  return note.topicLink === undefined ? null : { label: note.topicLink, url: input.unsubscribeUrl };
}

// Reason first, then the settings link and the topic link: one block for the card or the footer.
function noteHtml(
  note: MailFooterNote,
  unsubscribe: LabeledLink | null,
  color?: string,
): { readonly reasonHtml: string; readonly links: readonly string[] } {
  const links = [note.settings, unsubscribe ?? undefined]
    .map((link) => (link === undefined ? null : linkHtml(link, color)))
    .filter((html) => html !== null);
  return { reasonHtml: escapeHtml(note.reason), links };
}

// The card's own footer line: the tenant's site and the unsubscribe link.
export function buildMailBandLinksHtml(input: {
  readonly siteUrl: string | undefined;
  readonly unsubscribeUrl: string;
  readonly locale: string;
  readonly layoutLinksUnsubscribe: boolean;
  readonly note?: MailFooterNote | undefined;
}): string {
  if (input.note !== undefined) {
    const { reasonHtml, links } = noteHtml(
      input.note,
      input.unsubscribeUrl === "" || input.layoutLinksUnsubscribe
        ? null
        : unsubscribeLinkOf(input, input.note),
      BAND_LINK_COLOR,
    );
    return [reasonHtml, ...(links.length === 0 ? [] : [links.join(" · ")])].join("<br>");
  }
  const host = input.siteUrl === undefined ? null : webHost(input.siteUrl);
  const links = [
    host === null || input.siteUrl === undefined
      ? null
      : linkHtml({ label: host, url: input.siteUrl }, BAND_LINK_COLOR),
    input.unsubscribeUrl === "" || input.layoutLinksUnsubscribe
      ? null
      : linkHtml(
          {
            label: mailChromeText(input.locale, "mail.footer.unsubscribe"),
            url: input.unsubscribeUrl,
          },
          BAND_LINK_COLOR,
        ),
  ];
  return links.filter((link) => link !== null).join(" · ");
}

export function resolvedFooterLink(
  link: MailFooterLink | undefined,
  fallbackLabel: string,
): LabeledLink | undefined {
  if (link === undefined) return undefined;
  const url = link.url.trim();
  const label = (link.label ?? fallbackLabel).trim();
  return SAFE_FOOTER_URL.test(url) && label !== "" ? { label, url } : undefined;
}

export function safeFooterUrl(link: MailFooterLink | undefined): string {
  return link !== undefined && SAFE_FOOTER_URL.test(link.url.trim()) ? link.url.trim() : "";
}

type FooterInput = {
  readonly footer: MailFooter | null;
  readonly unsubscribeUrl: string;
  readonly locale: string;
  readonly layoutLinksImprint: boolean;
  readonly layoutLinksUnsubscribe: boolean;
  readonly note?: MailFooterNote | undefined;
};

function legalLinks(input: FooterInput): string[] {
  const { footer, locale } = input;
  const candidates = [
    footer?.imprint !== undefined && !input.layoutLinksImprint
      ? {
          label: footer.imprint.label ?? mailChromeText(locale, "mail.footer.imprint"),
          url: footer.imprint.url,
        }
      : null,
    footer?.privacy === undefined
      ? null
      : {
          label: footer.privacy.label ?? mailChromeText(locale, "mail.footer.privacy"),
          url: footer.privacy.url,
        },
  ];
  return candidates.flatMap((link) => {
    const html = link === null ? null : linkHtml(link);
    return html === null ? [] : [html];
  });
}

// With a note the reason names the unsubscribe link itself, so the plain one is left out.
function plainUnsubscribeLinks(input: FooterInput): string[] {
  if (input.note !== undefined || input.unsubscribeUrl === "" || input.layoutLinksUnsubscribe) {
    return [];
  }
  const html = linkHtml({
    label: mailChromeText(input.locale, "mail.footer.unsubscribe"),
    url: input.unsubscribeUrl,
  });
  return html === null ? [] : [html];
}

function reasonOf(input: FooterInput) {
  if (input.note === undefined) return null;
  const unsubscribe =
    input.unsubscribeUrl === "" || input.layoutLinksUnsubscribe
      ? null
      : unsubscribeLinkOf(input, input.note);
  return noteHtml(input.note, unsubscribe);
}

// Built in code with every value escaped, so it can go into the layout as raw
// HTML. Links the layout regions already carry are left out to avoid doubling them.
export function buildMailFooterHtml(input: FooterInput): string {
  const reason = reasonOf(input);
  const links = [...(reason?.links ?? []), ...legalLinks(input), ...plainUnsubscribeLinks(input)];
  const text = input.footer?.text?.trim() ?? "";
  const lines = [
    ...(reason === null ? [] : [reason.reasonHtml]),
    ...(text === "" ? [] : [escapeHtml(text)]),
    ...(links.length === 0 ? [] : [links.join(" · ")]),
  ];
  return lines.join("<br>");
}

export function layoutLinksToPlaceholder(layoutHtml: string, name: string): boolean {
  return new RegExp(`<a\\b[^>]*href="\\{\\{\\s*${name}\\s*\\}\\}"[^>]*>\\s*[^<\\s]`).test(
    layoutHtml,
  );
}
