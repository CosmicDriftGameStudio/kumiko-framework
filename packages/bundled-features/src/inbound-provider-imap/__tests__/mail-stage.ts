// The stack all mailbox suites share: the IMAP provider on the mail foundation, with greenmail as
// the mail server. CI starts greenmail through .github/actions/kumiko-services/start.sh; locally:
//   docker run -d --name cdgs-greenmail -p 3025:3025 -p 3143:3143 -p 3993:3993 -p 4993:3993 \
//     -p 465:3465 -e GREENMAIL_OPTS="-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 \
//     -Dgreenmail.setup.starttlsenabled=false -Dgreenmail.users=testuser:testpass@example.com,\
//     quarantineuser:testpass@example.com,contentuser:testpass@example.com" \
//     greenmail/standalone:2.1.18
// Without it the login cases skip visibly, they never fake IMAP.

import { afterAll, afterEach, beforeAll } from "bun:test";
import { randomBytes } from "node:crypto";
import type { lookup } from "node:dns/promises";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createDistributedLock } from "@cosmicdrift/kumiko-framework/pipeline";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import {
  createTestEnvelopeCipher,
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
  withEnvForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import type { ImapFlow } from "imapflow";
import { createTransport } from "nodemailer";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createConfigAccessorFactory } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { MAIL_ALLOWED_PRIVATE_HOSTS_ENV_VAR } from "../../foundation-shared/index.ts";
import {
  createInboundMailFoundationFeature,
  createInboundMailSupervisor,
  InboundMailFoundationHandlers,
  InboundMailFoundationQueries,
  type InboundMailSupervisorDeps,
  inboundCredentialSecretKey,
  mailAccountsProjectionTable,
} from "../../inbound-mail-foundation/index.ts";
import { ReadinessQueries, ReadinessWrites } from "../../readiness/constants.ts";
import {
  createSecretsContext,
  createSecretsFeature,
  type StoredMetadata,
  tenantSecretsTable,
} from "../../secrets/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createInboundProviderImapFeature, setImapMailHostLookup } from "../feature.ts";
import { SMTP_IMPLICIT_TLS_PORT } from "../smtp-client.ts";
import { withMailbox } from "./greenmail-mailbox.ts";

export const IP_LITERAL_HOST = "127.0.0.1";
export const LIVE_HOST = process.env["IMAP_LIVE_HOST"] ?? IP_LITERAL_HOST;
// The default is a host name so the TLS connect has an SNI server name.
export const TLS_HOST = process.env["IMAP_LIVE_HOST"] ?? "localhost";
export const SEND_HOST = process.env["IMAP_SEND_HOST"] ?? "localhost";
export const IMAP_PORT = Number(process.env["IMAP_LIVE_PORT"] ?? 3143);
export const IMAPS_PORT = Number(process.env["IMAP_LIVE_TLS_PORT"] ?? 3993);
export const SEND_IMAPS_PORT = Number(process.env["IMAP_SEND_TLS_PORT"] ?? 4993);
export const SMTP_PORT = Number(process.env["IMAP_LIVE_SMTP_PORT"] ?? 3025);
export const SMTPS_PORT = SMTP_IMPLICIT_TLS_PORT;
export const MAIL_USER = "testuser";
export const PASSWORD = "testpass";
export const WRONG_PASSWORD = "not-the-password-4711";
export const ADDRESS = "testuser@example.com";

/** What the connect and reconnect forms send about the server. */
export const LOGIN_FORM = {
  host: TLS_HOST,
  port: IMAPS_PORT,
  user: MAIL_USER,
  password: PASSWORD,
  smtpPort: SMTPS_PORT,
};

/** The stored credential of a mailbox read over greenmail's plaintext port. */
export const plainCredential = (user: string, password = PASSWORD) => ({
  host: LIVE_HOST,
  port: IMAP_PORT,
  secure: false,
  user,
  password,
});

