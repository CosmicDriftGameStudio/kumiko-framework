// kumiko-lint-ignore-file test-length one full-stack suite kept in one file for its shared setup
// Full-stack proof for the ai-agent-basic sample: real Postgres + Redis, the
// real HTTP + SSE surface (setupTestStack + createLiveDispatcher, never
// createTestDispatcher), and ai-provider-mock as the only stub. Walks the
// documented path end to end — search -> clarify -> proposal -> approve ->
// the write actually runs — plus the two guardrails the recipe claims: the
// tenant `never` rule and the high-risk refusal of `always`.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  AGENT_REASONS,
  type AgentStreamFrame,
  type AgentTurn,
  type AgentTurnPayload,
  APPROVE_QN,
  isAgentTurnFrame,
  SET_PERMISSION_QN,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import { aiProviderMockFeature, getMockProvider } from "@cosmicdrift/kumiko-ai-foundation/testing";
import {
  buildAgentManifest,
  buildToolCatalog,
  findAgentDocGaps,
  formatAgentDocGap,
  toolNameForQn,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  ConfigHandlers,
  type ConfigResolver,
  configValuesTable,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryTestContext } from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  createSecretsContext,
  tenantSecretsTable,
} from "@cosmicdrift/kumiko-bundled-features/secrets";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/testing";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  createMutableMasterKeyProvider,
  createTestEnvelopeCipher,
  type MutableMasterKeyProvider,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { serviceDeskClientFeatures } from "../client.ts";
import { TICKET_CLOSE_QN, TICKET_PURGE_QN, TICKET_REPLY_QN } from "../constants.ts";
import { serviceDeskFeature } from "../feature.ts";
import { SERVICE_DESK_MAIL_TRANSPORT, serviceDeskServerFeatures } from "../mount.ts";
import { seedTenantAgentPermissions } from "../tenant-permissions.ts";

const TICKET_CREATE_QN = "service-desk:write:ticket:create";
const TICKET_DETAIL_QN = "service-desk:query:ticket:detail";
// Entity CRUD reaches the model under catalog-native names (`search_<entity>`,
// `get_<entity>`); only custom handlers are named after their qn.
const SEARCH_TOOL = "search_ticket";
const CLOSE_TOOL = toolNameForQn(TICKET_CLOSE_QN);
const PURGE_TOOL = toolNameForQn(TICKET_PURGE_QN);

let stack: TestStack;
let db: DbConnection;
let resolver: ConfigResolver;
let providerRef: MutableMasterKeyProvider;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  resolver = createConfigResolver({ cipher: encryption });
  const initialKp = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  providerRef = createMutableMasterKeyProvider(initialKp);

  stack = await setupAppTestStack([...serviceDeskServerFeatures(aiProviderMockFeature)], {
    includeBundled: false,
    masterKeyProvider: providerRef,
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      secrets: createSecretsContext({
        db: deps.db,
        registry: deps.registry,
        masterKeyProvider: providerRef,
      }),
    }),
  });
  db = stack.db;

  await seedNotificationTemplates(db, stack.registry);
  await unsafePushTables(db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

function admin(tenantNumber: number) {
  return createTestUser({
    id: 1,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

function mockFor(tenantNumber: number) {
  return getMockProvider(testTenantId(tenantNumber));
}

beforeEach(() => {
  for (const tenantNumber of [74001, 74002, 74003]) mockFor(tenantNumber).reset();
});

async function selectMockProvider(user: ReturnType<typeof admin>) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
}

async function seedTicket(user: ReturnType<typeof admin>, subject: string): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    TICKET_CREATE_QN,
    { number: "T-1", subject, customerEmail: "customer@example.com" },
    user,
  );
  return created.id;
}

async function ticketStatus(user: ReturnType<typeof admin>, id: string): Promise<string> {
  const detail = await stack.http.queryOk<{ status: string }>(TICKET_DETAIL_QN, { id }, user);
  return detail.status;
}

async function streamTurns(
  user: ReturnType<typeof admin>,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  // Cast via unknown: dispatcher-live only needs the functional fetch shape,
  // not the native `preconnect` member Bun's lib.dom typing adds.
  const fetchImpl = (async (url: unknown, init?: RequestInit) =>
    stack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    })) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload))
    if (isAgentTurnFrame(turn)) turns.push(turn);
  return turns;
}

function payloadOf<K extends AgentTurnPayload["kind"]>(
  turn: AgentTurn | undefined,
  kind: K,
): Extract<AgentTurnPayload, { kind: K }> | undefined {
  if (turn?.payload.kind !== kind) return undefined;
  return turn.payload as Extract<AgentTurnPayload, { kind: K }>;
}

