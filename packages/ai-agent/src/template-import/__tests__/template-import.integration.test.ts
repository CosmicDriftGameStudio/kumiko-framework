// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A PDF template attached to the agent: the model sees its pages as images and takes an embedded logo over
// as an unattached file. The puppeteer service is a local stub; everything else runs through the real stack
// (HTTP, stream:turn with a scripted provider, approve).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import {
  type AgentTurn,
  AI_AGENT_MODE_CONFIG_KEY,
  APPROVE_QN,
  ATTACH_QN,
  aiAgentAttachmentEntity,
  aiAgentConversationEntity,
  aiAgentPermissionEntity,
  aiAgentToolCallEntity,
  aiAgentTurnEntity,
  CONVERSATION_TURNS_QN,
  createAiAgentAttachmentsFeature,
  createAiAgentFeature,
  TURN_STREAM_QN,
} from "@cosmicdrift/kumiko-ai-agent";
import {
  aiFoundationFeature,
  createMockProvider,
  type MockProvider,
  singleModelPlugin,
} from "@cosmicdrift/kumiko-ai-foundation";
import { toolNameForQn } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import {
  ConfigHandlers,
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import {
  AGENT_IMAGES_RESULT_KEY,
  createRendererPuppeteerClientFeature,
  RendererPuppeteerClientQueries,
} from "@cosmicdrift/kumiko-bundled-features/renderer-puppeteer-client";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantFeature, tenantEntity } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { type DbConnection, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  fileRefsTable,
  type InMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { promptStoreFeature, promptTemplateVersionEntity } from "@cosmicdrift/kumiko-prompt-store";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { createTenantDb, withEnvForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import sharp from "sharp";
import { describeActionResponse } from "../../__tests__/sent-turns.ts";
import { TOOL_RESULT_IMAGES_KEY } from "../../tool-images.ts";
import { type AgentStreamFrame, isAgentTurnFrame } from "../../types.ts";
import {
  TemplateImportDraftQueries,
  TemplateImportQueries,
  TemplateImportWrites,
} from "../constants.ts";
import { createTemplateImportFeature } from "../index.ts";

const PAGES_TOOL = toolNameForQn(TemplateImportQueries.attachmentPages);
const IMAGE_TOOL = toolNameForQn(TemplateImportWrites.attachmentImage);

function pngOf(red: number, green: number, blue: number, widthPx = 1, heightPx = 1): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(widthPx, 0);
  header.writeUInt32BE(heightPx, 4);
  header[8] = 8;
  header[9] = 2;
  const scanline = Buffer.concat([
    Buffer.from([0]),
    ...Array.from({ length: widthPx }, () => Buffer.from([red, green, blue])),
  ]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: heightPx }, () => scanline)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PAGE_WIDTH_PX = 40;
const PAGE_HEIGHT_PX = 30;
const PAGE_PNG = pngOf(255, 0, 0, PAGE_WIDTH_PX, PAGE_HEIGHT_PX);
const LOGO_PNG = pngOf(0, 0, 255);
const PAGE_BASE64 = PAGE_PNG.toString("base64");
const LOGO_BASE64 = LOGO_PNG.toString("base64");

const TEMPLATE_PDF = Buffer.from(
  [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj",
    "trailer << /Root 1 0 R >>",
    "%%EOF",
    "",
  ].join("\n"),
);

type RasterRequest = { readonly authorization: string | null; readonly pdfBase64: string };

const rasterRequests: RasterRequest[] = [];

function startPuppeteerStub() {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== "/rasterize") return new Response("", { status: 404 });
      const body: { readonly pdfBase64: string } = await request.json();
      rasterRequests.push({
        authorization: request.headers.get("authorization"),
        pdfBase64: body.pdfBase64,
      });
      const image = (data: string, widthPx: number, heightPx: number) => ({
        mimeType: "image/png",
        data,
        widthPx,
        heightPx,
      });
      return Response.json({
        pages: [image(PAGE_BASE64, PAGE_WIDTH_PX, PAGE_HEIGHT_PX)],
        images: [image(LOGO_BASE64, 1, 1)],
      });
    },
  });
}

// Started at load time so its port is known when withEnvForSuite registers the env.
const puppeteerStub = startPuppeteerStub();
withEnvForSuite({
  PUPPETEER_SERVICE_URL: `http://127.0.0.1:${puppeteerStub.port}`,
  PUPPETEER_AUTH_TOKEN: "template-import-test-token",
});

