import type { RegisteredSignatureRoute } from "@cosmicdrift/kumiko-types/signature-route";
import { type ExtraRouteDefinition, ExtraRouteEntries, signatureRoute } from "./extra-route.ts";
import type { ServerOptions } from "./server.ts";
import { frameworkPathShadowedBy, honoPathToRegex } from "./server-extra-routes.ts";
import { makeHttpRouteDispatch } from "./server-feature-http-routes.ts";
import type { ServerWiring } from "./server-wiring.ts";

type DeclaredRoute = {
  readonly method: string;
  readonly path: string;
  readonly declaredBy: string;
  readonly isAppExtraRoute?: boolean;
};

/** The app's extraRoutes plus every r.signatureRoute of its features, checked against each other.
 *  `wiring` is read per request only: it is resolved from the list this returns. */
export function withFeatureSignatureRoutes(
  options: Pick<ServerOptions, "registry" | "extraRoutes">,
  wiring: () => ServerWiring,
): readonly ExtraRouteDefinition[] {
  const appRoutes = options.extraRoutes ?? [];
  const taken: DeclaredRoute[] = appRoutes.map(({ method, path }) => ({
    method,
    path,
    declaredBy: "extraRoutes",
    isAppExtraRoute: true,
  }));
  const features = [...options.registry.features.values()];
  for (const feature of features) {
    for (const { method, path } of Object.values(feature.httpRoutes)) {
      taken.push({ method, path, declaredBy: `r.httpRoute of feature "${feature.name}"` });
    }
  }
  const featureRoutes: ExtraRouteDefinition[] = [];
  for (const feature of features) {
    for (const route of Object.values(feature.signatureRoutes ?? {})) {
      const declared = {
        method: route.method,
        path: route.path,
        declaredBy: `r.signatureRoute of feature "${feature.name}"`,
      };
      assertFree(declared, taken);
      taken.push(declared);
      featureRoutes.push(toExtraRoute(route, wiring));
    }
  }
  return [...appRoutes, ...featureRoutes];
}

function assertFree(route: DeclaredRoute, taken: readonly DeclaredRoute[]): void {
  const label = `[kumiko] ${route.declaredBy}: "${route.method} ${route.path}"`;
  const frameworkPath = frameworkPathShadowedBy(route.path);
  if (frameworkPath !== undefined) {
    throw new Error(
      `${label} must not match the framework path "${frameworkPath}": it would bypass the auth chain for it.`,
    );
  }
  const clash = taken.find(
    (other) =>
      other.method === route.method &&
      (honoPathToRegex(other.path).test(route.path) ||
        honoPathToRegex(route.path).test(other.path)),
  );
  if (clash === undefined) return;
  const hint = clash.isAppExtraRoute
    ? " The feature mounts this route itself: remove it from extraRoutes."
    : "";
  throw new Error(
    `${label} is already taken by "${clash.method} ${clash.path}" (${clash.declaredBy}).${hint}`,
  );
}

function toExtraRoute(
  route: RegisteredSignatureRoute,
  wiring: () => ServerWiring,
): ExtraRouteDefinition {
  const { method, path, rateLimit, systemDispatch } = route;
  return signatureRoute<Awaited<ReturnType<RegisteredSignatureRoute["accept"]>>>({
    method,
    path,
    entry: ExtraRouteEntries.signature,
    ...(rateLimit && { rateLimit }),
    verify: route.accept,
    // Not the deps of an app's signature route: a feature reaches only the handlers it allows.
    handler: (c, respond, { registry, secrets, clientIp }) => {
      const { dispatcher, clientIpResolver, context } = wiring();
      return respond(c, {
        registry,
        ...(secrets && { secrets }),
        clientIp,
        dispatch: makeHttpRouteDispatch({
          c,
          dispatcher,
          clientIpResolver,
          route: { method, path, anonymous: true, systemDispatch, declaredBy: "r.signatureRoute" },
          context,
        }),
      });
    },
  });
}
