import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type FeatureDefinition,
  type FeatureRegistrar,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  setupTestStackForSuite,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { fieldDefinitionTable } from "../executor.ts";
import { type CustomFieldsFeatureOptions, createCustomFieldsFeature } from "../feature.ts";
import { customFieldsField, wireCustomFieldsFor } from "../wire-for-entity.ts";

type Row = Record<string, unknown>;
type Host = "property" | "unit";

const nameField = () =>
  createTextField({ required: true, personal: false, reason: "technical_reference" });
const hostEntity = (name: Host) =>
  createEntity({
    name,
    table: `read_custom_fields_${name}`,
    fields: { name: nameField(), customFields: customFieldsField() },
  });
const propertyEntity = hostEntity("property");
const unitEntity = hostEntity("unit");
const notWiredEntity = createEntity({ name: "plain-note", fields: { name: nameField() } });

export const propertyTable = buildEntityTable(propertyEntity);

export const SET_EVENT = "custom-fields:event:custom-field-set";

/** The payload of define- and update-tenant-field; `changes` replaces any part of it. */
export const definition = (
  fieldKey: string,
  serializedField: Row = { type: "text" },
  changes: Row = {},
) => ({
  entityName: "property",
  fieldKey,
  serializedField,
  required: false,
  searchable: false,
  displayOrder: 0,
  ...changes,
});

export const fieldOf = (entityId: string, fieldKey: string, entityName = "property") => ({
  entityName,
  entityId,
  fieldKey,
});

type SuiteOptions = CustomFieldsFeatureOptions & {
  readonly features?: readonly FeatureDefinition[];
  readonly extendHosts?: (r: FeatureRegistrar<"estate">) => void;
};

/** Two wired hosts and one entity that is not wired; every actor has its own tenant. */
export function customFieldsSuite(options: SuiteOptions = {}) {
  const { features = [], extendHosts, ...customFieldsOptions } = options;
  const estate = defineFeature("estate", (r) => {
    r.requires({ features: ["custom-fields"] });
    const write = { access: { roles: ["TenantAdmin"] } };
    const read = { access: { roles: ["TenantAdmin", "TenantMember", "Viewer"] } };
    r.crud(propertyEntity, { write, read });
    r.crud(unitEntity, { write, read });
    r.entity(notWiredEntity);
    wireCustomFieldsFor(r, "property", propertyTable);
    wireCustomFieldsFor(r, "unit", buildEntityTable(unitEntity));
    extendHosts?.(r);
  });
  const stack = setupTestStackForSuite(() => ({
    features: [
      ...identityFeatures(),
      createAuditFeature(),
      createCustomFieldsFeature(customFieldsOptions),
      estate,
      ...features,
    ],
  }));

  const project = async () => {
    await stack.eventDispatcher?.runOnce();
  };

  return {
    stack,
    project,

    /** The commands and reads of one user, by default the admin of a new tenant. */
    as(user: SessionUser = userOfNewTenant()) {
      const write = (command: string, payload: Row) =>
        stack.http.writeOk(`custom-fields:write:${command}`, payload, user);
      return {
        user,
        write,
        refusal: (command: string, payload: Row) =>
          stack.http.writeErr(`custom-fields:write:${command}`, payload, user),

        define: (...field: Parameters<typeof definition>) =>
          write("define-tenant-field", definition(...field)),
        update: (...field: Parameters<typeof definition>) =>
          write("update-tenant-field", definition(...field)),
        deleteField: (fieldKey: string) =>
          write("delete-tenant-field", { entityName: "property", fieldKey }),
        setValue: (id: string, fieldKey: string, value: unknown, host: Host = "property") =>
          write("set-custom-field", { ...fieldOf(id, fieldKey, host), value }),
        clearValue: (id: string, fieldKey: string) =>
          write("clear-custom-field", fieldOf(id, fieldKey)),

        async create(name = "Hofgarten", host: Host = "property"): Promise<string> {
          const command = `estate:write:${host}:create`;
          return (await stack.http.writeOk<{ id: string }>(command, { name }, user)).id;
        },
        /** The row as the list query answers it, after all pending events are projected. */
        async row(id: string, host: Host = "property"): Promise<Row | undefined> {
          await project();
          const query = `estate:query:${host}:list`;
          const { rows } = await stack.http.queryOk<{ rows: readonly Row[] }>(query, {}, user);
          return rows.find((row) => row["id"] === id);
        },
      };
    },

    /** The active definitions stored for a key: one, or none after a delete. */
    async definitions(fieldKey: string, tenantId: string) {
      const where = { tenantId, fieldKey, isDeleted: false };
      const rows = await selectMany<Row>(stack.db, fieldDefinitionTable, where);
      return rows.map(({ type, required, searchable, displayOrder, serializedField }) => ({
        type,
        required,
        searchable,
        displayOrder,
        serializedField: JSON.parse(String(serializedField)),
      }));
    },

    /** The property row as stored, before the read gate and without the list query's flattening. */
    async storedProperty(id: string) {
      await project();
      type StoredProperty = { customFields: Row; insertedById: string | null };
      const [row] = await selectMany<StoredProperty>(stack.db, propertyTable, { id });
      return row && { customFields: row.customFields, insertedById: row.insertedById };
    },

    /** The payload of every value-set event on the row. */
    async setEvents(id: string) {
      const events = await storedEvents(stack.db, { aggregateId: id, type: SET_EVENT });
      return events.map(({ payload }) => payload);
    },
  };
}
