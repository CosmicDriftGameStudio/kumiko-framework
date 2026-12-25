import { type AgentTurn, TURN_STREAM_QN } from "@cosmicdrift/kumiko-ai-agent";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { type AgentStreamFrame, isAgentTurnFrame } from "../types.ts";

// resolveConfiguredMode (ai-agent's feature.ts) requires ctx.config, which
// the config-feature only wires up when configAccessorFactory is supplied
// via extraContext — createConfigFeature() alone isn't enough (matches
// ai-agent.integration.test.ts's own setupAppTestStack call).
export function configExtraContext({ registry }: { readonly registry: Registry }) {
  const resolver = createConfigResolver();
  return {
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  };
}

export function tenantUser(tenantNumber: number, userNumber: number, roles: readonly string[]) {
  return createTestUser({ id: userNumber, tenantId: testTenantId(tenantNumber), roles });
}

export type TestUser = ReturnType<typeof tenantUser>;

export const uploadedFileRefIds = new Map<string, string>();

export function attachPayload(attachmentId: string, conversationId: string) {
  const fileRefId = uploadedFileRefIds.get(attachmentId);
  if (fileRefId === undefined) throw new Error(`no upload recorded for ${attachmentId}`);
  return { attachmentId, fileRefId, conversationId };
}

export async function selectMockProviderOn(targetStack: TestStack, user: TestUser): Promise<void> {
  await targetStack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
}

export async function uploadFileTo(
  targetStack: TestStack,
  user: TestUser,
  attachmentId: string,
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
): Promise<{
  status: number;
  fileRefId: string | undefined;
  body: { error?: string } | undefined;
}> {
  const token = await targetStack.jwt.sign(user);
  const formData = new FormData();
  formData.append("file", new File([new Uint8Array(bytes)], fileName, { type: mimeType }));
  formData.append("entityType", "ai-agent-attachment");
  formData.append("fieldName", "file");
  const res = await targetStack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  const body = (await res
    .clone()
    .json()
    .catch(() => undefined)) as { id?: string; error?: string } | undefined;
  if (body?.id !== undefined) uploadedFileRefIds.set(attachmentId, body.id);
  return { status: res.status, fileRefId: body?.id, body };
}

export async function streamTurnsOn(
  targetStack: TestStack,
  user: TestUser,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await targetStack.jwt.sign(user);
  const csrfToken = "test-csrf-token";
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    return targetStack.app.request(String(url), {
      ...(init ?? {}),
      headers: {
        ...(init?.headers ?? {}),
        Cookie: `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`,
      },
    });
  }) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

// Real ZIP local-file-header + Central-Directory bytes with no
// "word/document.xml" entry (only word/styles.xml) — passes the upload route's
// ZIP-with-word/-entries check, but the test provider's structure check fails
// it deterministically (not a transient/retryable error).
export function buildZipWithoutDocumentXml(): Uint8Array {
  const name = "word/styles.xml";
  const nameBytes = Array.from(new TextEncoder().encode(name));
  const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
  const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
  const cdEntry = [
    ...u32(0x02014b50),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(0),
    ...u32(10),
    ...u16(nameBytes.length),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u16(0),
    ...u32(0),
    ...u32(0),
    ...nameBytes,
  ];
  const localHeaderPrefix = [0x50, 0x4b, 0x03, 0x04];
  const eocd = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(1),
    ...u16(1),
    ...u32(cdEntry.length),
    ...u32(localHeaderPrefix.length),
    ...u16(0),
  ];
  return new Uint8Array([...localHeaderPrefix, ...cdEntry, ...eocd]);
}
