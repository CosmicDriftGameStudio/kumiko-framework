// How a request sets ctx.locale. Over HTTP, because the locale travels from the headers to the
// handler in an AsyncLocalStorage that a dispatcher without HTTP never fills.

import { describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import { LOCALE_HEADER_NAME } from "../api-constants.ts";
import { type ApiCall, dispatch, okBody } from "./api-stage.ts";

const feature = defineFeature("locale", (r) => {
  const read = probeWriteHandler("read", z.object({}), async (ctx) => ctx.locale, ["User"]);
  r.writeHandler(read);
});

const { user } = TestUsers;
const userWithLocale = (locale: string) => createTestUser({ ...user, locale });

async function localeOf(stack: TestStack, call: ApiCall): Promise<unknown> {
  return okBody(await dispatch(stack, "write", "locale:write:read", {}, call));
}

describe("an app without defaultLocale", () => {
  const stack = setupTestStackForSuite(() => ({ features: [feature] }));

  test.each([
    ["X-Locale", { [LOCALE_HEADER_NAME]: "de-AT" }, "de-AT"],
    ["Accept-Language", { "accept-language": "fr-FR,fr;q=0.9,en;q=0.8" }, "fr-FR"],
    ["en for an Accept-Language without a valid tag", { "accept-language": "*, ;q=0.1" }, "en"],
    ["en for a forged X-Locale", { [LOCALE_HEADER_NAME]: "<script>alert(1)</script>" }, "en"],
    [
      "Accept-Language when X-Locale is invalid",
      {
        [LOCALE_HEADER_NAME]: "not-a-real-locale-tag-way-too-long-to-be-valid",
        "accept-language": "es-ES",
      },
      "es-ES",
    ],
  ])("uses %s", async (_source, headers, locale) => {
    expect(await localeOf(stack, { as: user, headers })).toMatchObject({ data: locale });
  });
});

describe("an app with defaultLocale ja", () => {
  const stack = setupTestStackForSuite(() => ({ features: [feature], defaultLocale: "ja" }));
  const FRENCH = { [LOCALE_HEADER_NAME]: "fr-FR" };

  test.each([
    ["ja without any other sign", user, {}, "ja"],
    ["the locale of the user", userWithLocale("de-DE"), {}, "de-DE"],
    ["X-Locale before the locale of the user", userWithLocale("de-DE"), FRENCH, "fr-FR"],
    ["ja for a forged locale of the user", userWithLocale("<script>x</script>"), {}, "ja"],
  ])("uses %s", async (_source, as, headers, locale) => {
    expect(await localeOf(stack, { as, headers })).toMatchObject({ data: locale });
  });
});
