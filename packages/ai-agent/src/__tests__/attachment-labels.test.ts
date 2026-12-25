// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import type {
  ToolCatalog,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  createEntity,
  createFileField,
  createFilesField,
  createImageField,
  createImagesField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  type AttachmentRef,
  attachmentIdByLabel,
  attachmentIdsInLabelOrder,
  attachmentLabel,
  attachmentLabelMarker,
  isAttachmentLabel,
} from "../attachments.ts";
import {
  callCarriesAttachmentLabel,
  fileFieldsOfHandlerSchema,
  fileFieldsOfTool,
  KUMIKO_FILE_FIELD_META_KEY,
  kumikoFileField,
  toolFileFieldsByQn,
  withAttachmentLabelFileFields,
  withoutUuidFormat,
  withStepReferenceFields,
} from "../tool-file-fields.ts";

function attachment(id: string): AttachmentRef {
  return { id, fileName: `${id}.pdf`, mimeType: "application/pdf", size: 1 };
}

function textTurn(...attachments: readonly AttachmentRef[]) {
  return { payload: { kind: "text", ...(attachments.length > 0 && { attachments }) } };
}

describe("attachment labels", () => {
  test("builds the label and the marker from a 1-based position", () => {
    expect(attachmentLabel(3)).toBe("attachment:3");
    expect(attachmentLabelMarker(3)).toBe("[attachment:3]");
  });

  test("recognises only an exact label", () => {
    expect(isAttachmentLabel("attachment:1")).toBe(true);
    expect(isAttachmentLabel("attachment:12")).toBe(true);
    expect(isAttachmentLabel("attachment:0")).toBe(false);
    expect(isAttachmentLabel("attachment:01")).toBe(false);
    expect(isAttachmentLabel("see attachment:1")).toBe(false);
    expect(isAttachmentLabel("attachment:1 ")).toBe(false);
    expect(isAttachmentLabel("Attachment:1")).toBe(false);
    expect(isAttachmentLabel(1)).toBe(false);
    expect(isAttachmentLabel(undefined)).toBe(false);
  });

  test("numbers attachments over the whole history in order, skipping turns without any", () => {
    const history = [
      textTurn(attachment("a"), attachment("b")),
      { payload: { kind: "tool" } },
      textTurn(),
      textTurn(attachment("c")),
    ];
    expect(attachmentIdsInLabelOrder(history)).toEqual(["a", "b", "c"]);
    expect([...attachmentIdByLabel(history)]).toEqual([
      ["attachment:1", "a"],
      ["attachment:2", "b"],
      ["attachment:3", "c"],
    ]);
  });

  test("an empty history has no labels", () => {
    expect(attachmentIdByLabel([]).size).toBe(0);
  });
});

const documentEntity = createEntity({
  name: "document",
  table: "label_unit_documents",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture" }),
    scan: createFileField({
      accept: ["pdf"],
      maxSize: "5mb",
      personal: false,
      reason: "test_fixture",
    }),
    cover: createImageField({ accept: ["png"], personal: false, reason: "test_fixture" }),
    attachments: createFilesField({ personal: false, reason: "test_fixture" }),
    gallery: createImagesField({ accept: ["png", "jpg"], personal: false, reason: "test_fixture" }),
  },
});

const UUID_PROPERTY = { type: "string", format: "uuid" };

const inputSchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    scan: UUID_PROPERTY,
    cover: UUID_PROPERTY,
    attachments: { type: "array", items: UUID_PROPERTY },
    gallery: { type: "array", items: UUID_PROPERTY },
  },
};

describe("fileFieldsOfTool", () => {
  test("finds single and array file fields with accept and maxSize", () => {
    expect(fileFieldsOfTool(documentEntity, inputSchema)).toEqual([
      { name: "scan", multiple: false, labelsOnly: true, accept: ["pdf"], maxSize: "5mb" },
      { name: "cover", multiple: false, labelsOnly: true, accept: ["png"] },
      { name: "attachments", multiple: true, labelsOnly: true },
      { name: "gallery", multiple: true, labelsOnly: true, accept: ["png", "jpg"] },
    ]);
  });

  test("ignores file fields the input schema does not expose", () => {
    const narrow = {
      type: "object",
      properties: { title: { type: "string" }, scan: UUID_PROPERTY },
    };
    expect(fileFieldsOfTool(documentEntity, narrow).map((field) => field.name)).toEqual(["scan"]);
  });

  test("a schema without properties has no file fields", () => {
    expect(fileFieldsOfTool(documentEntity, { type: "object" })).toEqual([]);
  });
});