const mockProvider: MockProvider = createMockProvider();

const mockProviderFeature = defineFeature("test-llm-mock", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({ name: "llmProvider", entity: "mock", ...singleModelPlugin(mockProvider) });
});

const imageOnlyProvider: MockProvider = createMockProvider({
  inputMimeTypes: ["image/png", "image/jpeg"],
});

const imageOnlyProviderFeature = defineFeature("test-llm-mock-images", (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.applyExtension({
    name: "llmProvider",
    entity: "mock-images",
    ...singleModelPlugin(imageOnlyProvider),
  });
});

function configExtraContext({ registry }: { readonly registry: Registry }) {
  const resolver = createConfigResolver();
  return {
    configResolver: resolver,
    configAccessorFactory: createConfigAccessorFactory(registry, resolver),
  };
}

type TestUser = ReturnType<typeof createTestUser>;

// Each caller gets its own user id: the stream and approve routes rate-limit per user.
let nextUserNumber = 700;

function admin(tenantNumber: number): TestUser {
  nextUserNumber += 1;
  return createTestUser({
    id: nextUserNumber,
    tenantId: testTenantId(tenantNumber),
    roles: ["User", "TenantAdmin"],
  });
}

let files: InMemoryFileProvider;
let stack: TestStack;
let db: DbConnection;

beforeAll(async () => {
  files = createInMemoryFileProvider();
  stack = await setupAppTestStack(
    [
      createConfigFeature(),
      createTenantFeature(),
      createFilesFeature(),
      createFileFoundationFeature(),
      createCapCounterFeature(),
      aiFoundationFeature,
      promptStoreFeature,
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererPuppeteerClientFeature(),
      createAiAgentFeature({ resolveAppContext: () => ({}) }),
      createAiAgentAttachmentsFeature(),
      createTemplateImportFeature(),
      mockProviderFeature,
      imageOnlyProviderFeature,
    ],
    {
      includeBundled: false,
      presets: ["template-resolver"],
      files: { storageProvider: files },
      extraContext: configExtraContext,
    },
  );
  db = stack.db;
  await unsafeCreateEntityTable(db, tenantEntity);
  await unsafeCreateEntityTable(db, aiAgentTurnEntity);
  await unsafeCreateEntityTable(db, aiAgentConversationEntity);
  await unsafeCreateEntityTable(db, aiAgentToolCallEntity);
  await unsafeCreateEntityTable(db, aiAgentPermissionEntity);
  await unsafeCreateEntityTable(db, promptTemplateVersionEntity, "prompt-template-version");
  await unsafeCreateEntityTable(db, aiAgentAttachmentEntity);
});

afterAll(async () => {
  await stack.cleanup();
  await puppeteerStub.stop(true);
});

beforeEach(() => {
  mockProvider.reset();
  imageOnlyProvider.reset();
  rasterRequests.length = 0;
});

async function selectMockProvider(user: TestUser) {
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: "ai-foundation:config:text-connection", value: "mock" },
    user,
  );
  await stack.http.writeOk(
    ConfigHandlers.set,
    { key: AI_AGENT_MODE_CONFIG_KEY, value: "approval" },
    user,
  );
}

async function uploadAndAttach(
  user: TestUser,
  conversationId: string,
  file: { readonly name: string; readonly mimeType: string; readonly bytes: Buffer },
): Promise<string> {
  const attachmentId = randomUUID();
  const token = await stack.jwt.sign(user);
  const formData = new FormData();
  formData.append(
    "file",
    new File([new Uint8Array(file.bytes)], file.name, { type: file.mimeType }),
  );
  formData.append("entityType", "ai-agent-attachment");
  formData.append("fieldName", "file");
  const res = await stack.app.request("/api/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: formData,
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string };
  await stack.http.writeOk(ATTACH_QN, { attachmentId, fileRefId: body.id, conversationId }, user);
  return attachmentId;
}

async function streamTurns(
  user: TestUser,
  payload: Readonly<Record<string, unknown>>,
): Promise<readonly AgentTurn[]> {
  const authJwt = await stack.jwt.sign(user);
  const csrfToken = generateToken();
  const cookieHeader = `kumiko_auth=${authJwt}; kumiko_csrf=${csrfToken}`;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    return stack.app.request(String(url), {
      ...(init ?? {}),
      headers: { ...(init?.headers ?? {}), Cookie: cookieHeader },
    });
  }) as unknown as typeof fetch;
  const dispatcher = createLiveDispatcher({ fetch: fetchImpl, readCsrf: () => csrfToken });
  const turns: AgentTurn[] = [];
  for await (const turn of dispatcher.stream<AgentStreamFrame>(TURN_STREAM_QN, payload)) {
    if (isAgentTurnFrame(turn)) turns.push(turn);
  }
  return turns;
}

