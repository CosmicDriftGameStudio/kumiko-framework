import { escapeHtml, isSafeHref } from "@cosmicdrift/kumiko-renderer/headless";
import { Marked } from "marked";

// Shared, hardened Markdown→HTML core for server-rendered public
// pages (legal-pages, managed-pages). Assumption: untrusted tenant authors.
// Raw HTML tokens are escaped as text (no <script>/<img onerror>-
// passthrough), and link/image hrefs are restricted to http(s)/mailto/relative
// (no javascript:/data:). Markdown structure (headings, lists, links,
// code) remains intact—this neutralizes XSS vectors without a sanitizer
// dependency. Defense in depth complements `securePageHeaders` (`script-src
// 'none'`). GFM and breaks are disabled by default—structured pages do not
// need tables/strikethrough/task lists; callers that do opt in with `gfm`.

export type RenderSafeMarkdownOptions = {
  readonly gfm?: boolean;
  // Runs before the safety check, so a rewritten href is still validated.
  readonly rewriteHref?: (href: string) => string;
};

function createSafeRenderer(options: RenderSafeMarkdownOptions): Marked {
  const renderer = new Marked({ gfm: options.gfm === true, breaks: false });
  renderer.use({
    walkTokens(token) {
      if (token.type !== "link" && token.type !== "image") return;
      if (options.rewriteHref) token.href = options.rewriteHref(token.href);
      if (!isSafeHref(token.href)) token.href = "#";
    },
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
    },
  });
  return renderer;
}

const defaultRenderer = createSafeRenderer({});
const gfmRenderer = createSafeRenderer({ gfm: true });

function parseWith(renderer: Marked, markdown: string): string {
  // @cast-boundary third-party-type-gap marked.parse return type is `string | Promise<string>`;
  // `{ async: false }` guarantees synchronous output (string)—the cast only fixes the API contract.
  return renderer.parse(markdown, { async: false }) as string;
}

export function createSafeMarkdownRenderer(
  options: RenderSafeMarkdownOptions,
): (markdown: string) => string {
  const renderer = createSafeRenderer(options);
  return (markdown) => parseWith(renderer, markdown);
}

export function renderSafeMarkdown(markdown: string, options?: RenderSafeMarkdownOptions): string {
  const renderer =
    options?.rewriteHref !== undefined
      ? createSafeRenderer(options)
      : options?.gfm === true
        ? gfmRenderer
        : defaultRenderer;
  return parseWith(renderer, markdown);
}
