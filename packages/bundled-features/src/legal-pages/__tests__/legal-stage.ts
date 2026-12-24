import {
  createTemplateResolverApi,
  createTemplateResolverFeature,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedTextBlock } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { createLegalPagesFeature } from "../feature.ts";

export type LegalPagesOptions = NonNullable<Parameters<typeof createLegalPagesFeature>[0]>;

/** The legal pages for visitors without a login. Every test starts without any text. */
export function legalSuite(
  options: LegalPagesOptions = {},
  anonymousAccess: TestStackOptions["anonymousAccess"] = { defaultTenantId: SYSTEM_TENANT_ID },
) {
  const stack = setupTestStackForSuite(() => ({
    features: [createTemplateResolverFeature(), createLegalPagesFeature(options)],
    anonymousAccess,
    extraContext: ({ db, registry }) => ({
      templateResolver: createTemplateResolverApi(db, registry),
    }),
  }));
  emptyStackBeforeEachTest(stack);

  return {
    stack,
    seed: (
      slug: string,
      locale: string,
      title: string,
      content: string | null,
      tenantId = SYSTEM_TENANT_ID,
    ) => seedTextBlock(stack.db, { tenantId, slug, locale, title, content, ifExists: "update" }),
    async page(path: string, init?: RequestInit) {
      const response = await stack.app.request(path, init);
      const { status, headers } = response;
      return { status, header: (name: string) => headers.get(name), html: await response.text() };
    },
  };
}