function scriptToolCall(callId: string, name: string, input: Readonly<Record<string, unknown>>) {
  mockProvider.script({
    text: "",
    toolCalls: [{ id: callId, name, input }],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "tool_use",
    respondedModel: "mock-model-v1",
  });
}

type FileRefRow = {
  readonly id: string;
  readonly storageKey: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly insertedById: string | null;
};

async function fileRefsOf(tenantNumber: number): Promise<readonly FileRefRow[]> {
  const tenantDb = createTenantDb({
    db,
    tenantId: testTenantId(tenantNumber),
    mode: "system",
    reason: "test inspects stored file refs of the tenant",
  });
  return selectMany<FileRefRow>(tenantDb, fileRefsTable, { tenantId: testTenantId(tenantNumber) });
}

describe("template import from an attached PDF", () => {
  test("the model sees the pages, the logo becomes an unattached file of the user only after approve", async () => {
    const TENANT = 92001;
    const user = admin(TENANT);
    await selectMockProvider(user);
    const conversationId = randomUUID();
    const attachmentId = await uploadAndAttach(user, conversationId, {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });
    mockProvider.script(describeActionResponse(PAGES_TOOL));
    scriptToolCall("toolu_pages", PAGES_TOOL, { attachment: "attachment:1" });
    mockProvider.script(describeActionResponse(IMAGE_TOOL));
    scriptToolCall("toolu_image", IMAGE_TOOL, { attachment: "attachment:1", imageIndex: 0 });

    const refsBefore = await fileRefsOf(TENANT);

    const turns = await streamTurns(user, {
      conversationId,
      prompt: "Rebuild this template",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    // Only the pages are rasterized in the stream; attachment-image waits for the approval.
    expect(rasterRequests).toHaveLength(1);
    const proposalTurn = turns.at(-1);
    expect(proposalTurn?.payload.kind).toBe("proposal");
    expect(JSON.stringify(proposalTurn?.payload)).toContain("toolu_image");
    const knownBeforeApprove = new Set(refsBefore.map((ref) => ref.id));
    expect((await fileRefsOf(TENANT)).filter((ref) => !knownBeforeApprove.has(ref.id))).toEqual([]);

    const approved = await stack.http.writeOk<{
      results: readonly { toolCallId: string; ok: boolean }[];
    }>(APPROVE_QN, { conversationId, proposalTurnId: proposalTurn?.id }, user);
    expect(approved.results[0]?.ok).toBe(true);
    expect(rasterRequests).toHaveLength(2);

    expect(rasterRequests[0]?.authorization).toBe("Bearer template-import-test-token");
    expect(Buffer.from(rasterRequests[0]?.pdfBase64 ?? "", "base64").equals(TEMPLATE_PDF)).toBe(
      true,
    );
    const requestWithPages = mockProvider.requests.find((request) =>
      JSON.stringify(request).includes(PAGE_BASE64),
    );
    expect(requestWithPages).toBeDefined();

    const known = new Set(refsBefore.map((ref) => ref.id));
    const created = (await fileRefsOf(TENANT)).filter((ref) => !known.has(ref.id));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ entityType: null, entityId: null, insertedById: user.id });
    const stored = await files.read(created[0]?.storageKey ?? "");
    expect(Buffer.from(stored).equals(LOGO_PNG)).toBe(true);
    mockProvider.script({
      text: "Done.",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
      respondedModel: "mock-model-v1",
    });
    await streamTurns(user, { conversationId, context: { workspaceId: "ws-1", locale: "en" } });
    // A write's tool result keeps only id and version, so the file ref must travel as id to reach resource-upload.
    const requestAfterImage = mockProvider.requests.find((request) =>
      JSON.stringify(request).includes("toolu_image"),
    );
    expect(JSON.stringify(requestAfterImage)).toContain(created[0]?.id ?? "missing");

    const history = await stack.http.queryOk<{ readonly turns: readonly AgentTurn[] }>(
      CONVERSATION_TURNS_QN,
      { conversationId },
      user,
    );
    expect(JSON.stringify(history.turns)).not.toContain(PAGE_BASE64);
    expect(JSON.stringify(history.turns)).not.toContain(LOGO_BASE64);
  });

  test("attachment-image with crop stores the box cut from the page, clamped to the page edge", async () => {
    const TENANT = 92008;
    const user = admin(TENANT);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "scan.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });
    const known = new Set((await fileRefsOf(TENANT)).map((ref) => ref.id));

    const written = await stack.http.writeOk<{ id: string; widthPx: number; heightPx: number }>(
      TemplateImportWrites.attachmentImage,
      { attachment: attachmentId, crop: { page: 1, x: 30, y: 10, width: 100, height: 8 } },
      user,
    );

    expect(written).toMatchObject({ widthPx: 10, heightPx: 8 });
    const created = (await fileRefsOf(TENANT)).filter((ref) => !known.has(ref.id));
    expect(created).toHaveLength(1);
    const stored = Buffer.from(await files.read(created[0]?.storageKey ?? ""));
    const meta = await sharp(stored).metadata();
    expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({
      format: "png",
      width: 10,
      height: 8,
    });
  });

  test("attachment-image with crop cuts a box from a PNG attachment, clamped to the image edge", async () => {
    const TENANT = 92011;
    const user = admin(TENANT);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "letterhead.png",
      mimeType: "image/png",
      bytes: pngOf(10, 20, 30, 40, 30),
    });
    const known = new Set((await fileRefsOf(TENANT)).map((ref) => ref.id));

    const written = await stack.http.writeOk<{ id: string; widthPx: number; heightPx: number }>(
      TemplateImportWrites.attachmentImage,
      { attachment: attachmentId, crop: { page: 1, x: 30, y: 10, width: 100, height: 8 } },
      user,
    );

    expect(written).toMatchObject({ widthPx: 10, heightPx: 8 });
    const created = (await fileRefsOf(TENANT)).filter((ref) => !known.has(ref.id));
    expect(created).toHaveLength(1);
    const meta = await sharp(
      Buffer.from(await files.read(created[0]?.storageKey ?? "")),
    ).metadata();
    expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({
      format: "png",
      width: 10,
      height: 8,
    });
  });

  test("attachment-image rejects crop on page 2 of a PNG attachment as crop_outside_page", async () => {
    const user = admin(92012);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "letterhead.png",
      mimeType: "image/png",
      bytes: pngOf(10, 20, 30, 40, 30),
    });

    const rejection = await stack.http.writeErr(
      TemplateImportWrites.attachmentImage,
      { attachment: attachmentId, crop: { page: 2, x: 0, y: 0, width: 5, height: 5 } },
      user,
    );

    expect(rejection.httpStatus).toBe(422);
    expect(rejection.details).toMatchObject({ reason: "crop_outside_page" });
  });

  test("attachment-image rejects crop together with imageIndex and a crop outside the page", async () => {
    const user = admin(92009);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "scan.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const both = await stack.http.writeErr(
      TemplateImportWrites.attachmentImage,
      {
        attachment: attachmentId,
        imageIndex: 0,
        crop: { page: 1, x: 0, y: 0, width: 5, height: 5 },
      },
      user,
    );
    const outside = await stack.http.writeErr(
      TemplateImportWrites.attachmentImage,
      { attachment: attachmentId, crop: { page: 1, x: PAGE_WIDTH_PX, y: 0, width: 5, height: 5 } },
      user,
    );

    expect(both.httpStatus).toBe(400);
    expect(outside.httpStatus).toBe(422);
    expect(outside.details).toMatchObject({ reason: "crop_outside_page" });
  });

  test("an attachment of another user is not found", async () => {
    const TENANT = 92002;
    const owner = admin(TENANT);
    const other = admin(TENANT);
    await selectMockProvider(owner);
    const attachmentId = await uploadAndAttach(owner, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const rejection = await stack.http.queryErr(
      TemplateImportQueries.attachmentPages,
      { attachment: attachmentId },
      other,
    );

    expect(rejection.httpStatus).toBe(404);
    expect(rasterRequests).toHaveLength(0);
  });

  test("a label without the agent's dispatcher is not found", async () => {
    const user = admin(92003);
    await selectMockProvider(user);
    await uploadAndAttach(user, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const rejection = await stack.http.queryErr(
      TemplateImportQueries.attachmentPages,
      { attachment: "attachment:1" },
      user,
    );

    expect(rejection.httpStatus).toBe(404);
    expect(rasterRequests).toHaveLength(0);
  });

  test("attachment-pages of a PNG names its size and shows it as the agent image", async () => {
    const user = admin(92013);
    await selectMockProvider(user);
    const png = pngOf(10, 20, 30, 40, 30);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "letterhead.png",
      mimeType: "image/png",
      bytes: png,
    });

    const result = await stack.http.queryOk<{
      readonly pageCount: number;
      readonly pages: readonly unknown[];
      readonly images: readonly unknown[];
      readonly agentImages: readonly { readonly mimeType: string; readonly data: string }[];
    }>(TemplateImportQueries.attachmentPages, { attachment: attachmentId }, user);

    expect(result.pageCount).toBe(1);
    expect(result.pages).toEqual([{ page: 1, widthPx: 40, heightPx: 30, shown: true }]);
    expect(result.images).toEqual([]);
    expect(result.agentImages).toEqual([{ mimeType: "image/png", data: png.toString("base64") }]);
    expect(rasterRequests).toHaveLength(0);
  });

  test("an EXIF rotated JPEG is measured, shown and cropped as it is displayed", async () => {
    const user = admin(92015);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "letterhead.jpg",
      mimeType: "image/jpeg",
      bytes: await sharp(pngOf(10, 20, 30, 40, 30))
        .jpeg()
        .withMetadata({ orientation: 6 })
        .toBuffer(),
    });

    const result = await stack.http.queryOk<{
      readonly pages: readonly unknown[];
      readonly agentImages: readonly { readonly data: string }[];
    }>(TemplateImportQueries.attachmentPages, { attachment: attachmentId }, user);
    const cropped = await stack.http.writeOk<{ widthPx: number; heightPx: number }>(
      TemplateImportWrites.attachmentImage,
      { attachment: attachmentId, crop: { page: 1, x: 0, y: 0, width: 100, height: 100 } },
      user,
    );

    expect(result.pages).toEqual([{ page: 1, widthPx: 30, heightPx: 40, shown: true }]);
    const shown = await sharp(Buffer.from(result.agentImages[0]?.data ?? "", "base64")).metadata();
    expect([shown.width, shown.height]).toEqual([30, 40]);
    expect(cropped).toMatchObject({ widthPx: 30, heightPx: 40 });
  });

  test("attachment-image with crop rejects a PNG that sharp cannot decode as not_image", async () => {
    const user = admin(92014);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "broken.png",
      mimeType: "image/png",
      bytes: pngOf(10, 20, 30, 40, 30).subarray(0, 45),
    });

    const rejection = await stack.http.writeErr(
      TemplateImportWrites.attachmentImage,
      { attachment: attachmentId, crop: { page: 1, x: 0, y: 0, width: 5, height: 5 } },
      user,
    );

    expect(rejection.httpStatus).toBe(422);
    expect(rejection.details).toMatchObject({ reason: "not_image" });
  });

  test("attachment-pages rejects a truncated rotated JPEG as not_image", async () => {
    const user = admin(92019);
    await selectMockProvider(user);
    const rotated = await sharp(pngOf(10, 20, 30, 400, 300))
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "broken.jpg",
      mimeType: "image/jpeg",
      bytes: rotated.subarray(0, rotated.length - 200),
    });

    const rejection = await stack.http.queryErr(
      TemplateImportQueries.attachmentPages,
      { attachment: attachmentId },
      user,
    );

    expect(rejection.details).toMatchObject({ reason: "not_image" });
  });

  test("an attachment that is neither PDF nor PNG/JPEG is rejected as not_pdf", async () => {
    const user = admin(92004);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "notes.txt",
      mimeType: "text/plain",
      bytes: Buffer.from("plain notes"),
    });

    const rejection = await stack.http.queryErr(
      TemplateImportQueries.attachmentPages,
      { attachment: attachmentId },
      user,
    );

    expect(rejection.httpStatus).toBe(422);
    expect(rejection.details).toMatchObject({ reason: "not_pdf" });
    expect(rasterRequests).toHaveLength(0);
  });
});

