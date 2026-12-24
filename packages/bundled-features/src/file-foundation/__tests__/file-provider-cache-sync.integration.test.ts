// A provider-config write on one pod, or a secret write on any pod, must drop
// the cached per-tenant file provider so the next upload rebuilds it.
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  defineFeature,
  FILE_PROVIDER_CONFIG_KEY,
  FILE_STORAGE_PROVIDER_ENV,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  createTestMasterKeyProvider,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
  userOfNewTenant,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createTestDb, type TestDb, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { configStackOptions } from "../../config/__tests__/config-stage.ts";
import { createDeclaredKeysFeature } from "../../secrets/__tests__/declared-keys-feature.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import { createFileFoundationFeature } from "../feature.ts";

function countingProvider(name: string) {
  const store = createInMemoryFileProvider();
  let builds = 0;
  const feature = defineFeature(`test-file-${name}`, (r) => {
    r.requires({ features: ["file-foundation"] });
    r.applyExtension({
      name: "fileProvider",
      entity: name,
      build: async () => {
        builds += 1;
        return store;
      },
    });
  });
  return { store, feature, builds: () => builds };
}

const newOperator = () => userOfNewTenant(["TenantAdmin", "SystemAdmin"]);
const providerOld = countingProvider("provider-old");
const providerNew = countingProvider("provider-new");
const declared = createDeclaredKeysFeature();
const masterKeyProvider = createTestMasterKeyProvider();
let sharedDb: TestDb;

const podForSuite = (sharedRedisWith?: TestStack) =>
  setupTestStackForSuite(() =>
    configStackOptions(
      [
        createFilesFeature(),
        createFileFoundationFeature(),
        createSecretsFeature(),
        declared.feature,
        providerOld.feature,
        providerNew.feature,
      ],
      {
        env: { [FILE_STORAGE_PROVIDER_ENV]: "provider-old" },
        dbName: sharedDb.dbName,
        persistentDb: true,
        cacheSync: true,
        sharedRedisWith,
        context: ({ db, registry }) => ({
          secrets: createSecretsContext({ db, masterKeyProvider, registry }),
        }),
      },
    ),
  );

beforeAll(async () => {
  patchFileInstanceofForBunTest();
  sharedDb = await createTestDb({ applicationRole: true });
});
const podA = podForSuite();
const podB = podForSuite(podA);
afterAll(() => sharedDb.cleanup());

async function upload(pod: TestStack, user: SessionUser): Promise<string> {
  const form = new FormData();
  form.append("file", new File(["%PDF-1.4 minimal"], "doc.pdf", { type: "application/pdf" }));
  const { body, contentType } = await buildMultipartBody(form);
  const response = await pod.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${await pod.jwt.sign(user)}`, "Content-Type": contentType },
    body,
  });
  expect(response.status).toBe(201);
  const { storageKey }: { storageKey: string } = await response.json();
  return storageKey;
}

test("a provider-config write on pod A redirects uploads on pod B", async () => {
  const operator = newOperator();
  expect(await providerOld.store.exists(await upload(podB, operator))).toBe(true);

  const selection = { key: FILE_PROVIDER_CONFIG_KEY, value: "provider-new" };
  await podA.http.writeOk("config:write:set", selection, operator);

  await waitFor(async () => providerNew.store.exists(await upload(podB, operator)));
});

test("a secret write drops the cached provider so the next upload rebuilds it", async () => {
  const operator = newOperator();
  const buildsBefore = providerOld.builds();
  await upload(podA, operator);
  await upload(podA, operator);
  expect(providerOld.builds()).toBe(buildsBefore + 1);

  const secret = { key: declared.keys.plain.name, value: "test-only-rotated" };
  await podA.http.writeOk("secrets:write:set", secret, operator);

  await upload(podA, operator);
  expect(providerOld.builds()).toBe(buildsBefore + 2);
});
