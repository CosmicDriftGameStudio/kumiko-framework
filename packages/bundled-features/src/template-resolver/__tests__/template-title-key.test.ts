import { describe, expect, test } from "bun:test";
import {
  templateTitleFallback,
  templateTitleKey,
  templateTitleSource,
} from "../web/template-title-key.ts";

const SLUG = "publicstatus:notify:status-maintenance-update";

describe("templateTitleKey", () => {
  test("a mail without a stored title is named by its notification label", () => {
    const row = { title: SLUG, slug: SLUG, kind: "mail" };
    expect(templateTitleKey(row)).toBe("publicstatus:notify.status-maintenance-update.label");
    expect(templateTitleSource(row)?.fallback).toBe("status-maintenance-update");
    expect(templateTitleFallback(row)).toBe("status-maintenance-update");
  });

  test("a stored title is the key itself, plain text included", () => {
    expect(templateTitleKey({ title: "Rechnung", slug: SLUG, kind: "mail" })).toBe("Rechnung");
  });

  test("a slug that names no notification stays the slug", () => {
    expect(templateTitleKey({ title: "invoice", slug: "invoice", kind: "document-pdf" })).toBe(
      "invoice",
    );
    expect(templateTitleKey({ title: SLUG, slug: SLUG, kind: "document-pdf" })).toBe(SLUG);
  });
});
