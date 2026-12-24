// Test assertions and domain test fixtures. Production code (dev-server, bin/)
// must import nothing from this subpath — the stack builders live in
// `@cosmicdrift/kumiko-testing/stack`.

// Scope setters and the full createTenantDb (system mode, grants) for tests that call cross-tenant or tenant functions directly, outside dispatch.
export {
  type CreateTenantDbOptions,
  createTenantDb,
  runInRowLevelSecurityScope,
  runInSystemRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
// The four cache/injection resets stay in their own modules (they close over
// module-private state) and are only re-exported here — they are out of /crypto
// and /db. A production call to resetPiiSubjectKmsForTests() silently switches
// the PII layer off, and subject-annotated fields are written in plaintext from
// then on: no error, no log.
export {
  resetBlindIndexKeyForTests,
  resetEntityFieldEncryptionCacheForTests,
  resetEventPiiCatalogForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-framework/internal/testing";
export { expectRoleRestrictedHandlersDenyForeignRole, rolesOf } from "./access-assertions.ts";
export { expectError, expectSuccess } from "./assertions.ts";
export { type Barrier, createBarrier } from "./barrier.ts";
export { withBootValidatorFixture } from "./boot-validator-fixture.ts";
export { type BurstResult, burst } from "./burst.ts";
export {
  captureClosedConnectionError,
  type FakePooledClient,
  fakePooledClientFailingWith,
  terminateBackendsByApplicationName,
  testDatabaseUrl,
} from "./closed-connection-error.ts";
export {
  type ConsoleSpyLike,
  consoleCallsFromNamespace,
  consoleCallsMentioning,
} from "./console-calls.ts";
export { type ClearableTable, clearTables, resetTestTables } from "./db-cleanup.ts";
export {
  type E2EGeneratorOptions,
  type E2ETestSpec,
  type EditFillOp,
  generateE2ESpec,
  generateZodFixture,
} from "./e2e-generator.ts";
export {
  deleteRowsViaEventStore,
  deleteRowViaEventStore,
  type EventStoreWriteScope,
  type EventStoreWriteTarget,
  seedRowsViaEventStore,
  seedRowViaEventStore,
  updateRowViaEventStore,
} from "./event-store-writes.ts";
export { expectErrorIncludes } from "./expect-error.ts";
export { describeFileProviderContract } from "./file-provider-contract.ts";
export { freeLoopbackPort } from "./free-loopback-port.ts";
export {
  getSetCookieRaw,
  getSetCookies,
  getSetCookieValue,
  type ParsedSetCookie,
} from "./http-cookies.ts";
export { createLateBoundHolder, type LateBoundHolder } from "./late-bound.ts";
export { createManualClock, type ManualClock } from "./manual-clock.ts";
export {
  type LiveMeiliConnection,
  liveMeiliConnection,
  meiliAvailable,
} from "./meili-availability.ts";
export { buildMultipartBody, patchFileInstanceofForBunTest } from "./multipart-helper.ts";
export {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  createTestMasterKeyProvider,
  type MutableMasterKeyProvider,
} from "./mutable-master-key-provider.ts";
export {
  createRecordingProvider,
  type RecordingProvider,
} from "./observability-recorder.ts";
export { isRealProviderRun, REAL_PROVIDERS_ENV, requireRealProviders } from "./real-providers.ts";
export { deleteRows, seedRow, seedRows, updateRows } from "./seed.ts";
export {
  sharedItemEntity,
  sharedItemTable,
  sharedUserEntity,
  sharedUserTable,
  sharedWidgetEntity,
  sharedWidgetTable,
} from "./shared-entities.ts";
export { readSseFrames, type SseFrame } from "./sse-frames.ts";
export { createTestStoredEvent } from "./stored-event-fixture.ts";
export {
  colleagueOf,
  emptyStackBeforeEachTest,
  outcomeOf,
  probeWriteHandler,
  runJob,
  type StoredTestEvent,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
  writtenAt,
} from "./suite-stage.ts";
export { setupTestStackForSuite } from "./test-stack-for-suite.ts";
export { sleep } from "./utils.ts";
export { waitFor } from "./wait-for.ts";
export { withEnv, withEnvForEachTest, withEnvForSuite } from "./with-env.ts";
export { withoutAmbientTemporal } from "./without-ambient-temporal.ts";
export { zipWithEntries } from "./zip-fixture.ts";