const CREATE_QN = "docs:write:create";
const DETAIL_QN = "docs:query:detail";

const catalog: ToolCatalog = {
  tools: [
    { name: "docs_create", description: "Create.", inputSchema },
    { name: "docs_detail", description: "Detail.", inputSchema },
  ],
  dispatchTable: new Map<string, ToolDispatchDescriptor>([
    [
      "docs_create",
      { kind: "server", op: "write", qn: CREATE_QN, risk: "mid", entity: "document" },
    ],
    [
      "docs_detail",
      { kind: "server", op: "query", qn: DETAIL_QN, risk: "low", entity: "document" },
    ],
  ]),
} as ToolCatalog;

const registry = {
  getEntity: (name: string) => (name === "document" ? documentEntity : undefined),
  getAllWriteHandlers: () => new Map<string, { readonly schema: z.ZodType }>(),
};

describe("toolFileFieldsByQn and the rewritten catalog", () => {
  const fieldsByQn = toolFileFieldsByQn(registry, catalog);

  test("only write tools with file fields are keyed, by handler QN", () => {
    expect([...fieldsByQn.keys()]).toEqual([CREATE_QN]);
  });

  test("the rewritten schema drops the uuid format and names the label", () => {
    const rewritten = withAttachmentLabelFileFields(catalog, fieldsByQn);
    const create = rewritten.tools.find((tool) => tool.name === "docs_create");
    const serialized = JSON.stringify(create?.inputSchema);
    expect(serialized).not.toContain("uuid");
    expect(serialized).toContain("attachment:1");
    expect(serialized).toContain("pdf");
    const properties = create?.inputSchema["properties"] as Record<string, Record<string, unknown>>;
    expect(properties["title"]).toEqual({ type: "string" });
    expect(String(properties["attachments"]?.["description"])).toContain("attachment labels");
  });

  test("a tool without file fields keeps its schema untouched", () => {
    const rewritten = withAttachmentLabelFileFields(catalog, fieldsByQn);
    expect(rewritten.tools.find((tool) => tool.name === "docs_detail")?.inputSchema).toBe(
      inputSchema,
    );
  });

  test("an empty field map returns the catalog itself", () => {
    expect(withAttachmentLabelFileFields(catalog, new Map())).toBe(catalog);
  });

  test("a call carries a label only in a file field", () => {
    expect(
      callCarriesAttachmentLabel(catalog, fieldsByQn, {
        name: "docs_create",
        input: { scan: "attachment:1" },
      }),
    ).toBe(true);
    expect(
      callCarriesAttachmentLabel(catalog, fieldsByQn, {
        name: "docs_create",
        input: { gallery: ["x", "attachment:2"] },
      }),
    ).toBe(true);
    expect(
      callCarriesAttachmentLabel(catalog, fieldsByQn, {
        name: "docs_create",
        input: { title: "attachment:1" },
      }),
    ).toBe(false);
    expect(
      callCarriesAttachmentLabel(catalog, fieldsByQn, {
        name: "docs_detail",
        input: { scan: "attachment:1" },
      }),
    ).toBe(false);
  });
});