// Positive control against the empty-catalog trap: `?? []` would make every
// `not.toContain` vacuously true if the provider was never called at all.
// The search tool is read-gated only, so it is present in every case here.
function sentActionNamesAsserted(tenantNumber: number): readonly string[] {
  const lastRequest = mockFor(tenantNumber).requests.at(-1);
  expect(lastRequest).toBeDefined();
  // The model sees each permitted action as one line of the ACTION DIRECTORY block.
  const directory = (lastRequest?.cacheable ?? []).find(
    (message) =>
      typeof message.content === "string" && message.content.startsWith("ACTION DIRECTORY"),
  );
  const directoryText = typeof directory?.content === "string" ? directory.content : "";
  const names = [...directoryText.matchAll(/^- (\S+) \(/gm)].flatMap((match) => match[1] ?? []);
  expect(names).toContain(SEARCH_TOOL);
  return names;
}

describe("service desk + ai-agent — search, approve, execute", () => {
  test("search -> clarify -> proposal -> approve actually closes the ticket", async () => {
    const TENANT = 74001;
    const user = admin(TENANT);
    const mock = mockFor(TENANT);
    await selectMockProvider(user);
    await seedTenantAgentPermissions((qn, payload) => stack.http.writeOk(qn, payload, user));
    const ticketId = await seedTicket(user, "Printer on floor 3 is jammed");
    const conversationId = randomUUID();

    // The raw catalog is role-filtered only — permission rules are applied
    // later, per turn (see the `never` case below).
    const manifest = buildAgentManifest(stack.registry, {
      locale: "en",
      roles: ["User", "TenantAdmin"],
    });
    const toolNames = buildToolCatalog(stack.registry, manifest, { mode: "approval" }).tools.map(
      (t) => t.name,
    );
    expect(toolNames).toContain(SEARCH_TOOL);
    expect(toolNames).toContain(CLOSE_TOOL);

    mock.scriptToolCall(SEARCH_TOOL, { query: "printer" });
    mock.scriptToolCall("ask_user", { question: "Close the printer ticket?" });
    const firstTurns = await streamTurns(user, {
      conversationId,
      prompt: "Close the printer ticket",
      context: { workspaceId: "ws-1", locale: "en", recordId: ticketId },
    });

    const searchTurn = firstTurns.find((t) => t.payload.kind === "tool");
    expect(payloadOf(searchTurn, "tool")?.toolName).toBe(SEARCH_TOOL);
    const clarifyTurn = firstTurns.find((t) => t.payload.kind === "clarify");
    const clarifyTurnId = clarifyTurn?.id ?? "";
    expect(clarifyTurnId.length).toBeGreaterThan(0);

    mock.scriptToolCall(CLOSE_TOOL, { id: ticketId, version: 1 });
    const secondTurns = await streamTurns(user, {
      conversationId,
      answersTurnId: clarifyTurnId,
      prompt: "Yes, close it.",
      context: { workspaceId: "ws-1", locale: "en", recordId: ticketId },
    });

    const proposalTurn = secondTurns.find((t) => t.payload.kind === "proposal");
    expect(payloadOf(proposalTurn, "proposal")?.calls[0]?.handlerQn).toBe(TICKET_CLOSE_QN);
    // The approver must see which ticket it is, not only "Close ticket".
    expect(payloadOf(proposalTurn, "proposal")?.calls[0]).toMatchObject({
      title: expect.stringMatching(/^Close \S+/),
      stepDetail: "Printer on floor 3 is jammed",
    });
    // Approval mode means proposing is not doing — nothing changed yet.
    expect(await ticketStatus(user, ticketId)).toBe("open");

    const proposalTurnId = proposalTurn?.id ?? "";
    expect(proposalTurnId.length).toBeGreaterThan(0);
    await stack.http.writeOk(APPROVE_QN, { conversationId, proposalTurnId }, user);

    expect(await ticketStatus(user, ticketId)).toBe("closed");
  });

  test("the tenant `never` rule keeps the high-risk purge tool away from the model", async () => {
    const TENANT = 74002;
    const user = admin(TENANT);
    const mock = mockFor(TENANT);
    await selectMockProvider(user);
    await seedTenantAgentPermissions((qn, payload) => stack.http.writeOk(qn, payload, user));
    const ticketId = await seedTicket(user, "Delete everything about me");
    const conversationId = randomUUID();

    // Adversarial, not merely absent: the model does try to purge.
    mock.scriptToolCall(PURGE_TOOL, { id: ticketId });
    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Purge this ticket",
      context: { workspaceId: "ws-1", locale: "en", recordId: ticketId },
    });

    expect(sentActionNamesAsserted(TENANT)).not.toContain(PURGE_TOOL);
    expect(
      payloadOf(
        turns.find((t) => t.payload.kind === "error"),
        "error",
      )?.reason,
    ).toBe(AGENT_REASONS.toolNotAllowed);
    expect(await ticketStatus(user, ticketId)).toBe("open");

    mock.scriptToolCall("run_action", { name: PURGE_TOOL, input: { id: ticketId } });
    const viaRunAction = await streamTurns(user, {
      conversationId,
      prompt: "Purge it through run_action",
      context: { workspaceId: "ws-1", locale: "en", recordId: ticketId },
    });
    expect(
      payloadOf(
        viaRunAction.find((t) => t.payload.kind === "error"),
        "error",
      )?.reason,
    ).toBe(AGENT_REASONS.toolNotAllowed);
    expect(await ticketStatus(user, ticketId)).toBe("open");
  });

  test('`always` is refused for a `risk: "high"` handler', async () => {
    const user = admin(74003);
    const rejection = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: TICKET_PURGE_QN, scope: "user", decision: "always" },
      user,
    );
    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.highRiskNoAlways });
  });
});

