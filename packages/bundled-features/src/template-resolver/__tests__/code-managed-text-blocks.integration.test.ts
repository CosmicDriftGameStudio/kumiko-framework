import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createTemplateResolverFeature } from "../feature.ts";
import { templateResourceEntity } from "../table.ts";
import { TemplateResolverHandlers, TemplateResolverQueries } from "../web/qualified-names.ts";

const MANAGED_SLUG = "imprint";
const FREE_SLUG = "welcome";

let stack: TestStack;

function setBlock(slug: string, content: string, extra: Record<string, unknown> = {}) {
  return {
    slug,
    locale: "de",
    title: slug,
    content,
    contentFormat: "markdown" as const,
    ...extra,
  };
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createTemplateResolverFeature({ codeManagedTextBlocks: [MANAGED_SLUG] })],
  });
  await unsafeCreateEntityTable(stack.db, templateResourceEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

describe("codeManagedTextBlocks", () => {
  test("set refuses a listed slug on the system tenant, even for a SystemAdmin, and writes nothing", async () => {
    const err = await stack.http.writeErr(
      TemplateResolverHandlers.set,
      setBlock(MANAGED_SLUG, "edited", { tenantIdOverride: SYSTEM_TENANT_ID }),
      TestUsers.systemAdmin,
    );
    expectErrorIncludes(err, "text_block_code_managed");
    const read = await stack.http.queryOk<{ content: string } | null>(
      TemplateResolverQueries.bySlug,
      { slug: MANAGED_SLUG, locale: "de", tenantIdOverride: SYSTEM_TENANT_ID },
      TestUsers.systemAdmin,
    );
    expect(read).toBeNull();
  });

  test("an unlisted slug is written and reported as not code managed", async () => {
    await stack.http.writeOk(
      TemplateResolverHandlers.set,
      setBlock(FREE_SLUG, "hello", { tenantIdOverride: SYSTEM_TENANT_ID }),
      TestUsers.systemAdmin,
    );
    const read = await stack.http.queryOk<{ codeManaged: boolean }>(
      TemplateResolverQueries.bySlug,
      { slug: FREE_SLUG, locale: "de", tenantIdOverride: SYSTEM_TENANT_ID },
      TestUsers.systemAdmin,
    );
    expect(read.codeManaged).toBe(false);
  });

  test("the listed slug on the own tenant stays writable", async () => {
    await stack.http.writeOk(
      TemplateResolverHandlers.set,
      setBlock(MANAGED_SLUG, "own copy"),
      TestUsers.systemAdmin,
    );
  });
});
