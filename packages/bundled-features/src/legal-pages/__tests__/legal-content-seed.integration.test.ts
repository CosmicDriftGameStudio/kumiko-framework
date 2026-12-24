import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  TEXT_BLOCK_KIND,
  type TemplateResourceRow,
  templateResourcesTable,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createLegalPagesLayout } from "../layout.ts";
import { type LegalContentBlock, legalContentSeed } from "../seed.ts";
import { LEGAL_TERMS_ROUTES, legalPagePath } from "../web/constants.ts";
import { legalSuite } from "./legal-stage.ts";

const FIXTURE_PATH = join(import.meta.dir, "fixtures", "legal-content.json");
const NOT_A_BLOCK_LIST = join(import.meta.dir, "..", "..", "..", "package.json");

const { stack, page } = legalSuite({
  terms: true,
  wrapLayout: createLegalPagesLayout({
    siteName: "Test <App>",
    css: ".prose{max-width:40rem}",
    headerHtml: (lang, alternates) =>
      `<header data-lang="${lang}">nav</header><nav>${Object.entries(alternates ?? {})
        .map(([locale, path]) => `<a hreflang="${locale}" href="${path}">${locale}</a>`)
        .join("")}</nav>`,
    contentClass: "prose",
  }),
});

const seedContent = (...options: Parameters<typeof legalContentSeed>) =>
  legalContentSeed(...options)({ db: stack.db });

const englishBlock = (slug: string, content: string): LegalContentBlock => ({
  slug,
  locale: "en",
  title: slug,
  content,
});

const storedBlock = (slug: string) =>
  fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, {
    tenantId: SYSTEM_TENANT_ID,
    slug,
    kind: TEXT_BLOCK_KIND,
    locale: "en",
  });

test("serves the seeded German terms inside the app layout, linked to the other language", async () => {
  await seedContent({ path: FIXTURE_PATH });
  const { status, html } = await page("/legal/nutzungsbedingungen");
  expect(status).toBe(200);
  expect(html).toContain("<title>Nutzungsbedingungen · Test &lt;App&gt;</title>");
  expect(html).toContain('<header data-lang="de">nav</header>');
  expect(html).toContain('<main data-tenant-content class="prose">');
  expect(html).toContain("<strong>Testanwendung</strong>");
  expect(html).toContain(
    '<a hreflang="de" href="/legal/nutzungsbedingungen">de</a><a hreflang="en" href="/legal/terms">en</a>',
  );
});

test("seeding changed blocks again updates the served English terms", async () => {
  await seedContent({ path: FIXTURE_PATH });
  const { status, html } = await page("/legal/terms");
  expect(status).toBe(200);
  expect(html).toContain('lang="en"');
  expect(html).toContain("<strong>test application</strong>");

  await seedContent({ blocks: [englishBlock("terms", "Revised terms.")] });
  const revised = await page("/legal/terms");
  expect(revised.html).toContain("Revised terms.");
  expect(revised.html).not.toContain("test application");
});

test("legalPagePath maps slug and locale to the served path", () => {
  expect(legalPagePath(LEGAL_TERMS_ROUTES, "terms", "de")).toBe("/legal/nutzungsbedingungen");
  expect(legalPagePath(LEGAL_TERMS_ROUTES, "terms", "es")).toBeUndefined();
});

test("a seed file that is not a block list fails loudly", async () => {
  await expect(seedContent({ path: NOT_A_BLOCK_LIST })).rejects.toThrow("is not a list of");
});

test("a folder is set, an identical second run changes nothing, a later run keeps it", async () => {
  const blocks = [englishBlock("terms", "Terms text."), englishBlock("privacy", "Privacy text.")];
  await seedContent({ blocks }, { folder: "legal" });
  const first = await storedBlock("terms");
  expect(first?.folder).toBe("legal");

  await seedContent({ blocks }, { folder: "legal" });
  expect((await storedBlock("terms"))?.version).toBe(first?.version ?? -1);

  await seedContent({
    blocks: blocks.map((block) => ({ ...block, content: `${block.content} Revised.` })),
  });
  expect(await storedBlock("terms")).toMatchObject({
    content: "Terms text. Revised.",
    folder: "legal",
  });
  expect((await storedBlock("privacy"))?.folder).toBe("legal");
});

test("a block created without a folder stays at the root", async () => {
  await seedContent({ blocks: [englishBlock("imprint", "Imprint text.")] });
  expect((await storedBlock("imprint"))?.folder).toBeNull();
});
