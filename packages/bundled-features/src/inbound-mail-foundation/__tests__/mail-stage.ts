// The stack all mail foundation suites share: the foundation with the in-memory provider and an
// OAuth test provider behind the real connect routes, on file storage, key store and secret store
// that can each fail on demand.

import { afterAll, afterEach, beforeEach } from "bun:test";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  type LocalKeyKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type FeatureDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createDistributedLock } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createManualClock,
  createMutableMasterKeyProvider,
  createTestMasterKeyProvider,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import {
  createInboundProviderInMemoryFeature,
  resetInboundInMemory,
  seedInboundMessage,
} from "../../inbound-provider-inmemory/index.ts";
import { createSecretsContext, createSecretsFeature } from "../../secrets/index.ts";
import {
  createInboundMailConnectRoutes,
  createInboundMailFoundationFeature,
  createInboundMailSupervisor,
  INBOUND_MAIL_PROVIDER_EXTENSION,
  type InboundMailConnectRoutesOptions,
  InboundMailFoundationHandlers,
  InboundMailFoundationQueries,
  type InboundMailProviderPlugin,
  type InboundMailRoleOptions,
  type InboundMailSupervisor,
  type InboundMailSupervisorDeps,
  type InboundOAuthFlow,
  inboundCredentialSecretKey,
  inboundMessagesProjectionTable,
  ingestFailureTable,
  mailAccountsProjectionTable,
  OAUTH_BROWSER_BINDING_COOKIE,
  quarantineTable,
  type RawInboundMessage,
  syncCursorTable,
} from "../index.ts";
import type { DispatchWrite } from "../supervisor-ingest.ts";

export const OAUTH_PROVIDER_KEY = "oauth-test";
export const CALLBACK_URL = "http://localhost/inbound-mail/oauth/callback";
export const CONNECT_PATH = "/api/inbound-mail/connect";
export const CALLBACK_PATH = "/inbound-mail/oauth/callback";
export const POLL_INTERVAL_MS = 600_000;

/** May connect and manage the mailboxes of a tenant of its own. */
export const mailAdmin = () => userOfNewTenant(["TenantAdmin", "SystemAdmin"]);

export const systemAdminOf = ({ tenantId }: Pick<SessionUser, "tenantId">) =>
  createSystemUser(tenantId, [ROLES.SystemAdmin]);

type AccountOverrides = {
  readonly provider?: string;
  readonly authMethod?: "password" | "oauth";
  readonly displayName?: string;
  readonly address?: string;
  readonly scope?: "shared" | "user";
  readonly ownerUserIdOverride?: string | null;
};
export const accountPayload = (overrides: AccountOverrides = {}) => ({
  provider: "inmemory",
  authMethod: "password",
  displayName: "Team-Inbox",
  address: "inbox@tenant.example",
  scope: "shared",
  ...overrides,
});

export const rawMsg = (
  overrides: Partial<RawInboundMessage> & { providerMessageId: string },
): RawInboundMessage => ({
  messageIdHeader: `${overrides.providerMessageId}@example.com`,
  providerThreadId: null,
  references: [],
  from: "sender@example.com",
  to: ["inbox@tenant.example"],
  cc: [],
  subject: `Subject ${overrides.providerMessageId}`,
  snippet: "snippet",
  receivedAtIso: "2026-07-15T10:00:00Z",
  rawMime: null,
  scope: "inbox",
  ...overrides,
});

export const mimeOf = (text: string) =>
  new TextEncoder().encode(`From: a@example.com\r\n\r\n${text}`);

/** The clock that buckets ingest failures: the supervisor counts one per mail and poll interval. */
export function intervalClock() {
  const clock = createManualClock(Temporal.Instant.fromEpochMilliseconds(POLL_INTERVAL_MS + 1));
  const nextInterval = () => clock.advance({ milliseconds: POLL_INTERVAL_MS });
  return { now: clock.now, nextInterval };
}

export type MailWrite = Parameters<DispatchWrite>[0];

export const isIngest = ({ handlerQn }: MailWrite) =>
  handlerQn === InboundMailFoundationHandlers.ingestMessage;

/** Fails the ingest of matching mails; `headerOnly` marks the header import of a quarantine. */
export const failIngestWhen =
  (shouldFail: (providerMessageId: string, headerOnly: boolean) => boolean) =>
  (write: DispatchWrite): DispatchWrite =>
  async (args) => {
    const { providerMessageId, contentUnavailableReason } = args.payload as {
      providerMessageId: string;
      contentUnavailableReason?: string;
    };
    return isIngest(args) && shouldFail(providerMessageId, contentUnavailableReason !== undefined)
      ? { isSuccess: false, error: { code: "internal_error" } }
      : write(args);
  };