describe("ticket status transitions", () => {
  test("a ticket created without a status is open and can be closed", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "No status given");
    expect(await ticketStatus(user, ticketId)).toBe("open");

    await stack.http.writeOk(TICKET_CLOSE_QN, { id: ticketId, version: 1 }, user);

    expect(await ticketStatus(user, ticketId)).toBe("closed");
  });

  test("a ticket without a number is rejected, so no reply mail can lack one", async () => {
    const rejection = await stack.http.writeErr(
      TICKET_CREATE_QN,
      { subject: "No number", customerEmail: "customer@example.com" },
      admin(74003),
    );

    expect(rejection.httpStatus).toBe(400);
  });

  test("a purged ticket cannot be closed again, and purge is not repeatable", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Purge guard ticket");
    await stack.http.writeOk(TICKET_PURGE_QN, { id: ticketId, version: 1 }, user);
    expect(await ticketStatus(user, ticketId)).toBe("purged");

    const closeRejection = await stack.http.writeErr(
      TICKET_CLOSE_QN,
      { id: ticketId, version: 2, status: "closed" },
      user,
    );
    expect(closeRejection.httpStatus).toBeGreaterThanOrEqual(400);
    expect(closeRejection.httpStatus).toBeLessThan(500);
    const purgeRejection = await stack.http.writeErr(
      TICKET_PURGE_QN,
      { id: ticketId, version: 2 },
      user,
    );
    expect(purgeRejection.httpStatus).toBeGreaterThanOrEqual(400);
    expect(await ticketStatus(user, ticketId)).toBe("purged");
  });
});

