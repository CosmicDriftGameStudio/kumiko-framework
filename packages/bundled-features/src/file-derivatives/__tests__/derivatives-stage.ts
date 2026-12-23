// Shared stage of the file-derivatives tests: gadgets with image fields, a renderer that records
// what it was asked for, and uploads and downloads over HTTP.

import { beforeEach, expect } from "bun:test";
import {
  createEntity,
  createImageField,
  createImagesField,
  createTextField,
  defineFeature,
  EXT_DERIVATIVE_OVERLAY_RESOLVER,
  EXT_DERIVATIVE_PUBLIC_PREDICATE,
  EXT_DERIVATIVE_RENDERER,
  type FeatureDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import {
  buildMultipartBody,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import type { VariantSpec } from "@cosmicdrift/kumiko-types/derivatives-types";
import { createConfigFeature } from "../../config/index.ts";
import { createFileFoundationFeature } from "../../file-foundation/index.ts";
import { createFileDerivativesFeature } from "../feature.ts";
import type { DerivativePublicPredicateArgs } from "../handlers/public-variant.query.ts";

export const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
export const VARIANT_BYTES = new Uint8Array([4, 2, 4, 2]);
export const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

export const fileOf = (name: string, type: string, content: Uint8Array | string) =>
  new File([typeof content === "string" ? content : Buffer.from(content)], name, { type });
export const jpegFile = () => fileOf("photo.jpg", "image/jpeg", JPEG_BYTES);

export const CARD_VARIANT = {
  maxEdge: 400,
  format: "webp",
  overlays: [{ kind: "qr", dataToken: "public-url", widthPct: 0.2, gravity: "center" }],
} as const;
const thumb = { maxEdge: 160, format: "webp" } as const;

export const gadgetEntity = createEntity({
  name: "gadget",
  table: "derivatives_stage_gadgets",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture" }),
    photo: createImageField({
      accept: ["jpg", "jpeg", "png", "webp", "svg"],
      variants: {
        card: CARD_VARIANT,
        thumb,
        premium: { maxEdge: 4096, format: "webp" },
        // The built-in preset of the same name says 2560.
        full: { maxEdge: 4096, format: "webp" },
        plan: { maxEdge: 2000, format: "webp" },
        heroWide: { maxEdge: 3200, format: "webp" },
        raw: { maxEdge: 160 },
      },
    }),
    plain: createImageField(),
    // Accepts a source no renderer can handle.
    manual: createImageField({ accept: ["pdf"], variants: { thumb } }),
    gallery: createImagesField({ maxCount: 4 }),
  },
});

/** An entity nobody declared public. */
const draftEntity = createEntity({
  name: "draft",
  table: "derivatives_stage_drafts",
  fields: { photo: createImageField({ variants: { thumb } }) },
});

type DerivativesStageOptions = Omit<TestStackOptions, "features" | "files"> & {
  readonly derivatives?: Parameters<typeof createFileDerivativesFeature>[0];
  readonly features?: readonly FeatureDefinition[];
};

export function derivativesStage({
  derivatives,
  features = [],
  ...options
}: DerivativesStageOptions = {}) {
  patchFileInstanceofForBunTest();
  const storage = createInMemoryFileProvider();
  const publicGadgets = new Set<string>();
  const distrustedFiles = new Set<string>();
  /** What the stack did since the test began. */
  const seen: {
    readonly askedIfPublic: DerivativePublicPredicateArgs[];
    readonly rendered: VariantSpec[];
    readonly overlaysResolved: unknown[];
    readonly storageReads: string[];
  } = { askedIfPublic: [], rendered: [], overlaysResolved: [], storageReads: [] };

  const shopFeature = defineFeature("shop", (r) => {
    r.requires({ features: ["file-derivatives"] });
    for (const entity of [gadgetEntity, draftEntity]) {
      r.crud(entity, {
        write: { access: { roles: ["Admin", "Editor"] } },
        read: { access: { roles: ["Admin", "Technician"] } },
      });
    }
    r.applyExtension({
      name: EXT_DERIVATIVE_PUBLIC_PREDICATE,
      entity: "gadget",
      isPublic: (args) => {
        seen.askedIfPublic.push(args);
        const trusted = publicGadgets.has(args.entityId) && !distrustedFiles.has(args.fileRefId);
        return trusted && args.variant !== "premium";
      },
    });
    r.applyExtension({
      name: EXT_DERIVATIVE_OVERLAY_RESOLVER,
      entity: "gadget",
      resolve: (args) => {
        seen.overlaysResolved.push(args);
        return `https://example.com/gadget/${args.entityId}`;
      },
    });
    for (const mimeType of ["image/jpeg", "image/svg+xml"]) {
      r.applyExtension({
        name: EXT_DERIVATIVE_RENDERER,
        entity: mimeType,
        render: async (_input, spec) => {
          seen.rendered.push(spec);
          return VARIANT_BYTES;
        },
      });
    }
  });

  const stack = setupTestStackForSuite(() => ({
    ...options,
    features: [
      createConfigFeature(),
      createFileFoundationFeature(),
      createFilesFeature(),
      createFileDerivativesFeature(derivatives),
      shopFeature,
      ...features,
    ],
    files: {
      storageProvider: {
        ...storage,
        read: async (key) => {
          seen.storageReads.push(key);
          return storage.read(key);
        },
      },
    },
  }));

  beforeEach(async () => {
    for (const calls of Object.values(seen)) calls.length = 0;
    await stack.redis.flushNamespace();
  });

  /** `path` below /api/files. */
  async function request(
    user: SessionUser,
    path: string,
    { headers, ...init }: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {},
  ): Promise<Response> {
    return stack.app.request(`/api/files${path && `/${path}`}`, {
      ...init,
      headers: { ...headers, Authorization: `Bearer ${await stack.jwt.sign(user)}` },
    });
  }

  async function post(user: SessionUser, formData: FormData): Promise<Response> {
    const { body, contentType } = await buildMultipartBody(formData);
    return request(user, "", { method: "POST", headers: { "Content-Type": contentType }, body });
  }

  async function create(
    user: SessionUser,
    values: Record<string, unknown> = {},
    entity: "gadget" | "draft" = "gadget",
  ): Promise<string> {
    return (await stack.http.writeOk<{ id: string }>(`shop:write:${entity}:create`, values, user))
      .id;
  }

  return {
    stack,
    storage,
    seen,
    distrustedFiles,
    request,
    post,
    create,

    async createPublicGadget(user: SessionUser): Promise<string> {
      const id = await create(user);
      publicGadgets.add(id);
      return id;
    },

    /** The id of an upload that must succeed. */
    async upload(user: SessionUser, formData: FormData): Promise<string> {
      const response = await post(user, formData);
      expect(response.status).toBe(201);
      const { id }: { id: string } = await response.json();
      return id;
    },

    /** The status each user gets for `path`. */
    async statuses(path: string, ...users: SessionUser[]): Promise<number[]> {
      const statuses: number[] = [];
      for (const user of users) statuses.push((await request(user, path)).status);
      return statuses;
    },
  };
}
