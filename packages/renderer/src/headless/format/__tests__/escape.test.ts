import { describe, expect, test } from "bun:test";
import {
  escapeHtml,
  escapeHtmlAttr,
  escapeXml,
  isHttpOrSameOriginFileUrl,
  isHttpOrSameOriginUrl,
  isSafeHref,
} from "../escape.ts";

describe("isHttpOrSameOriginUrl", () => {
  test.each(["http://cdn.example.com/a.png", "https://cdn.example.com/a.png", "/api/files/link/x"])(
    "accepts %s",
    (value) => {
      expect(isHttpOrSameOriginUrl(value)).toBe(true);
    },
  );

  test.each([
    "//evil.test/x",
    "/\\evil.test",
    "/\\/evil.com",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "api/relative",
    "",
  ])("rejects %s", (value) => {
    expect(isHttpOrSameOriginUrl(value)).toBe(false);
  });

  test("rejects a non-string", () => {
    expect(isHttpOrSameOriginUrl(undefined)).toBe(false);
  });
});

describe("isHttpOrSameOriginFileUrl", () => {
  test.each(["https://cdn.example.com/a.png", "/api/files/link/x", "/api/files/abc?v=2"])(
    "accepts %s",
    (value) => {
      expect(isHttpOrSameOriginFileUrl(value, undefined)).toBe(true);
    },
  );

  test.each([
    "/api/auth/logout",
    "/api/files/../auth/logout",
    "/api/files/%2e%2e/auth/logout",
    "/api/filesystem",
    "//evil.test/api/files/x",
    "/\\evil.test/api/files/x",
    "javascript:alert(1)",
  ])("rejects %s", (value) => {
    expect(isHttpOrSameOriginFileUrl(value, undefined)).toBe(false);
  });

  test("holds an absolute url on the app origin to the file routes", () => {
    const origin = "https://app.example.com";
    expect(isHttpOrSameOriginFileUrl(`${origin}/api/files/1`, origin)).toBe(true);
    expect(isHttpOrSameOriginFileUrl("/api/files/1", origin)).toBe(true);
    expect(isHttpOrSameOriginFileUrl("https://cdn.example.com/api/admin/x", origin)).toBe(true);
    expect(isHttpOrSameOriginFileUrl(`${origin}/api/admin/x`, origin)).toBe(false);
    expect(isHttpOrSameOriginFileUrl(`${origin}/api/files/../admin/x`, origin)).toBe(false);
    expect(isHttpOrSameOriginFileUrl("/\\evil.com", origin)).toBe(false);
    expect(isHttpOrSameOriginFileUrl("//evil.com", origin)).toBe(false);
  });

  test("rejects a non-string", () => {
    expect(isHttpOrSameOriginFileUrl(undefined, undefined)).toBe(false);
  });
});

describe("escapeHtml", () => {
  test('escapes & < > "', () => {
    expect(escapeHtml(`& < > "`)).toBe("&amp; &lt; &gt; &quot;");
  });

  test("does not escape '", () => {
    expect(escapeHtml("it's")).toBe("it's");
  });

  test("plain text passes through", () => {
    expect(escapeHtml("Hello, World!")).toBe("Hello, World!");
  });

  test("empty string", () => {
    expect(escapeHtml("")).toBe("");
  });

  test("multiple occurrences", () => {
    expect(escapeHtml(`<div class="foo">&bar</div>`)).toBe(
      "&lt;div class=&quot;foo&quot;&gt;&amp;bar&lt;/div&gt;",
    );
  });

  test("no double-escape", () => {
    const escaped = escapeHtml(`& < > "`);
    expect(escapeHtml(escaped)).toBe("&amp;amp; &amp;lt; &amp;gt; &amp;quot;");
  });
});

describe("escapeHtmlAttr", () => {
  test('escapes & " < > with priority on & and "', () => {
    expect(escapeHtmlAttr(`& " < >`)).toBe("&amp; &quot; &lt; &gt;");
  });

  test("escapes ' so single-quoted attributes cannot break out", () => {
    expect(escapeHtmlAttr("it's")).toBe("it&#39;s");
  });

  test("plain attribute value passes through", () => {
    expect(escapeHtmlAttr("https://example.com?a=1&b=2")).toBe("https://example.com?a=1&amp;b=2");
  });

  test("empty string", () => {
    expect(escapeHtmlAttr("")).toBe("");
  });

  test("no double-escape", () => {
    const escaped = escapeHtmlAttr(`& " < >`);
    expect(escapeHtmlAttr(escaped)).toBe("&amp;amp; &amp;quot; &amp;lt; &amp;gt;");
  });
});

describe("escapeXml", () => {
  test("escapes & < > \" '", () => {
    expect(escapeXml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &apos;");
  });

  test("plain text passes through", () => {
    expect(escapeXml("Hello, World!")).toBe("Hello, World!");
  });

  test("empty string", () => {
    expect(escapeXml("")).toBe("");
  });

  test("multiple occurrences", () => {
    expect(escapeXml(`<element attr="value">it's & stuff</element>`)).toBe(
      "&lt;element attr=&quot;value&quot;&gt;it&apos;s &amp; stuff&lt;/element&gt;",
    );
  });

  test("no double-escape", () => {
    const escaped = escapeXml(`& < > " '`);
    expect(escapeXml(escaped)).toBe("&amp;amp; &amp;lt; &amp;gt; &amp;quot; &amp;apos;");
  });
});

describe("isSafeHref tel links", () => {
  test("lets a plain phone number through", () => {
    expect(isSafeHref("tel:+493012345")).toBe(true);
    expect(isSafeHref("tel:030 (123) 45-6.7/8")).toBe(true);
  });

  test("blocks USSD codes and anything with letters", () => {
    expect(isSafeHref("tel:*#06#")).toBe(false);
    expect(isSafeHref("tel:javascript")).toBe(false);
    expect(isSafeHref("TEL:+49;ext=1")).toBe(false);
  });

  test("still blocks script and data schemes", () => {
    expect(isSafeHref("javascript:alert(1)")).toBe(false);
    expect(isSafeHref("mailto:a@b.de")).toBe(true);
  });
});
