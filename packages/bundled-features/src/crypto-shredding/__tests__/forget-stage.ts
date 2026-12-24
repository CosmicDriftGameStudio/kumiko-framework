import { afterEach, expect } from "bun:test";
import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  KeyErasedError,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type FeatureDefinition,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  emptyStackBeforeEachTest,
  outcomeOf,
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers, type TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import {
  CRYPTO_SHREDDING_AGGREGATE_TYPE,
  FORGET_SUBJECT_QUALIFIED_NAME,
  SUBJECT_FORGET_DENIED_EVENT_NAME,
  SUBJECT_FORGOTTEN_EVENT_NAME,
  SUBJECT_KEY_ERASER_CONSUMER_NAME,
} from "../constants.ts";
import { createCryptoShreddingFeature } from "../feature.ts";

export const dpo = userOfNewTenant(["DataProtectionOfficer"]);
export const foreignDpo = userOfNewTenant(["DataProtectionOfficer"]);
export const systemAdmin = userOfNewTenant(["SystemAdmin"]);

const REASON = "authority request #42 (Art. 17)";

export const userSubject = (userId: string) => ({ kind: "user", userId }) as const;
export const tenantSubject = (tenantId: TenantId) => ({ kind: "tenant", tenantId }) as const;
export const recordSubject = (entity: string, id: string) =>
  ({ kind: "record", entity, id }) as const;

const pseudonymousOwner = () =>
  createTextField({ required: true, personal: false, reason: "pseudonymous_fk" });
const rowNote = () =>
  createTextField({ required: true, maxLength: 200, personal: { of: "id" }, find: "none" });

/** One entity per way a row can belong to a subject. */
export const forgetProbe = defineFeature("forget-probe", (r) => {
  const entities = [
    createEntity({ name: "note", fields: { body: rowNote() } }),
    createEntity({
      name: "held-note",
      retention: { keepFor: "10y", strategy: "blockDelete" },
      fields: { body: rowNote() },
    }),
    createEntity({ name: "support-note", forgetWithSubject: true, fields: { body: rowNote() } }),
    createEntity({
      name: "subscriber",
      forgetWithSubject: true,
      fields: { email: createTextField({ personal: "self", find: "exact", format: "email" }) },
    }),
    // A "user" subject without any membership row: the guard falls back to the row's own tenant.
    createEntity({
      name: "recipient",
      fields: { name: createTextField({ required: true, personal: "self", find: "exact" }) },
    }),
    createEntity({
      name: "message",
      fields: {
        ownerId: pseudonymousOwner(),
        userNote: createTextField({ personal: { of: "ownerId" }, find: "fuzzy" }),
        tenantNote: createTextField({ personal: "tenant", find: "fuzzy" }),
      },
    }),
    createEntity({
      name: "slip",
      fields: {
        ownerId: createTextField({ personal: "ref" }),
        name: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
        code: createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "exact" }),
        note: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
      },
    }),
  ];
  const access = { roles: ["DataProtectionOfficer"] };
  for (const entity of entities) r.crud(entity, { write: { access }, read: { access } });
});

type ForgetSuiteOptions = Omit<TestStackOptions, "features"> & {
  /** The feature that `create`, `detail` and the other row helpers address. */
  readonly probe?: FeatureDefinition;
  readonly features?: readonly FeatureDefinition[];
  readonly eraseOwnedRecordKeys?: boolean;
};

