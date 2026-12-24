import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { stubQuery, stubWrite } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

export type Loose = Record<string, unknown>;

// The one cast for all screens: many cases are deliberately invalid shapes, because the boot
// validator is also the net for JS and agent-written features.
export const screenFrom = (screen: Loose) => screen as unknown as ScreenDefinition;

export const customScreen = (id: string) =>
  ({ id, type: "custom", renderer: { react: "stub" } }) as const;

/** A feature that only has the custom screen `id`. */
export const customScreenFeature = (feature: string, id: string) =>
  defineFeature(feature, (r) => {
    r.screen(customScreen(id));
  });

export function registerWrites(r: FeatureRegistrar, ...names: string[]): void {
  for (const name of names) r.writeHandler(stubWrite(name, { schema: z.looseObject({}) }));
}

export function registerQueries(r: FeatureRegistrar, ...names: string[]): void {
  for (const name of names) r.queryHandler(stubQuery(name));
}

/** Query output: one record with these text fields. */
export const recordOf = (...fields: string[]) =>
  z.object(Object.fromEntries(fields.map((field) => [field, z.string()])));

/** Query output: a page of such records. */
export const rowsOf = (...fields: string[]) =>
  z.object({ rows: z.array(recordOf(...fields)), nextCursor: z.string().nullable() });