describe("file fields declared by zod meta", () => {
  const metaSchema = z.object({
    title: z.string(),
    photos: z
      .array(z.uuid())
      .meta(kumikoFileField({ kind: "images", accept: ["png"], maxSize: "2mb" }))
      .optional(),
    cover: z
      .uuid()
      .meta(kumikoFileField({ kind: "image" }))
      .nullable()
      .optional(),
    papers: z.array(z.uuid()).meta(kumikoFileField({ kind: "files" })),
    scan: z.uuid().meta(kumikoFileField({ kind: "image", accept: ["jpg"] })),
    broken: z.uuid().meta({ [KUMIKO_FILE_FIELD_META_KEY]: { kind: "video" } }),
    badSize: z.uuid().meta({ [KUMIKO_FILE_FIELD_META_KEY]: { kind: "file", maxSize: "big" } }),
    plain: z.uuid(),
  });
  const properties = Object.fromEntries(
    Object.keys(metaSchema.shape).map((name) => [name, { type: "string" }]),
  );
  const metaInput = { type: "object", properties };

  test("finds meta behind optional and nullable wrappers, images and files are multiple", () => {
    expect(fileFieldsOfHandlerSchema(metaSchema, metaInput)).toEqual([
      { name: "photos", multiple: true, labelsOnly: true, accept: ["png"], maxSize: "2mb" },
      { name: "cover", multiple: false, labelsOnly: true },
      { name: "papers", multiple: true, labelsOnly: true },
      { name: "scan", multiple: false, labelsOnly: true, accept: ["jpg"] },
    ]);
  });

  test("finds meta behind a transform or pipe", () => {
    const piped = z.object({
      cover: z
        .uuid()
        .meta(kumikoFileField({ kind: "image" }))
        .transform((id) => id.toLowerCase()),
    });
    expect(fileFieldsOfHandlerSchema(piped, { type: "object", properties: { cover: {} } })).toEqual(
      [{ name: "cover", multiple: false, labelsOnly: true }],
    );
  });

  test("kumikoFileField throws on invalid meta", () => {
    // @ts-expect-error deliberately invalid kind
    expect(() => kumikoFileField({ kind: "video" })).toThrow();
    expect(() => kumikoFileField({ kind: "file", maxSize: "big" })).toThrow();
    expect(() => kumikoFileField({ kind: "file", maxSize: "10mb" })).not.toThrow();
  });

  test("invalid meta is ignored", () => {
    const names = fileFieldsOfHandlerSchema(metaSchema, metaInput).map((field) => field.name);
    expect(names).not.toContain("broken");
    expect(names).not.toContain("badSize");
    expect(names).not.toContain("plain");
  });

  test("a field the input schema does not expose is skipped", () => {
    expect(
      fileFieldsOfHandlerSchema(metaSchema, {
        type: "object",
        properties: { photos: { type: "array" } },
      }).map((field) => field.name),
    ).toEqual(["photos"]);
  });

  const writeCatalog: ToolCatalog = {
    tools: [
      { name: "docs_create", description: "Create.", inputSchema },
      { name: "cars_create", description: "Create.", inputSchema: metaInput },
    ],
    dispatchTable: new Map<string, ToolDispatchDescriptor>([
      [
        "docs_create",
        { kind: "server", op: "write", qn: CREATE_QN, risk: "mid", entity: "document" },
      ],
      ["cars_create", { kind: "server", op: "write", qn: "cars:write:create", risk: "mid" }],
    ]),
  } as ToolCatalog;

  test("a write tool without an entity is keyed by its meta fields", () => {
    const byQn = toolFileFieldsByQn(
      {
        ...registry,
        getAllWriteHandlers: () => new Map([["cars:write:create", { schema: metaSchema }]]),
      },
      writeCatalog,
    );
    expect(byQn.get("cars:write:create")?.map((field) => field.name)).toEqual([
      "photos",
      "cover",
      "papers",
      "scan",
    ]);
  });

  test("the entity field wins over a meta field of the same name", () => {
    const conflicting = z.object({
      scan: z.uuid().meta(kumikoFileField({ kind: "images" })),
    });
    const byQn = toolFileFieldsByQn(
      {
        ...registry,
        getAllWriteHandlers: () => new Map([[CREATE_QN, { schema: conflicting }]]),
      },
      writeCatalog,
    );
    const names = byQn.get(CREATE_QN)?.map((field) => field.name);
    expect(names).toEqual(["scan", "cover", "attachments", "gallery"]);
    expect(byQn.get(CREATE_QN)?.[0]).toEqual({
      name: "scan",
      multiple: false,
      labelsOnly: true,
      accept: ["pdf"],
      maxSize: "5mb",
    });
  });
});

const { $schema: _schemaUri, ...UUID_FIELD } = z.toJSONSchema(z.uuid());