export const withInbox = <T>(user: string, work: (client: ImapFlow) => Promise<T>) =>
  withMailbox(plainCredential(user), async (client) => {
    await client.mailboxOpen("INBOX");
    return work(client);
  });

export async function sendTestMail(subject: string, text: string): Promise<void> {
  const transport = createTransport({ host: LIVE_HOST, port: SMTP_PORT, secure: false });
  await transport.sendMail({ from: "Sender <sender@example.com>", to: ADDRESS, subject, text });
  transport.close();
}

/** Mail hosts resolve through `resolve` until the end of the test. */
export const resolveMailHostsWith = (resolve: (hostname: string) => Promise<unknown>) =>
  setImapMailHostLookup(resolve as unknown as typeof lookup);

export const unresolvable = async (hostname: string): Promise<never> => {
  throw new Error(`ENOTFOUND ${hostname}`);
};

export const systemAdminOf = ({ tenantId }: Pick<SessionUser, "tenantId">) =>
  createSystemUser(tenantId, [ROLES.SystemAdmin]);

type AccountOverrides = {
  readonly provider?: string;
  readonly address?: string;
  readonly scope?: "shared" | "user";
  readonly ownerUserIdOverride?: string;
};
/** Payload of connect-account, which tries no login and stores no credential. */
export const accountPayload = (overrides: AccountOverrides = {}) => ({
  provider: "imap",
  authMethod: "password",
  displayName: "Office",
  address: ADDRESS,
  scope: "shared",
  ...overrides,
});

export type AccountRow = {
  readonly id: string;
  readonly status: string;
  readonly provider: string;
  readonly ownerUserId: string | null;
  readonly trustedAuthservId: string | null;
  readonly quarantinedCount: number;
};
type SecretRow = { readonly key: string; readonly metadata: StoredMetadata };
type ProbeRow = { readonly probe: string; readonly status: string; readonly targetId?: string };

