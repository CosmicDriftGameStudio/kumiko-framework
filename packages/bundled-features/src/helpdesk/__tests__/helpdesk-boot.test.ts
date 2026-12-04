import { describe, expect, test } from "bun:test";
import {
  FILE_STORAGE_PROVIDER_BOOT_SENTINEL,
  FILE_STORAGE_PROVIDER_ENV,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { createHandbookKnowledgeFeature } from "../../handbook-knowledge/feature.ts";
import { createUserDataRightsDefaultsFeature } from "../../user-data-rights-defaults/feature.ts";
import { helpdeskStackFeatures } from "./helpdesk-test-stack.ts";

const handbookPages = {
  defaultLocale: "en",
  locales: {
    en: [
      {
        id: "report-a-problem",
        kind: "process",
        title: "Report a problem",
        questions: ["How do I report a problem?"],
        screens: [],
        bodyMd: "Open the report screen.",
      },
    ],
  },
};

describe("helpdesk boot validation", () => {
  test("the full helpdesk composition with handbook knowledge passes validateBoot", () => {
    const features = [
      ...helpdeskStackFeatures({ tierEngine: false, telegramOrigin: "http://127.0.0.1:1" }),
      createUserDataRightsDefaultsFeature(),
      createHandbookKnowledgeFeature({
        pages: handbookPages,
        access: { roles: ["User"] },
        reportScreen: "helpdesk:screen:report",
        exampleSearches: [],
      }),
    ];
    expect(() =>
      validateBoot(features, {
        env: { [FILE_STORAGE_PROVIDER_ENV]: FILE_STORAGE_PROVIDER_BOOT_SENTINEL },
      }),
    ).not.toThrow();
  });
});