describe("withoutUuidFormat", () => {
  test("drops the uuid format and zod's uuid pattern, deep, and keeps other keys", () => {
    expect(
      withoutUuidFormat({
        ...UUID_FIELD,
        description: "d",
        items: { anyOf: [UUID_FIELD, { type: "string", pattern: "^a+$" }] },
      }),
    ).toEqual({
      type: "string",
      description: "d",
      items: { anyOf: [{ type: "string" }, { type: "string", pattern: "^a+$" }] },
    });
  });
});

describe("withStepReferenceFields", () => {
  const referencing = z.object({
    campaignId: z.uuid().meta({ references: "campaigns:campaign" }),
    title: z.string(),
    other: z.uuid(),
  });
  const stepCatalog: ToolCatalog = {
    tools: [
      {
        name: "posts_create",
        description: "Create.",
        inputSchema: {
          type: "object",
          properties: {
            campaignId: { ...UUID_FIELD, description: "The campaign." },
            title: { type: "string" },
            other: UUID_FIELD,
          },
        },
      },
      { name: "posts_list", description: "List.", inputSchema },
    ],
    dispatchTable: new Map<string, ToolDispatchDescriptor>([
      ["posts_create", { kind: "server", op: "write", qn: "posts:write:create", risk: "mid" }],
      ["posts_list", { kind: "server", op: "query", qn: "posts:query:list", risk: "low" }],
    ]),
  } as ToolCatalog;
  const writeRegistry = {
    getAllWriteHandlers: () => new Map([["posts:write:create", { schema: referencing }]]),
  };

  test("a reference field loses format and pattern and names the step reference; other fields stay", () => {
    const rewritten = withStepReferenceFields(stepCatalog, writeRegistry);
    const properties = rewritten.tools[0]?.inputSchema["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    expect(properties["campaignId"]).toEqual({
      type: "string",
      description:
        'The campaign. (or "$stepN.id" for a record an earlier step of the same plan creates)',
    });
    expect(properties["title"]).toEqual({ type: "string" });
    expect(properties["other"]).toEqual(UUID_FIELD);
    expect(rewritten.tools[1]).toBe(stepCatalog.tools[1] as never);
  });

  test("a reference field without a description gets one", () => {
    const bare = withStepReferenceFields(
      {
        ...stepCatalog,
        tools: [
          {
            name: "posts_create",
            description: "Create.",
            inputSchema: { type: "object", properties: { campaignId: UUID_FIELD } },
          },
        ],
      },
      writeRegistry,
    );
    const properties = bare.tools[0]?.inputSchema["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    expect(String(properties["campaignId"]?.["description"])).toContain("$stepN.id");
  });
});

describe("withStepReferenceFields with a custom id shape", () => {
  const customIdSchema = z.object({
    parentId: z
      .string()
      .regex(/^[0-9a-f-]{36}$/)
      .meta({ references: "parent" }),
    maybeId: z
      .string()
      .regex(/^[0-9a-f-]{36}$/)
      .nullable()
      .meta({ references: "parent" }),
  });
  const customCatalog: ToolCatalog = {
    tools: [
      {
        name: "kids_create",
        description: "Create.",
        inputSchema: {
          type: "object",
          properties: {
            parentId: { type: "string", format: "custom-id", pattern: "^[0-9a-f-]{36}$" },
            maybeId: {
              anyOf: [
                { type: "string", pattern: "^[0-9a-f-]{36}$", format: "custom-id" },
                { type: "null" },
              ],
            },
          },
        },
      },
    ],
    dispatchTable: new Map<string, ToolDispatchDescriptor>([
      ["kids_create", { kind: "server", op: "write", qn: "kids:write:create", risk: "mid" }],
    ]),
  } as ToolCatalog;

  test("format and pattern go from the field and from its anyOf variants, whatever their value", () => {
    const rewritten = withStepReferenceFields(customCatalog, {
      getAllWriteHandlers: () => new Map([["kids:write:create", { schema: customIdSchema }]]),
    });
    const properties = rewritten.tools[0]?.inputSchema["properties"] as Record<
      string,
      Record<string, unknown>
    >;
    expect(properties["parentId"]).not.toHaveProperty("format");
    expect(properties["parentId"]).not.toHaveProperty("pattern");
    expect(properties["maybeId"]?.["anyOf"]).toEqual([{ type: "string" }, { type: "null" }]);
  });
});