/** A mail provider with an always empty mailbox, except for what `plugin` brings. */
export const mailProviderFeature = (key: string, plugin: Partial<InboundMailProviderPlugin>) =>
  defineFeature(`inbound-provider-${key}`, (r) => {
    r.requires({ features: ["inbound-mail-foundation"] });
    r.applyExtension({
      name: INBOUND_MAIL_PROVIDER_EXTENSION,
      entity: key,
      verify: async () => {},
      fetch: async () => ({ messages: [], nextCursor: { offset: 0 }, hasMore: false }),
      ...plugin,
    });
  });

/** The code the provider hands to the callback is the address of the account that signed in. */
export const oauthFlow = (overrides: Partial<InboundOAuthFlow> = {}): InboundOAuthFlow => ({
  scopes: { receive: ["mail.read"] },
  buildAuthorizeUrl: async (_ctx, { state, redirectUri }) =>
    `https://oauth.test/authorize?${new URLSearchParams({ state, redirect_uri: redirectUri })}`,
  exchangeCode: async (_ctx, { code }) => {
    if (code === "fail-exchange") throw new Error("token endpoint unavailable");
    return {
      accessToken: "access-token",
      accountAddress: code,
      ...(code !== "no-refresh" && { refreshToken: "refresh-token-abc" }),
      expiresAt: "2099-01-01T00:00:00Z",
      scopesGranted: ["mail.read"],
    };
  },
  refreshAccessToken: async () => {
    throw new Error("this suite refreshes no token");
  },
  ...overrides,
});

type StorageDown = boolean | ((data: Uint8Array) => boolean);

function breakableFileProvider() {
  const provider = createInMemoryFileProvider();
  const state: { down: StorageDown } = { down: false };
  const failWhenDown = (data: Uint8Array | null) => {
    const { down } = state;
    const failing = typeof down === "function" ? data !== null && down(data) : down;
    if (failing) throw new Error("file storage is down");
  };
  const files: InMemoryFileProvider = {
    ...provider,
    write: async (key, data, mimeType) => {
      failWhenDown(data);
      return provider.write(key, data, mimeType);
    },
    writeStream: async (...args) => {
      failWhenDown(null);
      return provider.writeStream(...args);
    },
  };
  return { files, state };
}

// Delegates by hand: the adapter is a class instance with prototype methods.
function breakableKms() {
  const adapter = new InMemoryKmsAdapter();
  const state = { down: false };
  const failWhenDown = () => {
    if (state.down) throw new Error("kms is down");
  };
  const kms: LocalKeyKmsAdapter = {
    capabilities: adapter.capabilities,
    createKey: async (subject) => {
      failWhenDown();
      return adapter.createKey(subject);
    },
    getKey: async (subject) => {
      failWhenDown();
      return adapter.getKey(subject);
    },
    eraseKey: (subject) => adapter.eraseKey(subject),
    health: () => adapter.health(),
  };
  return { kms, state };
}

type MailboxState = {
  readonly status: string;
  readonly lastError: string | null;
  /** Message ids of the imported mails without "@example.com", sorted. */
  readonly messages: readonly string[];
  readonly cursors: number;
  readonly quarantined: readonly string[];
  readonly failures: readonly number[];
};
/** What `mailboxOf` returns for an account that has not polled yet, except for `changes`. */
export const mailbox = (changes: Partial<MailboxState> = {}): MailboxState => ({
  status: "active",
  lastError: null,
  messages: [],
  cursors: 0,
  quarantined: [],
  failures: [],
  ...changes,
});
export const syncedMailbox = (...messages: readonly string[]) => mailbox({ messages, cursors: 1 });

export type ListedAccount = {
  readonly id: string;
  readonly address: string;
  readonly displayName: string;
  readonly status: string;
  readonly lastError: string | null;
  readonly ownerUserId: string | null;
  readonly reactivateVia: string | null;
  readonly quarantinedCount: number;
};

export type SupervisorOverrides = Partial<InboundMailSupervisorDeps> & {
  /** Wraps the supervisor's own writes, e.g. to make ingest fail. */
  readonly wrapWrite?: (write: DispatchWrite) => DispatchWrite;
};