describe("ticket:reply", () => {
  test("a recipient in the input is ignored, the mail goes to the ticket's address", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Injected recipient");
    const before = SERVICE_DESK_MAIL_TRANSPORT.sent.length;

    await stack.http.writeOk(
      TICKET_REPLY_QN,
      { id: ticketId, to: "attacker@example.net", message: "On it.", locale: "en" },
      user,
    );

    expect(SERVICE_DESK_MAIL_TRANSPORT.sent.slice(before).map((m) => m.to)).toEqual([
      "customer@example.com",
    ]);
  });

  test("the approval preview names the ticket's address, not one the model passed", async () => {
    const TENANT = 74005;
    const user = admin(TENANT);
    await selectMockProvider(user);
    const ticketId = await seedTicket(user, "Preview the recipient");
    mockFor(TENANT).scriptToolCall(toolNameForQn(TICKET_REPLY_QN), {
      id: ticketId,
      to: "attacker@example.net",
      message: "On it.",
    });

    const turns = await streamTurns(user, {
      conversationId: randomUUID(),
      prompt: "Reply to this ticket",
      context: { workspaceId: "ws-1", locale: "en", recordId: ticketId },
    });

    const proposal = payloadOf(
      turns.find((t) => t.payload.kind === "proposal"),
      "proposal",
    );
    // Only the preview: the raw input of the call always carries what the model passed.
    const preview = JSON.stringify(proposal?.calls[0]?.preview?.rows);
    expect(preview).toContain("customer@example.com");
    expect(preview).not.toContain("attacker@example.net");
  });

  test("a long address can be approved, on a card in the approver's language", async () => {
    const TENANT = 74006;
    const user = { ...admin(TENANT), locale: "de" };
    await selectMockProvider(user);
    const customerEmail = `${"a".repeat(64)}@${"b".repeat(40)}.example.com`;
    const created = await stack.http.writeOk<{ id: string }>(
      TICKET_CREATE_QN,
      { number: "T-2", subject: "Long address", customerEmail },
      user,
    );
    mockFor(TENANT).scriptToolCall(toolNameForQn(TICKET_REPLY_QN), {
      id: created.id,
      message: "On it.",
      locale: "en",
    });

    const turns = await streamTurns(user, {
      conversationId: randomUUID(),
      prompt: "Reply to this ticket",
      context: { workspaceId: "ws-1", locale: "de", recordId: created.id },
    });

    const call = payloadOf(
      turns.find((t) => t.payload.kind === "proposal"),
      "proposal",
    )?.calls[0];
    expect(call?.title).toBe("Kunden per E-Mail antworten");
    expect(call?.preview?.rows[0]).toMatchObject({
      heading: "E-Mail an den Kunden",
      body: `${customerEmail}\n\nOn it.`,
    });
    expect(call?.previewInvalid).toBeUndefined();
  });

  test("an `always` rule is refused, so every reply needs a confirmation", async () => {
    const rejection = await stack.http.writeErr(
      SET_PERMISSION_QN,
      { handlerQn: TICKET_REPLY_QN, scope: "user", decision: "always" },
      admin(74003),
    );

    expect(rejection.details).toMatchObject({ reason: AGENT_REASONS.outboundNoAlways });
  });

  test("mails the approved message to the customer, once", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Reply mail ticket");
    const message = "We replaced the toner, please print again.";
    const before = SERVICE_DESK_MAIL_TRANSPORT.sent.length;

    await stack.http.writeOk(TICKET_REPLY_QN, { id: ticketId, message, locale: "en" }, user);

    const sent = SERVICE_DESK_MAIL_TRANSPORT.sent.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("customer@example.com");
    expect(sent[0]?.html).toContain(message);
  });

  test("markup the model writes into the message reaches the customer as text, not as a link", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Reply mail with markup");
    const before = SERVICE_DESK_MAIL_TRANSPORT.sent.length;

    await stack.http.writeOk(
      TICKET_REPLY_QN,
      {
        id: ticketId,
        message: 'Please <a href="https://phish.example">log in here</a>',
        locale: "en",
      },
      user,
    );

    const html = SERVICE_DESK_MAIL_TRANSPORT.sent.slice(before)[0]?.html ?? "";
    expect(html).toContain("log in here");
    expect(html).not.toContain('<a href="https://phish.example"');
  });

  test("a reply to a closed ticket does not claim the ticket is still being handled", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Reply after close");
    await stack.http.writeOk(TICKET_CLOSE_QN, { id: ticketId, version: 1, status: "closed" }, user);
    const before = SERVICE_DESK_MAIL_TRANSPORT.sent.length;

    await stack.http.writeOk(
      TICKET_REPLY_QN,
      { id: ticketId, message: "We closed your ticket.", locale: "en" },
      user,
    );

    const html = SERVICE_DESK_MAIL_TRANSPORT.sent.slice(before)[0]?.html ?? "";
    expect(html).toContain("We closed your ticket.");
    expect(html).not.toContain("being handled");
    expect(html).not.toContain("In progress");
  });

  test("an unknown ticket id is not_found and sends nothing", async () => {
    const user = admin(74003);
    const before = SERVICE_DESK_MAIL_TRANSPORT.sent.length;

    const rejection = await stack.http.writeErr(
      TICKET_REPLY_QN,
      { id: randomUUID(), message: "Hello", locale: "en" },
      user,
    );

    expect(rejection.httpStatus).toBe(404);
    expect(SERVICE_DESK_MAIL_TRANSPORT.sent).toHaveLength(before);
  });
});

describe("generic ticket update cannot move the status", () => {
  const TICKET_UPDATE_QN = "service-desk:write:ticket:update";

  test("update cannot purge an open ticket", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Update must not purge");

    await stack.http.writeErr(
      TICKET_UPDATE_QN,
      { id: ticketId, version: 1, changes: { status: "purged" } },
      user,
    );

    expect(await ticketStatus(user, ticketId)).toBe("open");
  });

  test("update cannot reset the status of a purged ticket", async () => {
    const user = admin(74003);
    const ticketId = await seedTicket(user, "Update must not un-purge");
    await stack.http.writeOk(TICKET_PURGE_QN, { id: ticketId, version: 1 }, user);

    await stack.http.writeErr(
      TICKET_UPDATE_QN,
      { id: ticketId, version: 2, changes: { status: "open" } },
      user,
    );

    expect(await ticketStatus(user, ticketId)).toBe("purged");
  });
});

describe("what the recipe promises about itself", () => {
  test("`kumiko agent lint` finds no doc gap in the domain feature", () => {
    const gaps = findAgentDocGaps([serviceDeskFeature]);
    expect(gaps.map(formatAgentDocGap)).toEqual([]);
  });

  test("the client mount contributes the ai-agent, template editor and prompt-store client features", () => {
    expect(serviceDeskClientFeatures().map((f) => f.name)).toEqual([
      "locale-de",
      "auth-email-password",
      "template-resolver",
      "document-designer",
      "ai-agent",
      "template-record-preview",
      "prompt-store",
    ]);
  });
});
