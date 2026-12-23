// The shutdown hook of startPiiEventBackfillOnBoot must abort the running
// backfill and wait for it. Real events in a real database: an aborted run
// leaves the stored payloads untouched, a run that is not aborted rewrites them.

import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityCreateHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { runPiiEventBackfill } from "@cosmicdrift/kumiko-framework/migrations";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import { startPiiEventBackfillOnBoot } from "../pii-event-backfill-on-boot";

const contactEntity = createEntity({
  name: "contact",
  table: "read_backfill_boot_contacts",
  fields: { email: createTextField({ required: true, personal: "self", find: "exact" }) },
});
const crmFeature = defineFeature("crm", (r) => {
  r.entity(contactEntity);
  r.writeHandler(
    defineEntityCreateHandler("contact", contactEntity, { access: { roles: ["Admin"] } }),
  );
});

const stack = setupTestStackForSuite(() => ({ features: [crmFeature] }));

emptyStackBeforeEachTest(stack);

function resetKeys(): void {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
}
afterEach(resetKeys);

// Three contacts stored before keys existed, then the keys arrive.
beforeEach(async () => {
  await asRawClient(stack.db).unsafe(
    `DROP TABLE IF EXISTS "kumiko_pii_backfill_state", "kumiko_pending_rebuilds"`,
  );
  resetKeys();
  for (const name of ["alice", "bob", "carol"]) {
    await stack.http.writeOk(
      "crm:write:contact:create",
      { email: `${name}@example.com` },
      TestUsers.admin,
    );
  }
  expect(await storedEmailsAreCiphertext()).toEqual([false, false, false]);
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

const storedEmailsAreCiphertext = async () =>
  (await storedEvents(stack.db, {})).map(({ payload }) => isPiiCiphertext(payload["email"]));

test("shutdown aborts the running backfill and awaits it: stored events stay untouched", async () => {
  const hooks: Array<() => Promise<void>> = [];
  startPiiEventBackfillOnBoot({
    db: stack.db,
    registry: stack.registry,
    lifecycle: { registerShutdownHook: (_name, hook) => void hooks.push(hook) },
    envSource: {},
  });
  expect(hooks).toHaveLength(1);
  await hooks[0]?.();

  expect(await storedEmailsAreCiphertext()).toEqual([false, false, false]);
});

test("control: the same data is rewritten when the run is not aborted", async () => {
  await runPiiEventBackfill(stack.db, stack.registry);
  expect(await storedEmailsAreCiphertext()).toEqual([true, true, true]);
});