export function mailStackForSuite(
  extra: Pick<Partial<TestStackOptions>, "jobs"> & {
    readonly features?: TestStackOptions["features"];
  } = {},
) {
  withEnvForSuite({
    // greenmail runs on a loopback address, which the host policy refuses for a tenant's server.
    [MAIL_ALLOWED_PRIVATE_HOSTS_ENV_VAR]: [LIVE_HOST, TLS_HOST, SEND_HOST, IP_LITERAL_HOST].join(),
    // greenmail serves TLS with a self-signed certificate; the provider itself always verifies.
    NODE_TLS_REJECT_UNAUTHORIZED: "0",
  });
  const cipher = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const configResolver = createConfigResolver({ cipher });
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  const stack = setupTestStackForSuite(() => {
    // With a blind index key left over from another file in the same worker, seedUser finds the
    // member by address, every tenant gets the same user and the per-user limit ends the file.
    resetBlindIndexKeyForTests();
    return {
      ...extra,
      features: [
        ...tenantLifecycleFeatures(),
        createSecretsFeature(),
        createFilesFeature(),
        createInboundMailFoundationFeature(),
        createUserFeature(),
        createInboundProviderImapFeature(),
        ...(extra.features ?? []),
      ],
      files: { storageProvider: createInMemoryFileProvider() },
      masterKeyProvider,
      extraContext: ({ db, registry }) => ({
        configResolver,
        configEncryption: cipher,
        configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
        secrets: createSecretsContext({ db, masterKeyProvider, registry }),
      }),
    };
  });
  beforeAll(() => configurePiiSubjectKms(new InMemoryKmsAdapter()));
  afterAll(() => resetPiiSubjectKmsForTests());
  afterEach(() => setImapMailHostLookup(undefined));

  const writeOk = <T>(type: string, payload: unknown, user: SessionUser) =>
    stack.http.writeOk<T>(type, payload, user);
  const queryOk = <T>(type: string, payload: unknown, user: SessionUser) =>
    stack.http.queryOk<T>(type, payload, user);
  const secrets = () =>
    createSecretsContext({ db: stack.db, masterKeyProvider, registry: stack.registry });

  async function connectAccount(user: SessionUser, overrides?: AccountOverrides): Promise<string> {
    const { accountId } = await writeOk<{ accountId: string }>(
      InboundMailFoundationHandlers.connectAccount,
      accountPayload(overrides),
      user,
    );
    return accountId;
  }
  const disconnect = (user: SessionUser, accountId: string) =>
    writeOk(InboundMailFoundationHandlers.disconnectAccount, { accountId }, user);
  const storeCredential = (user: SessionUser, accountId: string, credential: object) =>
    secrets().set(user.tenantId, inboundCredentialSecretKey(accountId), JSON.stringify(credential));

  // A supervisor syncs every account of the stack, so an inbox ends with its test.
  let openInboxes: { readonly user: SessionUser; readonly accountId: string }[] = [];
  afterEach(async () => {
    const ended = openInboxes;
    openInboxes = [];
    for (const { user, accountId } of ended) await disconnect(user, accountId);
  });

  return {
    stack,
    connectAccount,
    disconnect,
    storeCredential,

    /** A connected greenmail inbox the supervisor can read; without a password none is stored. */
    async connectInbox(
      user: SessionUser,
      mailUser: string,
      {
        password = PASSWORD,
        provider = "imap",
      }: { password?: string | null; provider?: string } = {},
    ): Promise<string> {
      const address = `${mailUser}@example.com`;
      const accountId = await connectAccount(user, { provider, address });
      openInboxes.push({ user, accountId });
      if (password !== null) {
        await storeCredential(user, accountId, plainCredential(mailUser, password));
      }
      return accountId;
    },

    async accountsOf(user: SessionUser): Promise<readonly AccountRow[]> {
      const { listAccounts } = InboundMailFoundationQueries;
      return (await queryOk<{ rows: AccountRow[] }>(listAccounts, {}, user)).rows;
    },
    secretsOf: ({ tenantId }: SessionUser) =>
      selectMany<SecretRow>(stack.db, tenantSecretsTable, { tenantId }),
    /** The stored account, also what the list leaves out. */
    async accountRow(accountId: string) {
      const [row] = await selectMany(stack.db, mailAccountsProjectionTable, { id: accountId });
      return row;
    },
    async subjectsOf(user: SessionUser, accountId: string) {
      const { listMessages } = InboundMailFoundationQueries;
      const { rows } = await queryOk<{ rows: { subject: string }[] }>(
        listMessages,
        { accountId },
        user,
      );
      return rows.map(({ subject }) => subject);
    },

    /** What the mailbox probe says, which logs in with the stored credential. Needs `jobs`. */
    async probedMailbox(user: SessionUser): Promise<ProbeRow | undefined> {
      await writeOk(ReadinessWrites.runProbes, {}, user);
      await stack.drainJobs();
      const { latestResults } = ReadinessQueries;
      const { rows } = await queryOk<{ rows: ProbeRow[] }>(latestResults, {}, user);
      return rows.find(({ probe }) => probe === "inbound-mail-foundation:probe:mailboxes");
    },

    /** Polls once an hour, so within a test only pollOnce(), the start and the watch import. */
    createSupervisor: (overrides: Partial<InboundMailSupervisorDeps> = {}) =>
      createInboundMailSupervisor({
        lock: createDistributedLock(stack.redis.redis, "test-watch-lease:"),
        // No auditUserId on purpose: the supervisor must supply the system identity itself,
        // otherwise IMAP credential reads throw.
        providerCtx: { registry: stack.registry, secrets: secrets() },
        db: stack.unscopedDb,
        dispatchWrite: ({ handlerQn, payload, tenantId }) =>
          stack.dispatcher.write(handlerQn, payload, systemAdminOf({ tenantId })),
        pollIntervalMs: 60 * 60 * 1000,
        ...overrides,
      }),
  };
}
