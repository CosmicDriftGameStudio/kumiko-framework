import { createFallbackLogger } from "../logging/utils.ts";
import type { FeatureSchema, WorkspaceSchema } from "../ui-types/index.ts";
import { type ConfigFeatureSchema, SETTINGS_HUB_FEATURE } from "./build-config-feature-schema.ts";

const log = createFallbackLogger("kumiko");

const HUB_NAV_PREFIX = `${SETTINGS_HUB_FEATURE}:nav:`;
const hubNavQn = (shortId: string): string => `${HUB_NAV_PREFIX}${shortId}`;

/** Adds the generated Hub screens/navs to `features` and returns the workspaces that show them. */
export function attachSettingsHub(
  features: FeatureSchema[],
  appWorkspaces: WorkspaceSchema[],
  generated: ConfigFeatureSchema,
  authoringWarnings: boolean,
): WorkspaceSchema[] {
  if (generated.screens.length === 0) return appWorkspaces;
  mergeSettingsHubIntoConfigFeature(features, generated);
  // Flip protection: applies only to apps that already use workspaces. For an
  // app without workspaces, app.workspaces remains undefined, so the renderer
  // shows all navs without filtering, including the Hub navs.
  if (appWorkspaces.length === 0) return appWorkspaces;
  const placed = placeSettingsHub(appWorkspaces, generated);
  if (authoringWarnings) {
    warnUnplacedAudiences(placed.unplaced);
    warnDanglingAudienceRefs(placed.danglingRefs);
  }
  return placed.standalone === undefined
    ? placed.workspaces
    : [...placed.workspaces, placed.standalone];
}

// Attaches the generated Hub screens/navs to the config FeatureSchema
// (qualified as config:screen:* / config:nav:*). If it does not yet exist
// (because the config bundled feature is not mounted), it is created. Using
// find-or-create instead of an unconditional push prevents a second
// FeatureSchema with the same featureName.
function mergeSettingsHubIntoConfigFeature(
  features: FeatureSchema[],
  generated: ConfigFeatureSchema,
): void {
  const existing = features.find((f) => f.featureName === SETTINGS_HUB_FEATURE);
  if (existing === undefined) {
    features.push({
      featureName: SETTINGS_HUB_FEATURE,
      entities: {},
      screens: generated.screens,
      navs: generated.navs,
      ...(generated.translations !== undefined && { translations: generated.translations }),
    });
    return;
  }
  features[features.indexOf(existing)] = {
    ...existing,
    screens: [...existing.screens, ...generated.screens],
    navs: [...(existing.navs ?? []), ...generated.navs],
    ...(generated.translations !== undefined && {
      translations: { ...existing.translations, ...generated.translations },
    }),
  };
}

// Audience children referenced via navMembers get attached inline (slice-filter would otherwise hide non-member children); the standalone switcher keeps only unplaced audiences so nothing duplicates or silently vanishes.
function placeSettingsHub(
  appWorkspaces: readonly WorkspaceSchema[],
  generated: ConfigFeatureSchema,
) {
  const audienceShortIds = new Set(
    generated.navs.filter((nav) => nav.parent === undefined).map((nav) => nav.id),
  );
  const childNavs = generated.navs.filter((nav) => nav.parent !== undefined);
  const childParent = new Map(childNavs.map((nav) => [nav.id, nav.parent]));
  const childrenByAudience = Map.groupBy(childNavs, (nav) => nav.parent);

  const hubRefsOf = (members: readonly string[]): string[] =>
    members
      .filter((member) => member.startsWith(HUB_NAV_PREFIX))
      .map((member) => member.slice(HUB_NAV_PREFIX.length));
  const allRefs = appWorkspaces.flatMap((ws) => hubRefsOf(ws.navMembers));
  const placedAudiences = new Set(allRefs.filter((id) => audienceShortIds.has(id)));
  // Config-hub navs a workspace references but that were never generated (no
  // audience and no known child) — e.g. `config:nav:audience-user` without any
  // registered user-scope config keys. Otherwise the reference vanishes
  // silently (silent-skip).
  const danglingRefs = [
    ...new Set(allRefs.filter((id) => !audienceShortIds.has(id) && !childParent.has(id))),
  ];

  const workspaces = appWorkspaces.map((ws) => {
    const childQns = hubRefsOf(ws.navMembers)
      .filter((id) => audienceShortIds.has(id))
      .flatMap((id) => (childrenByAudience.get(id) ?? []).map((child) => hubNavQn(child.id)));
    const additions = [...new Set(childQns)].filter((qn) => !ws.navMembers.includes(qn));
    return additions.length > 0 ? { ...ws, navMembers: [...ws.navMembers, ...additions] } : ws;
  });

  const audienceOf = (shortId: string): string =>
    audienceShortIds.has(shortId) ? shortId : (childParent.get(shortId) ?? shortId);
  let standalone: WorkspaceSchema | undefined;
  if (generated.workspace !== undefined && placedAudiences.size < audienceShortIds.size) {
    const remaining = generated.workspace.navMembers.filter((member) => {
      const shortId = member.startsWith(HUB_NAV_PREFIX)
        ? member.slice(HUB_NAV_PREFIX.length)
        : member;
      return !placedAudiences.has(audienceOf(shortId));
    });
    if (remaining.length > 0) standalone = { ...generated.workspace, navMembers: remaining };
  }

  const unplaced =
    placedAudiences.size > 0 ? [...audienceShortIds].filter((id) => !placedAudiences.has(id)) : [];
  return { workspaces, standalone, unplaced, danglingRefs };
}

function warnUnplacedAudiences(unplaced: readonly string[]): void {
  // skip: every audience placed — nothing to warn about
  if (unplaced.length === 0) return;
  log.warn(
    `Settings-Hub: ${unplaced.join(", ")} nicht in einer App-Workspace platziert — ` +
      `erscheint im Standalone-"Einstellungen"-Tab. Referenziere ` +
      `${unplaced.map(hubNavQn).join(", ")} ` +
      `in einer r.workspace.nav, um die Gruppe inline zu zeigen.`,
  );
}

function warnDanglingAudienceRefs(dangling: readonly string[]): void {
  // skip: no dangling refs — nothing to warn about
  if (dangling.length === 0) return;
  log.warn(
    `Settings-Hub: ${dangling.map(hubNavQn).join(", ")} in einer Workspace referenziert, aber nie generiert — ` +
      `keine Config-Keys für diesen Scope registriert. Tippfehler oder ` +
      `vorzeitige Referenz? Der Eintrag rendert sonst unsichtbar.`,
  );
}
