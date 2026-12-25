// The demo app without a model key: the mounted default mock provider must lead from a
// "close this ticket" message to an approval card, and applying it must close the ticket.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  type AgentStreamFrame,
  type AgentTurn,
  APPROVE_QN,
  isAgentTurnFrame,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import { fetchStub } from "@cosmicdrift/kumiko-ai-foundation/testing";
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
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { TICKET_CLOSE_QN } from "../constants.ts";
import { serviceDeskServerFeatures } from "../mount.ts";
import { seedTenantAgentPermissions } from "../tenant-permissions.ts";

let stack: TestStack;
let resolver: ConfigResolver;

const user = createTestUser({
  id: 1,
  tenantId: testTenantId(74101),
  roles: ["User", "TenantAdmin"],
});

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  resolver = createConfigResolver({ cipher: encryption });
  const masterKeyProvider = createEnvMasterKeyProvider({
    env: {
      KUMIKO_SECRETS_MASTER_KEY_V1: randomBytes(32).toString("base64"),
      KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    },
  });
  stack = await setupAppTestStack([...serviceDeskServerFeatures()], {
    includeBundled: false,
    masterKeyProvider,
    extraContext: (deps) => ({
      ...createDeliveryTestContext(deps),
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(deps.registry, resolver),
      secrets: createSecretsContext({
        db: deps.db,
        registry: deps.registry,
        masterKeyProvider,
      }),
    }),
  });
  await unsafePushTables(stack.db, { configValuesTable, tenant_secrets: tenantSecretsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

async function streamTurns(
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = fetchStub((url, init) =>
    stack.app.request(url, {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    }),
  );
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload))
    if (isAgentTurnFrame(turn)) turns.push(turn);
  return turns;
}

describe("demo mock provider", () => {
  test('"Close this ticket" proposes the close, and applying it closes the ticket', async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "mock" },
      user,
    );
    await seedTenantAgentPermissions((qn, payload) => stack.http.writeOk(qn, payload, user));
    const { id } = await stack.http.writeOk<{ id: string }>(
      "service-desk:write:ticket:create",
      { number: "T-1041", subject: "Printer jammed", customerEmail: "customer@example.com" },
      user,
    );
    const conversationId = randomUUID();
    const ticketStatus = async () =>
      (
        await stack.http.queryOk<{ status: string }>(
          "service-desk:query:ticket:detail",
          { id },
          user,
        )
      ).status;

    const turns = await streamTurns({
      conversationId,
      prompt: "Close this ticket",
      context: { workspaceId: "ws-1", locale: "en", recordId: id },
    });

    const proposal = turns.find((turn) => turn.payload.kind === "proposal");
    expect(proposal?.payload).toMatchObject({ calls: [{ handlerQn: TICKET_CLOSE_QN }] });
    expect(await ticketStatus()).toBe("open");

    await stack.http.writeOk(APPROVE_QN, { conversationId, proposalTurnId: proposal?.id }, user);

    expect(await ticketStatus()).toBe("closed");
  });
});
