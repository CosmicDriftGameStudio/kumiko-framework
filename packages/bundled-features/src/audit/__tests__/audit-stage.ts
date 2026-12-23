import {
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createEntityExecutor,
  createTextField,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityUpdateHandler,
  defineFeature,
  type FeatureDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuditFeature } from "../feature.ts";
import { AuditQueries } from "../web/constants.ts";

type Payload = Record<string, unknown>;

const technical = { personal: false, reason: "technical_reference" } as const;
const onlyHr = { access: { read: ["HR"] } };
const nameField = () => createTextField({ required: true, ...technical });
const hrText = {
  type: "text",
  allowPlaintext: "test fixture value, not personal data",
  ...onlyHr,
} as const;

const widgetEntity = createEntity({
  name: "widget",
  table: "audit_widgets",
  fields: { name: nameField(), color: createTextField(technical) },
});
const dossierEntity = createEntity({
  name: "dossier",
  table: "audit_dossiers",
  fields: { name: nameField() },
  access: { read: { HR: "all" } },
});
const memoEntity = createEntity({
  name: "memo",
  table: "audit_memos",
  fields: {
    name: nameField(),
    salary: createTextField({ ...technical, ...onlyHr }),
    pin: createTextField({ personal: "tenant", find: "secret", writeOnly: true }),
    bonus: createEmbeddedField({ amount: hrText }, technical),
    reviews: createEmbeddedListField({ note: hrText }, technical),
  },
  verbs: { reviewed: {} },
});
const memberEntity = createEntity({
  name: "member",
  table: "audit_members",
  fields: {
    ownerRef: createTextField(technical),
    note: createTextField({ personal: { of: "ownerRef" }, find: "none" }),
  },
});

const officeFeature = defineFeature("office", (r) => {
  const write = { access: { roles: ["Admin", "User", "SystemAdmin", "TenantAdmin"] } };
  for (const entity of [widgetEntity, dossierEntity, memoEntity, memberEntity]) {
    r.entity(entity);
    r.writeHandler(defineEntityCreateHandler(entity.name, entity, write));
  }
  r.writeHandler(defineEntityUpdateHandler("widget", widgetEntity, write));
  r.writeHandler(defineEntityDeleteHandler("widget", widgetEntity, write));
  r.writeHandler(defineEntityUpdateHandler("memo", memoEntity, write));
  const { executor: memoExecutor } = createEntityExecutor(memoEntity);
  r.writeHandler({
    name: "memo:review",
    schema: z.object({ id: z.uuid(), salary: z.string() }),
    handler: async ({ payload: { id, salary }, user }, ctx) =>
      memoExecutor.update({ id, changes: { salary } }, user, ctx.db, {
        skipOptimisticLock: true,
        verb: "reviewed",
      }),
    ...write,
  });
});

export const EXPORT_LIMIT = 20;

type AuditRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly type: string;
  readonly createdBy: string;
  readonly payload: Payload | null;
  readonly metadata: Payload;
};
type Page<Row> = { readonly rows: readonly Row[]; readonly nextBefore: string | null };
type AccessRow = { readonly id: string; readonly action: string; readonly details: Payload };

type SuiteOptions = Omit<TestStackOptions, "features"> & {
  readonly features?: readonly FeatureDefinition[];
};

/** Every actor has its own tenant, so a suite lists only the events its own test wrote. */
export function auditSuite({ features = [], ...options }: SuiteOptions = {}) {
  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [
      ...identityFeatures(),
      officeFeature,
      createAuditFeature({ exportMaxRows: EXPORT_LIMIT }),
      ...features,
    ],
  }));

  return {
    stack,

    /** The commands and audit reads of one user, by default the admin of a new tenant. */
    as(user: SessionUser = userOfNewTenant()) {
      const write = (command: string, payload: Payload) =>
        stack.http.writeOk<{ id: string }>(`office:write:${command}`, payload, user);
      const createWidget = async (name = "Desk", color?: string) =>
        (await write("widget:create", { name, ...(color && { color }) })).id;
      return {
        user,
        write,
        createWidget,
        createWidgetAt: (createdAt: string, name: string) =>
          writtenAt(getTemporal().Instant.from(createdAt), () => createWidget(name)),
        list: (payload: Payload = {}) =>
          stack.http.queryOk<Page<AuditRow>>(AuditQueries.list, payload, user),
        listAllTenants: (payload: Payload = {}) =>
          stack.http.queryOk<Page<AuditRow>>(AuditQueries.listAllTenants, payload, user),
        accessLog: (payload: Payload = {}) =>
          stack.http.queryOk<Page<AccessRow>>(AuditQueries.accessLog, payload, user),
        read: <T>(query: string, payload: Payload) => stack.http.queryOk<T>(query, payload, user),
        outcome: async (query: string, payload: Payload = {}) =>
          outcomeOf(await stack.http.query(query, payload, user)),
      };
    },
  };
}