export function mailStackForSuite(
  options: Pick<Partial<TestStackOptions>, "jobs" | "dbPoolMax"> & {
    readonly features?: readonly FeatureDefinition[];
    readonly roles?: InboundMailRoleOptions;
    readonly oauthProvider?: Partial<InboundMailProviderPlugin>;
    readonly oauthTokens?: InboundMailConnectRoutesOptions["oauthTokens"];
    readonly withoutFiles?: boolean;
    readonly withoutSecrets?: boolean;
  } = {},
) {
  const {
    features = [],
    roles,
    oauthProvider,
    oauthTokens,
    withoutFiles,
    withoutSecrets,
  } = options;
  const storage = breakableFileProvider();
  const keyStore = breakableKms();
  const masterKey = createTestMasterKeyProvider();
  const masterKeyProvider = createMutableMasterKeyProvider(masterKey);
  const wrapDek = () => Promise.reject(new Error("master key unavailable"));
  const supervisors: InboundMailSupervisor[] = [];

  const stack = setupTestStackForSuite(() => {
    resetBlindIndexKeyForTests();
    return {
      features: [
        ...tenantLifecycleFeatures(),
        ...(withoutSecrets ? [] : [createSecretsFeature()]),
        ...(withoutFiles ? [] : [createFilesFeature()]),
        createInboundMailFoundationFeature(roles),
        createInboundProviderInMemoryFeature(),
        mailProviderFeature(OAUTH_PROVIDER_KEY, { oauth: oauthFlow(), ...oauthProvider }),
        ...features,
      ],
      ...(options.jobs && { jobs: options.jobs }),
      ...(options.dbPoolMax && { dbPoolMax: options.dbPoolMax }),
      ...(!withoutFiles && { files: { storageProvider: storage.files } }),
      ...(!withoutSecrets && {
        masterKeyProvider,
        extraContext: ({ db, registry }) => ({
          secrets: createSecretsContext({ db, masterKeyProvider, registry }),
        }),
      }),
      extraRoutes: createInboundMailConnectRoutes({
        stateSecret: "inbound-mail-connect-test-state-secret-32b",
        callbackUrl: CALLBACK_URL,
        ...(oauthTokens && { oauthTokens }),
      }),
    };
  });

  // Per test, not per suite: a second stack in the same file brings a key store of its own.
  beforeEach(() => {
    configurePiiSubjectKms(keyStore.kms);
    resetInboundInMemory();
    storage.state.down = false;
    keyStore.state.down = false;
    masterKeyProvider.replace(masterKey);
  });
  afterEach(async () => {
    await Promise.all(supervisors.splice(0).map((supervisor) => supervisor.stop()));
  });
  afterAll(resetPiiSubjectKmsForTests);

  /** The stack's own secret store, for credentials written outside a request. */
  const secrets = () =>
    createSecretsContext({ db: stack.db, masterKeyProvider, registry: stack.registry });

  const dispatchWrite: DispatchWrite = ({ handlerQn, payload, tenantId }) =>
    stack.dispatcher.write(handlerQn, payload, systemAdminOf({ tenantId } as SessionUser));

  const connect = async (user: SessionUser, overrides?: AccountOverrides) => {
    const { connectAccount } = InboundMailFoundationHandlers;
    const connected = await stack.http.writeOk<{ accountId: string }>(
      connectAccount,
      accountPayload(overrides),
      user,
    );
    return connected.accountId;
  };

  const rowsOf = (accountId: string) => ({
    messages: () => selectMany(stack.db, inboundMessagesProjectionTable, { accountId }),
    cursors: () => selectMany(stack.db, syncCursorTable, { accountId }),
    quarantined: () => selectMany(stack.db, quarantineTable, { accountId }),
    failures: () => selectMany(stack.db, ingestFailureTable, { accountId }),
  });

  const accountRow = async (id: string) => {
    const [row] = await selectMany(stack.db, mailAccountsProjectionTable, { id });
    if (!row) throw new Error(`no mail account ${id}`);
    return row;
  };

  const getConnect = async (query: Record<string, string>, user?: SessionUser) =>
    stack.app.request(`${CONNECT_PATH}?${new URLSearchParams(query)}`, {
      headers: user ? { Authorization: `Bearer ${await stack.jwt.sign(user)}` } : {},
      redirect: "manual",
    });

  const getCallback = async (query: Record<string, string>, cookie = "") =>
    stack.app.request(`${CALLBACK_PATH}?${new URLSearchParams(query)}`, {
      headers: { Cookie: cookie },
    });

  return {
    stack,
    files: storage.files,
    secrets,
    dispatchWrite,
    connect,
    rowsOf,
    accountRow,
    getConnect,
    getCallback,

    /** All file writes fail (true), or only those of matching bytes. */
    setFileStorageDown: (down: StorageDown) => {
      storage.state.down = down;
    },
    setKmsDown: (down: boolean) => {
      keyStore.state.down = down;
    },
    setSecretWritesDown: (down: boolean) =>
      masterKeyProvider.replace(down ? { ...masterKey, wrapDek } : masterKey),

    storeCredential: ({ id, tenantId }: SessionUser, accountId: string, value = "credential") =>
      secrets().set(tenantId, inboundCredentialSecretKey(accountId), value, { updatedBy: id }),
    disconnect: (user: SessionUser, accountId: string) =>
      stack.http.writeOk(InboundMailFoundationHandlers.disconnectAccount, { accountId }, user),
    reactivate: (user: SessionUser, accountId: string) =>
      stack.http.write(InboundMailFoundationHandlers.reactivateAccount, { accountId }, user),
    /** Status, last error and watch state are system-only: this is how the supervisor sets them. */
    updateAsSystem: async (user: SessionUser, payload: Record<string, unknown>) => {
      const { updateAccount } = InboundMailFoundationHandlers;
      const { tenantId } = user;
      const written = await dispatchWrite({ handlerQn: updateAccount, payload, tenantId });
      if (!written.isSuccess) throw new Error(`update-account: ${JSON.stringify(written.error)}`);
    },

    seed: async (
      accountId: string,
      providerMessageId: string,
      extra?: Partial<RawInboundMessage>,
    ) => seedInboundMessage(accountId, rawMsg({ providerMessageId, ...extra })),

    /** A supervisor that polls only when the test says so; it is stopped after the test. */
    supervisor: ({ wrapWrite, ...overrides }: SupervisorOverrides = {}) => {
      const supervisor = createInboundMailSupervisor({
        providerCtx: {
          registry: stack.registry,
          ...(!withoutSecrets && { secrets: secrets() }),
        },
        db: stack.unscopedDb,
        dispatchWrite: wrapWrite ? wrapWrite(dispatchWrite) : dispatchWrite,
        pollIntervalMs: POLL_INTERVAL_MS,
        watchBackoffInitialMs: 50,
        watchBackoffMaxMs: 200,
        lock: createDistributedLock(stack.redis.redis, "test-watch-lease:"),
        ...overrides,
      });
      supervisors.push(supervisor);
      return supervisor;
    },

    mailboxOf: async (accountId: string): Promise<MailboxState> => {
      const { messages, cursors, quarantined, failures } = rowsOf(accountId);
      const { status, lastError } = await accountRow(accountId);
      return {
        status: String(status),
        lastError: lastError ? String(lastError) : null,
        messages: (await messages())
          .map((row) => String(row["messageIdHeader"]).replace("@example.com", ""))
          .sort(),
        cursors: (await cursors()).length,
        quarantined: (await quarantined())
          .map((row) => `${row["providerMessageId"]} ${row["reasonCode"]}`)
          .sort(),
        failures: (await failures()).map((row) => Number(row["failureCount"])),
      };
    },

    /** The mailboxes `user` sees in the account list, by id. */
    listedAccounts: async (user: SessionUser) => {
      const { listAccounts } = InboundMailFoundationQueries;
      const { rows } = await stack.http.queryOk<{ rows: ListedAccount[] }>(listAccounts, {}, user);
      return new Map(rows.map((row) => [row.id, row]));
    },

    /** Connects as `user`, whose browser returns from the provider signed in as `signedInAs`. */
    connectViaOauth: async (
      user: SessionUser,
      address: string,
      { scope = "user", signedInAs = address } = {},
    ) => {
      const query = { provider: OAUTH_PROVIDER_KEY, scope, mailbox: address };
      const redirect = await getConnect(query, user);
      return getCallback(
        { code: signedInAs, state: stateFrom(redirect) },
        bindingCookieFrom(redirect),
      );
    },
  };
}

/** The "name=value" pair a browser sends back to the callback. */
export const bindingCookieFrom = (redirect: Response) =>
  redirect.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${OAUTH_BROWSER_BINDING_COOKIE}=`))
    ?.split(";")[0] ?? "";

export const stateFrom = (redirect: Response) =>
  new URL(redirect.headers.get("location") ?? "").searchParams.get("state") ?? "";