/** A stack with forget-subject, emptied and given new subject keys before each test. */
export function forgetSuite(options: ForgetSuiteOptions = {}) {
  const { probe = forgetProbe, features = [], eraseOwnedRecordKeys, ...stackOptions } = options;
  const stack = setupTestStackForSuite(() => ({
    ...stackOptions,
    features: [
      createCryptoShreddingFeature({ eraseOwnedRecordKeys: eraseOwnedRecordKeys === true }),
      ...features,
      probe,
    ],
  }));
  if (options.entityTables !== false) emptyStackBeforeEachTest(stack);
  const { createKey } = subjectKeysForEachTest();
  afterEach(() => resetBlindIndexKeyForTests());

  const command = (entity: string, verb: string) => `${probe.name}:write:${entity}:${verb}`;
  const query = (entity: string, verb: string) => `${probe.name}:query:${entity}:${verb}`;

  function tableOf(source: string) {
    for (const projection of stack.registry.getAllProjections().values()) {
      if (projection.source === source && projection.table) return projection.table;
    }
    throw new Error(`${source} table is not registered`);
  }

  const requestForget = (subject: SubjectId, as: SessionUser, reason: string) =>
    stack.http.write(FORGET_SUBJECT_QUALIFIED_NAME, { subject, reason }, as);

  return {
    stack,
    createKey,
    tableOf,

    async forget(subject: SubjectId, as = dpo, reason = REASON): Promise<string> {
      const body = await (await requestForget(subject, as, reason)).json();
      expect(body).toMatchObject({ isSuccess: true });
      return body.data.subjectKey;
    },
    async refusal(subject: SubjectId, as = dpo, reason = REASON): Promise<string> {
      return outcomeOf(await requestForget(subject, as, reason));
    },
    /** The key goes after the commit of the forget, in its own consumer. */
    eraseKeys: () => drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]),

    // Asks the configured KMS, so it also holds after a test has switched to another one.
    async keyState(subject: SubjectId): Promise<"usable" | "erased"> {
      try {
        await configuredPiiSubjectKms()?.getKey(subject, { requestId: "test" });
        return "usable";
      } catch (error) {
        if (error instanceof KeyErasedError) return "erased";
        throw error;
      }
    },

    /** Everything forget-subject has recorded, oldest first; compare with `forgotten`/`denied`. */
    async auditTrail() {
      const events = await selectMany<{
        type: string;
        aggregateId: string;
        tenantId: string;
        payload: Record<string, unknown>;
      }>(
        stack.db,
        eventsTable,
        { aggregateType: CRYPTO_SHREDDING_AGGREGATE_TYPE },
        {
          orderBy: { col: "id", direction: "asc" },
        },
      );
      return events.map(({ type, aggregateId, tenantId, payload }) => {
        expect(aggregateId).not.toBe(payload["forgottenBy"]);
        return { type, tenantId, payload };
      });
    },

    async create(entity: string, fields: Record<string, unknown>, as = dpo): Promise<string> {
      return (await stack.http.writeOk<{ id: string }>(command(entity, "create"), fields, as)).id;
    },
    update: (entity: string, id: string, version: number, changes: object, as = dpo) =>
      stack.http.write(command(entity, "update"), { id, version, changes }, as),
    delete: (entity: string, id: string, as = dpo) =>
      stack.http.write(command(entity, "delete"), { id }, as),
    detail: (entity: string, id: string, as = dpo) =>
      stack.http.queryOk<Record<string, unknown>>(query(entity, "detail"), { id }, as),
    rowCount: async (entity: string, id: string) =>
      (await selectMany(stack.db, tableOf(entity), { id })).length,
    // Equality on a searchable personal field matches through its blind index.
    async idsWith(entity: string, field: string, value: string): Promise<readonly unknown[]> {
      const page = await stack.http.queryOk<{ rows: readonly { id: unknown }[] }>(
        query(entity, "list"),
        { filter: { field, op: "eq", value } },
        dpo,
      );
      return page.rows.map((row) => row.id);
    },
    async findable(type: string, id: string, text: string, tenantId = dpo.tenantId) {
      const hits = await stack.search.search(tenantId, text, { filterType: type });
      return hits.some((hit) => String(hit.entityId) === id);
    },
    /** The stored event keeps its ciphertext for good, so decrypting it proves the erase itself. */
    async storedBody(entity: string, id: string) {
      const where: WhereObject = { aggregateId: id, type: `${entity}.created` };
      const events = await storedEvents(stack.db, where);
      expect(events).toHaveLength(1);
      const ciphertext = events[0]?.payload["body"];
      expect(isPiiCiphertext(ciphertext)).toBe(true);
      const kms = configuredPiiSubjectKms();
      if (!kms) throw new Error("no KMS configured");
      const stored = { body: ciphertext };
      const { body } = await decryptPiiFieldValues(stored, ["body"], kms, { requestId: "test" });
      return { ciphertext: String(ciphertext), decrypted: body };
    },
  };
}

/** The audit event of a forget that went through. */
export const forgotten = (subjectKey: string, by = dpo, reason = REASON) => ({
  type: SUBJECT_FORGOTTEN_EVENT_NAME,
  tenantId: by.tenantId,
  payload: { subjectKey, reason, forgottenBy: by.id },
});

/** The audit event of a refused forget: in the actor's tenant, never in the probed one. */
export const denied = (subjectKind: SubjectId["kind"], denial: string, by = dpo) => ({
  type: SUBJECT_FORGET_DENIED_EVENT_NAME,
  tenantId: by.tenantId,
  payload: {
    subjectKind,
    reason: REASON,
    forgottenBy: by.id,
    actorTenantId: by.tenantId,
    denial,
  },
});
