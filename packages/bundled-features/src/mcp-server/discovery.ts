import { type SessionUser, toKebab } from "@cosmicdrift/kumiko-framework/engine";
import type { Context } from "hono";
import type { ToolCatalog, ToolDefinition, ToolDispatchDescriptor } from "../agent-tools/index.ts";
import { buildMcpManifest } from "./catalog.ts";
import { DATA_NOT_INSTRUCTIONS_NOTICE, JSON_RPC_ERRORS, MCP_MANIFEST_URI } from "./constants.ts";
import { qnsOfTool } from "./policy.ts";
import { fail, type Handled, jsonResponse, type Json, type RpcId, rpcError } from "./rpc.ts";
import { getOrBuildBounded, type McpRuntime, rolesKey } from "./runtime.ts";

const DEFAULT_MANIFEST_LOCALE = "en";

function acceptLanguageTag(header: string | undefined): string | undefined {
  const first = header?.split(",")[0]?.split(";")[0]?.trim();
  return first ? first.split("-")[0]?.toLowerCase() : undefined;
}

// Tool names carry no separate display title, so the name itself is made readable.
function readableToolTitle(toolName: string): string {
  const words = toolName.replace(/[_:-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function toolEntry(tool: ToolDefinition, catalog: ToolCatalog): Json {
  const descriptor = catalog.dispatchTable.get(tool.name);
  const readOnly = !(descriptor?.kind === "server" && descriptor.op === "write");
  return {
    name: tool.name,
    description: `${tool.description} ${DATA_NOT_INSTRUCTIONS_NOTICE}`,
    inputSchema: tool.inputSchema,
    title: readableToolTitle(tool.name),
    annotations: {
      title: readableToolTitle(tool.name),
      readOnlyHint: readOnly,
      // The OpenAI plugin portal rejects a submission when a tool leaves the hint unset, read-only ones included.
      destructiveHint: !readOnly,
      openWorldHint: false,
    },
  };
}

export function listTools(restricted: ToolCatalog): readonly Json[] {
  return restricted.tools.map((tool) => toolEntry(tool, restricted));
}

export const RESOURCE_LIST = [
  {
    uri: MCP_MANIFEST_URI,
    name: "manifest",
    title: "App manifest",
    description: "Features, entities and handlers this token can reach. No screens, no navigation.",
    mimeType: "application/json",
  },
];

function entityOf(descriptor: ToolDispatchDescriptor): string | undefined {
  if (descriptor.kind === "search" || descriptor.kind === "findBy") return descriptor.entityName;
  return descriptor.kind === "server" ? descriptor.entity : undefined;
}

export function createManifestReader(runtime: McpRuntime) {
  const { registry } = runtime.deps;
  // The manifest cache key takes only locales the app has translations for, so a caller cannot grow
  // the cache with arbitrary Accept-Language values.
  const appLocales = new Set(
    Object.values(registry.getAllTranslations()).flatMap((entry) =>
      Object.keys(entry).map((tag) => tag.split("-")[0]?.toLowerCase() ?? ""),
    ),
  );
  const knownLocaleOrDefault = (tag: string | undefined): string =>
    tag !== undefined && appLocales.has(tag) ? tag : DEFAULT_MANIFEST_LOCALE;
  const manifestByKey = new Map<string, ReturnType<typeof buildMcpManifest>>();

  // The part of the manifest the token's tools touch, without PII fields.
  function visibleManifest(user: SessionUser, locale: string) {
    const manifest = getOrBuildBounded(manifestByKey, `${rolesKey(user.roles)}|${locale}`, () =>
      buildMcpManifest(registry, user.roles, locale),
    );
    const restricted = runtime.restrictedFor(user, runtime.fullCatalogFor(user.roles));
    const descriptors = [...restricted.dispatchTable.values()];
    const qns = new Set(descriptors.flatMap((descriptor) => qnsOfTool(descriptor)));
    const entityNames = new Set(descriptors.map(entityOf));
    const kebabFeaturePrefixes = [...qns].map((qn) => qn.split(":")[0]);
    return {
      features: manifest.features.filter((feature) =>
        kebabFeaturePrefixes.includes(toKebab(feature.name)),
      ),
      entities: manifest.entities
        .filter((entity) => entityNames.has(entity.name))
        .map((entity) => ({
          ...entity,
          fields: entity.fields.filter(
            (field) => field.pii !== true && !runtime.pii.has(field.name),
          ),
        })),
      handlers: manifest.handlers.filter((handler) => qns.has(handler.qn)),
    };
  }

  return async function readManifest(
    c: Context,
    user: SessionUser,
    tokenId: string,
    id: RpcId,
    params: Json,
  ): Promise<Handled> {
    const method = "resources/read";
    if (params["uri"] !== MCP_MANIFEST_URI) {
      const error = rpcError(
        JSON_RPC_ERRORS.resourceNotFound,
        "Unknown resource",
        "unknown_resource",
      );
      return fail(200, id, error, "invalid", method);
    }
    const started = performance.now();
    const locale = knownLocaleOrDefault(
      acceptLanguageTag(c.req.header("accept-language")) ??
        user.locale?.split("-")[0]?.toLowerCase(),
    );
    const body = visibleManifest(user, locale);
    // recordTokenAccess logs its own failures and never throws.
    await runtime.recordTokenAccess({
      tenantId: user.tenantId,
      userId: user.id,
      tokenId,
      action: "resources/read",
      argKeys: ["uri"],
      rowCount: 0,
      durationMs: performance.now() - started,
      outcome: "ok",
    });
    const contents = [
      { uri: MCP_MANIFEST_URI, mimeType: "application/json", text: JSON.stringify(body) },
    ];
    return {
      response: jsonResponse(200, id, { result: { contents } }),
      method,
      tool: "",
      outcome: "ok",
    };
  };
}