describe("import-result", () => {
  test("echoes the lists of an own attachment", async () => {
    const user = admin(92005);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });
    const templateId = randomUUID();

    const result = await stack.http.queryOk(
      TemplateImportQueries.importResult,
      {
        attachment: attachmentId,
        templateId,
        keptAsFixedText: ["Imprint line"],
        notReproducible: ["Watermark"],
      },
      user,
    );

    expect(result).toEqual({
      attachmentId,
      templateId,
      keptAsFixedText: ["Imprint line"],
      notReproducible: ["Watermark"],
    });
  });

  test("an attachment of another user is not found", async () => {
    const TENANT = 92006;
    const owner = admin(TENANT);
    const other = admin(TENANT);
    await selectMockProvider(owner);
    const attachmentId = await uploadAndAttach(owner, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const rejection = await stack.http.queryErr(
      TemplateImportQueries.importResult,
      {
        attachment: attachmentId,
        templateId: randomUUID(),
        keptAsFixedText: [],
        notReproducible: [],
      },
      other,
    );

    expect(rejection.httpStatus).toBe(404);
  });
});

describe("attachment-pages over HTTP", () => {
  test("returns the page image the result card shows", async () => {
    const user = admin(92007);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const result = await stack.http.queryOk<{
      readonly agentImages: readonly { readonly mimeType: string; readonly data: string }[];
    }>(TemplateImportQueries.attachmentPages, { attachment: attachmentId }, user);

    expect(result.agentImages[0]?.mimeType).toBe("image/png");
    expect(result.agentImages[0]?.data.length).toBeGreaterThan(0);
  });
});

