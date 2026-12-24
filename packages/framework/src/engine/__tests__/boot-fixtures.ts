import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import type {
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { BootValidationError, type BootViolation } from "../boot-validator/boot-rule.ts";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import { plaintextText } from "./plaintext-fields.ts";

const OPEN_TO_TEST_USERS: AccessRule = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
};

export function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

type FeatureSetup = Parameters<typeof defineFeature>[1];

/** Defines feature `name` and returns its boot as a thunk: `expect(booting("app", (r) => …)).toThrow(…)`. */
export function booting(name: string, setup: FeatureSetup): () => void {
  return () => validateBoot([defineFeature(name, setup)]);
}

/** Like `booting`, but nothing is filled in: translations, sort orders and row navigation are checked. */
export function rawBooting(name: string, setup: FeatureSetup): () => void {
  return () => validateBootRaw([defineFeature(name, setup)]);
}

/** What `boot` reports; empty when it boots. */
export function violationsOf(boot: () => void): readonly BootViolation[] {
  try {
    boot();
  } catch (error) {
    if (error instanceof BootValidationError) return error.violations;
    throw error;
  }
  return [];
}

export function ruleIdsOf(boot: () => void): readonly string[] {
  return violationsOf(boot).map((violation) => violation.ruleId);
}

// The raw validator demands translations for the cases that must boot.
export function translate(r: FeatureRegistrar, ...keys: string[]): void {
  r.translations({ keys: Object.fromEntries(keys.map((key) => [key, { de: key, en: key }])) });
}

/** The client schema of a single feature called `name`. */
export function schemaOf(name: string, setup: FeatureSetup) {
  const schema = buildAppSchema(createRegistry([defineFeature(name, setup)]));
  const feature = schema.features.find((candidate) => candidate.featureName === name);
  if (feature === undefined) throw new Error(`feature "${name}" is missing in the app schema`);
  return { schema, feature };
}

export function textEntity<const TField extends string>(
  name: string,
  fields: readonly TField[],
  table?: string,
) {
  return createEntity({
    name,
    ...(table !== undefined && { table }),
    fields: Object.fromEntries(fields.map((field) => [field, plaintextText])) as Record<
      TField,
      typeof plaintextText
    >,
  });
}

export function stubQuery<const TName extends string, TSchema extends z.ZodType = z.ZodObject>(
  name: TName,
  stub: {
    readonly schema?: TSchema;
    readonly access?: AccessRule;
    readonly result?: unknown;
    readonly outputSchema?: z.ZodType;
  } = {},
) {
  const { schema = z.object({}), access = OPEN_TO_TEST_USERS, outputSchema } = stub;
  const result = "result" in stub ? stub.result : { rows: [], nextCursor: null };
  return {
    name,
    schema,
    access,
    handler: async () => result,
    ...(outputSchema !== undefined && { outputSchema }),
  };
}

export function stubWrite<const TName extends string, TSchema extends z.ZodType = z.ZodObject>(
  name: TName,
  stub: { readonly schema?: TSchema; readonly access?: AccessRule; readonly data?: unknown } = {},
) {
  const { schema = z.object({}), access = OPEN_TO_TEST_USERS } = stub;
  const data = "data" in stub ? stub.data : {};
  return { name, schema, access, handler: async () => ({ isSuccess: true as const, data }) };
}

export function listScreen(
  id: string,
  entity: string,
  columns: EntityListScreenDefinition["columns"],
  rest: Partial<EntityListScreenDefinition> = {},
): EntityListScreenDefinition {
  return { id, type: "entityList", entity, columns, ...rest };
}

export function editScreen(
  id: string,
  entity: string,
  fields: readonly string[],
  rest: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition {
  return {
    id,
    type: "entityEdit",
    entity,
    layout: { sections: [{ columns: 1, fields }] },
    ...rest,
  };
}

export function projectionList(
  id: string,
  query: string,
  columns: ProjectionListScreenDefinition["columns"],
  rest: Partial<ProjectionListScreenDefinition> = {},
): ProjectionListScreenDefinition {
  return { id, type: "projectionList", query, columns, ...rest };
}

export function projectionDetail(
  id: string,
  query: string,
  fields: readonly string[],
  rest: Partial<ProjectionDetailScreenDefinition> = {},
): ProjectionDetailScreenDefinition {
  return {
    id,
    type: "projectionDetail",
    query,
    layout: { sections: [{ title: "Main", fields }] },
    ...rest,
  };
}

/** The screen `id` of `screens`, narrowed to `type`; throws when it is missing or of another type. */
export function screenOf<TType extends ScreenDefinition["type"]>(
  screens: readonly ScreenDefinition[],
  id: string,
  type: TType,
): Extract<ScreenDefinition, { type: TType }> {
  const screen = screens.find((candidate) => candidate.id === id);
  if (screen === undefined || !hasType(screen, type)) {
    throw new Error(`screen "${id}" of type "${type}" is missing, got "${screen?.type}"`);
  }
  return screen;
}

function hasType<TType extends ScreenDefinition["type"]>(
  screen: ScreenDefinition,
  type: TType,
): screen is Extract<ScreenDefinition, { type: TType }> {
  return screen.type === type;
}
