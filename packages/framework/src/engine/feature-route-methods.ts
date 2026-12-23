import { isValidHttpRouteRateLimit } from "@cosmicdrift/kumiko-types/http-route";
import {
  WEBSOCKET_MAX_CONNECTIONS_PER_USER_LIMIT,
  WEBSOCKET_MAX_PAYLOAD_BYTES,
  WEBSOCKET_ROUTE_PATH_PREFIX,
  type WebSocketRouteDefinition,
} from "@cosmicdrift/kumiko-types/websocket-route";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import { reasonProblem } from "./escape-hatch-reason.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import type { HttpRouteDefinition } from "./types/http-route.ts";

export function buildRouteMethods(state: FeatureBuilderState, name: string) {
  return {
    httpRoute(definition: HttpRouteDefinition): void {
      assertHttpRoutePath(name, definition.path);
      assertHttpRouteAccess(name, definition);
      const key = `${definition.method} ${definition.path}`;
      if (state.httpRoutes[key]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteDuplicate, {
          message:
            `[Feature ${name}] HTTP-Route "${key}" already registered. ` +
            `method + path must be unique per feature.`,
        });
      }
      state.httpRoutes[key] = definition;
    },
    webSocketRoute(definition: WebSocketRouteDefinition): void {
      assertWebSocketPath(name, definition.path);
      assertWebSocketLimits(name, definition);
      if (state.webSocketRoutes[definition.path]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRouteDuplicate, {
          message:
            `[Feature ${name}] WebSocket route "${definition.path}" already registered. ` +
            "path must be unique per feature.",
        });
      }
      state.webSocketRoutes[definition.path] = definition;
    },
  };
}

// /api/ belongs to the dispatcher: an HTTP route under it could bypass the auth
// middleware without the author intending it.
function assertHttpRoutePath(featureName: string, path: string): void {
  if (!path.startsWith("/")) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRoutePathNotAbsolute, {
      message:
        `[Feature ${featureName}] httpRoute path "${path}" must start with "/". Got "${path}".`,
    });
  }
  if (path === "/api" || path.startsWith("/api/")) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRoutePathReserved, {
      message:
        `[Feature ${featureName}] httpRoute path "${path}" is in the /api/* namespace ` +
        `which is reserved for the dispatcher (write/query/batch/auth/sse). ` +
        `Pick a different path or use r.queryHandler / r.writeHandler.`,
    });
  }
}

function assertHttpRouteAccess(featureName: string, definition: HttpRouteDefinition): void {
  const route = `[Feature ${featureName}] httpRoute "${definition.method} ${definition.path}"`;
  if (typeof definition.anonymous !== "boolean") {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteAnonymousMissing, {
      message:
        `${route} must declare anonymous: true | false — ` +
        `true mounts it public, false behind the session auth chain.`,
    });
  }
  const { rateLimit, systemDispatch } = definition;
  if (rateLimit !== undefined && !isValidHttpRouteRateLimit(rateLimit)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteRateLimitInvalid, {
      message: `${route} rateLimit needs positive integer limit and windowSeconds.`,
    });
  }
  // skip: the route dispatches nothing as system
  if (systemDispatch === undefined) return;
  const namesNoHandler =
    systemDispatch.allow.length === 0 || systemDispatch.allow.some((qn) => qn === "");
  const problem =
    reasonProblem(systemDispatch.reason) ??
    (namesNoHandler ? "allow needs at least one qualified handler name" : undefined);
  if (problem !== undefined) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.httpRouteSystemDispatchInvalid, {
      message: `${route} declares an invalid systemDispatch: ${problem}`,
    });
  }
}

function assertWebSocketPath(featureName: string, path: string): void {
  if (!path.startsWith(WEBSOCKET_ROUTE_PATH_PREFIX)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRoutePathPrefix, {
      message:
        `[Feature ${featureName}] webSocketRoute path "${path}" must start with ` +
        `"${WEBSOCKET_ROUTE_PATH_PREFIX}" — only that namespace rides the /api/* auth chain ` +
        "the upgrade relies on.",
    });
  }
  if (path.includes("*")) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.webSocketRoutePathWildcard, {
      message:
        `[Feature ${featureName}] webSocketRoute path "${path}" must not contain "*" — ` +
        "wildcards would let one route swallow unrelated /api/ws/* paths.",
    });
  }
}

function assertWebSocketLimits(featureName: string, definition: WebSocketRouteDefinition): void {
  const limits = [
    {
      field: "maxMessageBytes",
      max: WEBSOCKET_MAX_PAYLOAD_BYTES,
      rule: DEFINITION_UI_EXTENSION_RULES.webSocketRouteMaxMessageBytesInvalid,
    },
    {
      field: "maxConnectionsPerUser",
      max: WEBSOCKET_MAX_CONNECTIONS_PER_USER_LIMIT,
      rule: DEFINITION_UI_EXTENSION_RULES.webSocketRouteMaxConnectionsInvalid,
    },
  ] as const;
  for (const { field, max, rule } of limits) {
    const value = definition[field];
    if (value === undefined) continue;
    if (Number.isInteger(value) && value >= 1 && value <= max) continue;
    throw bootRuleError(rule, {
      message:
        `[Feature ${featureName}] webSocketRoute "${definition.path}" ${field} must be an ` +
        `integer between 1 and ${max}, got ${value}.`,
    });
  }
}