describe("contracts duplicated for the optional puppeteer peer", () => {
  test("the literals match the peer's exports", () => {
    expect(TemplateImportDraftQueries.previewPng).toBe(RendererPuppeteerClientQueries.previewPng);
    expect(TOOL_RESULT_IMAGES_KEY).toBe(AGENT_IMAGES_RESULT_KEY);
  });
});

describe("attachment-preview", () => {
  test("returns an attached PNG itself", async () => {
    const user = admin(92016);
    await selectMockProvider(user);
    const png = pngOf(10, 20, 30, 40, 30);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "letterhead.png",
      mimeType: "image/png",
      bytes: png,
    });

    const result = await stack.http.queryOk<{
      readonly agentImages: readonly { readonly mimeType: string; readonly data: string }[];
    }>(TemplateImportQueries.attachmentPreview, { attachment: attachmentId }, user);

    expect(result.agentImages).toEqual([{ mimeType: "image/png", data: png.toString("base64") }]);
  });

  test("returns exactly one page image for an own attachment", async () => {
    const user = admin(92008);
    await selectMockProvider(user);
    const attachmentId = await uploadAndAttach(user, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const result = await stack.http.queryOk<{
      readonly agentImages: readonly { readonly mimeType: string; readonly data: string }[];
    }>(TemplateImportQueries.attachmentPreview, { attachment: attachmentId }, user);

    expect(result.agentImages).toHaveLength(1);
    expect(result.agentImages[0]?.data).toBe(PAGE_BASE64);
  });

  test("an attachment of another user is not found", async () => {
    const TENANT = 92009;
    const owner = admin(TENANT);
    const other = admin(TENANT);
    await selectMockProvider(owner);
    const attachmentId = await uploadAndAttach(owner, randomUUID(), {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });

    const rejection = await stack.http.queryErr(
      TemplateImportQueries.attachmentPreview,
      { attachment: attachmentId },
      other,
    );

    expect(rejection.httpStatus).toBe(404);
  });
});

describe("PDF with a provider that reads only images", () => {
  test("attaches, and the model gets a tool hint instead of a document block", async () => {
    const user = admin(92010);
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: "ai-foundation:config:text-connection", value: "mock-images" },
      user,
    );
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: AI_AGENT_MODE_CONFIG_KEY, value: "approval" },
      user,
    );
    const conversationId = randomUUID();
    const attachmentId = await uploadAndAttach(user, conversationId, {
      name: "vorlage.pdf",
      mimeType: "application/pdf",
      bytes: TEMPLATE_PDF,
    });
    imageOnlyProvider.script({
      text: "ok",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
      respondedModel: "mock-model-v1",
    });

    await streamTurns(user, {
      conversationId,
      prompt: "Rebuild this template",
      context: { workspaceId: "ws-1", locale: "en" },
      attachmentIds: [attachmentId],
    });

    const sent = JSON.stringify(imageOnlyProvider.requests);
    expect(sent).toContain('[Attachment \\"vorlage.pdf\\" can only be read with a tool]');
    expect(sent).not.toContain('\\"type\\":\\"document\\"');
    expect(sent).not.toContain(TEMPLATE_PDF.toString("base64"));
  });
});
