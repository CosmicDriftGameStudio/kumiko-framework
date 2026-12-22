import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import type {
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { createEntity } from "../factories.ts";
import { plaintextText } from "./plaintext-fields.ts";

const OPEN_TO_TEST_USERS: AccessRule = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
};

export function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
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
  stub: { readonly schema?: TSchema; readonly access?: AccessRule; readonly result?: unknown } = {},
) {
  const { schema = z.object({}), access = OPEN_TO_TEST_USERS } = stub;
  const result = "result" in stub ? stub.result : { rows: [], nextCursor: null };
  return { name, schema, access, handler: async () => result };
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
