// The mail, storage and mailbox probes against the in-memory providers and against providers that
// fail. A tenant without its own mail provider gets the test mail through the app transport of
// channel-email, the sender its notifications fall back to; an app without one skips the probe.

import { beforeEach, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  defineFeature,
  EXT_FILE_PROVIDER,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { HostResolutionError } from "@cosmicdrift/kumiko-framework/http";
import {
  colleagueOf,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { createChannelEmailFeature } from "../../channel-email/feature.ts";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import { createFileProviderInMemoryFeature, listKeys } from "../../file-provider-inmemory/index.ts";
import { InboundMailFoundationHandlers } from "../../inbound-mail-foundation/constants.ts";
import { createInboundMailFoundationFeature } from "../../inbound-mail-foundation/feature.ts";
import { InboundAuthError } from "../../inbound-mail-foundation/provider-errors.ts";
import {
  createInboundProviderInMemoryFeature,
  failNextVerifyWith,
  resetInboundInMemory,
} from "../../inbound-provider-inmemory/index.ts";
import {
  createMailFoundationFeature,
  MAIL_TRANSPORT_EXTENSION,
  tenantMailTransport,
} from "../../mail-foundation/index.ts";
import {
  createMailTransportInMemoryFeature,
  getInbox,
} from "../../mail-transport-inmemory/index.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/index.ts";
import { ProbeTextKeys } from "../constants.ts";
import { markEvents, readinessSuite } from "./readiness-test-stack.ts";

const MAIL_PROBE = "mail-foundation:probe:send-test-mail";
const FILES_PROBE = "file-foundation:probe:storage-roundtrip";
const MAILBOX_PROBE = "inbound-mail-foundation:probe:mailboxes";
const MAIL_PROVIDER = "mail-foundation:config:provider";
const FILE_PROVIDER = "file-foundation:config:provider";

const brokenMail = defineFeature("probe-broken-mail", (r) => {
  r.requires({ features: ["mail-foundation"] });
  const transport = { name: MAIL_TRANSPORT_EXTENSION, selectableInSettings: false } as const;
  r.applyExtension({
    ...transport,
    entity: "failing",
    build: async () => ({
      send: async () => {
        throw new Error("smtp relay down");
      },
    }),
  });
  r.applyExtension({
    ...transport,
    entity: "unresolvable",
    build: async () => {
      throw new HostResolutionError("smtp.invalid does not resolve");
    },
  });
});

let failingFilesDeleteCalls = 0;
const failingFiles = defineFeature("probe-failing-files", (r) => {
  r.requires({ features: ["file-foundation"] });
  r.applyExtension({
    name: EXT_FILE_PROVIDER,
    entity: "failing",
    build: async () => ({
      ...createInMemoryFileProvider(),
      write: async () => {
        throw new Error("disk full");
      },
      delete: async () => {
        failingFilesDeleteCalls += 1;
        throw new Error("ENOENT");
      },
    }),
  });
});

const mailFeatures = [
  createUserFeature(),
  createMailFoundationFeature(),
  createMailTransportInMemoryFeature(),
  brokenMail,
];
const rowWith = (status: string, i18nKey: string) => ({ status, message: { i18nKey } });

describe("an app without a mail sender of its own", () => {
  const { stack, runChecks, latestRows, checkedRows, checkedRow, setConfig } = readinessSuite({
    features: [
      ...mailFeatures,
      createFileFoundationFeature(),
      createFileProviderInMemoryFeature(),
      failingFiles,
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createInboundMailFoundationFeature(),
      createInboundProviderInMemoryFeature(),
    ],
  });
  const storedAdmin = () => storedAccount(stack, { roles: ["TenantAdmin"] });

  describe("mail probe", () => {
    test("sends the test mail to the starter and stores no address", async () => {
      const admin = await storedAdmin();
      await setConfig(admin, MAIL_PROVIDER, "inmemory");

      const rows = await checkedRows(admin);

      expect(rows.find((row) => row.probe === MAIL_PROBE)?.status).toBe("ok");
      expect(getInbox(admin.tenantId).map((mail) => mail.to)).toEqual([admin.email]);
      expect(JSON.stringify(rows)).not.toContain(admin.email);
    });

    test("a transport that rejects the mail fails the probe with the reason and the settings link", async () => {
      const admin = await storedAdmin();
      await setConfig(admin, MAIL_PROVIDER, "failing");

      const row = await checkedRow(admin, MAIL_PROBE);

      expect(row).toMatchObject({
        ...rowWith("failed", "mail-foundation.probe.send-rejected"),
        fixScreen: "config:screen:mail-foundation-tenant",
      });
      expect(JSON.stringify(row)).not.toContain("smtp relay down");
    });

    test("a mail server that does not resolve fails the probe as not found", async () => {
      const admin = await storedAdmin();
      await setConfig(admin, MAIL_PROVIDER, "unresolvable");

      expect(await checkedRow(admin, MAIL_PROBE)).toMatchObject(
        rowWith("failed", "mail-foundation.probe.host-not-found"),
      );
    });

    test("a tenant without its own provider is skipped as not configured", async () => {
      expect(await checkedRow(await storedAdmin(), MAIL_PROBE)).toMatchObject({
        ...rowWith("skipped", "mail-foundation.probe.not-configured"),
        durationMs: null,
      });
    });

    test("a starter without a known address is skipped", async () => {
      const admin = userOfNewTenant();
      await setConfig(admin, MAIL_PROVIDER, "inmemory");

      expect(await checkedRow(admin, MAIL_PROBE)).toMatchObject(
        rowWith("skipped", "mail-foundation.probe.no-recipient"),
      );
    });
  });

  describe("storage probe", () => {
    const storageAdmin = () => userOfNewTenant(["TenantAdmin", "SystemAdmin"]);

    test("writes, reads and deletes the test file without leaving a key or file events", async () => {
      const admin = storageAdmin();
      await setConfig(admin, FILE_PROVIDER, "inmemory");
      const newEvents = await markEvents(stack);

      const { runId } = await runChecks(admin);

      const files = (await latestRows(admin)).find((row) => row.probe === FILES_PROBE);
      expect(files?.status).toBe("ok");
      expect(listKeys(admin.tenantId)).toEqual([]);
      const streams = new Set((await newEvents()).map((event) => event.aggregateId));
      expect([...streams]).toEqual([runId]);
    });

    test("a provider that throws fails the probe", async () => {
      const admin = storageAdmin();
      await setConfig(admin, FILE_PROVIDER, "failing");
      failingFilesDeleteCalls = 0;

      expect(await checkedRow(admin, FILES_PROBE)).toMatchObject(
        rowWith("failed", ProbeTextKeys.failed),
      );
      expect(failingFilesDeleteCalls).toBe(0);
    });

    test("a tenant without a provider is skipped as not configured", async () => {
      expect(await checkedRow(userOfNewTenant(), FILES_PROBE)).toMatchObject(
        rowWith("skipped", "file-foundation.probe.not-configured"),
      );
    });
  });

  describe("with personal data encrypted", () => {
    subjectKeysForEachTest();
    beforeEach(() => resetInboundInMemory());

    test("a starter address that cannot be decrypted skips the mail probe without stopping the run", async () => {
      const admin = await storedAdmin();
      await setConfig(admin, MAIL_PROVIDER, "inmemory");
      configurePiiSubjectKms(new InMemoryKmsAdapter());

      const rows = await checkedRows(admin);

      expect(rows.find((row) => row.probe === MAIL_PROBE)?.message.i18nKey).toBe(
        "mail-foundation.probe.no-recipient",
      );
      expect(rows.length).toBeGreaterThan(1);
    });

    async function connect(user: SessionUser, displayName: string, scope: "shared" | "user") {
      const { accountId } = await stack.http.writeOk<{ accountId: string }>(
        InboundMailFoundationHandlers.connectAccount,
        {
          provider: "inmemory",
          authMethod: "password",
          displayName,
          address: `${displayName.toLowerCase()}@secret-mailbox.example`,
          scope,
        },
        user,
      );
      return accountId;
    }
    const mailboxRows = async (user: SessionUser) =>
      (await checkedRows(user)).filter((row) => row.probe === MAILBOX_PROBE);

    test("the mailbox probe checks shared and own mailboxes, hides another user's, and never stores an address", async () => {
      const starter = userOfNewTenant();
      await connect(starter, "Team", "shared");
      await connect(starter, "Mine", "user");
      await connect(colleagueOf(starter), "Theirs", "user");

      const rows = await mailboxRows(starter);

      expect(rows.map((row) => row.label.i18nParams?.name).sort()).toStrictEqual(["Mine", "Team"]);
      const reachable = rowWith("ok", "inbound-mail-foundation.probe.mailbox.reachable");
      expect(rows).toMatchObject([reachable, reachable]);
      expect(JSON.stringify(rows)).not.toContain("secret-mailbox.example");
    });

    test("an auth failure from the provider turns that mailbox red with the fixed text", async () => {
      const starter = userOfNewTenant();
      const brokenId = await connect(starter, "Broken", "shared");
      await connect(starter, "Fine", "shared");
      failNextVerifyWith(brokenId, new InboundAuthError("IMAP auth failed at host: bad password"));

      const rows = await mailboxRows(starter);

      expect(rows.find((row) => row.targetId === brokenId)).toMatchObject(
        rowWith("failed", "inbound-mail-foundation.probe.mailbox.auth-failed"),
      );
      expect(rows.map((row) => row.status).sort()).toEqual(["failed", "ok"]);
      expect(JSON.stringify(rows)).not.toContain("bad password");
    });

    test("a tenant without mailboxes gets the no-targets row", async () => {
      expect(await mailboxRows(userOfNewTenant())).toMatchObject([
        rowWith("skipped", ProbeTextKeys.noTargets),
      ]);
    });
  });
});

describe("an app whose channel-email has a transport", () => {
  const platform = createInMemoryTransport();
  const { stack, checkedRow, setConfig } = readinessSuite({
    features: [
      ...mailFeatures,
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: platform,
        tenantTransport: tenantMailTransport,
        resolveEmail: async () => null,
      }),
    ],
  });

  /** The mail row of an admin whose tenant selected `provider`, and who got which mail. */
  async function mailCheck(provider?: string) {
    const admin = await storedAccount(stack, { roles: ["TenantAdmin"] });
    if (provider !== undefined) await setConfig(admin, MAIL_PROVIDER, provider);
    const sentBefore = platform.sent.length;
    const row = await checkedRow(admin, MAIL_PROBE);
    return {
      admin,
      row,
      byPlatform: platform.sent.slice(sentBefore).map((mail) => mail.to),
      byTenant: getInbox(admin.tenantId).map((mail) => mail.to),
    };
  }

  test("a tenant without a provider gets the test mail via the platform, the starter only", async () => {
    const { admin, row, byPlatform, byTenant } = await mailCheck();

    expect(row).toMatchObject(
      rowWith("ok", "mail-foundation.probe.send-test-mail.platform-accepted"),
    );
    expect({ byPlatform, byTenant }).toEqual({ byPlatform: [admin.email], byTenant: [] });
    expect(JSON.stringify(row)).not.toContain(admin.email);
  });

  test("a platform sender that rejects the mail fails with the platform text, not the raw error", async () => {
    platform.failNext = { message: "relay quota exceeded" };

    const { row } = await mailCheck();

    expect(row).toMatchObject(rowWith("failed", "mail-foundation.probe.platform-send-rejected"));
    expect(JSON.stringify(row)).not.toContain("relay quota exceeded");
  });

  test("an own provider wins over the platform sender", async () => {
    const { admin, row, byPlatform, byTenant } = await mailCheck("inmemory");

    expect(row?.message.i18nKey).toBe("mail-foundation.probe.send-test-mail.accepted");
    expect({ byPlatform, byTenant }).toEqual({ byPlatform: [], byTenant: [admin.email] });
  });

  test("a broken own provider fails without falling back to the platform sender", async () => {
    const { row, byPlatform } = await mailCheck("failing");

    expect(row).toMatchObject(rowWith("failed", "mail-foundation.probe.send-rejected"));
    expect(byPlatform).toEqual([]);
  });
});
