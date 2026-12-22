import type { NotificationDefinition } from "@cosmicdrift/kumiko-types/config";
import { ROLES } from "../auth/roles.ts";
import { assertReason } from "./escape-hatch-reason.ts";
import type { RegistryState } from "./registry-state.ts";

export const KEBAB_NOTIFICATION_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function notificationLabel(featureName: string, notificationName: string): string {
  return `Notification "${featureName}:notify:${notificationName}"`;
}

type CatalogEntry = NonNullable<NotificationDefinition["catalog"]>;

function validateCatalogProof(where: string, catalog: CatalogEntry): void {
  const { proof } = catalog;
  if (proof === undefined) return;
  if (proof.keepDays !== undefined && (!Number.isInteger(proof.keepDays) || proof.keepDays <= 0)) {
    throw new Error(
      `${where}: proof.keepDays must be a whole number of days above 0 (got ${String(proof.keepDays)}); leave it out to keep the proof for 3 years`,
    );
  }
  if (catalog.channels["email"] === undefined) {
    throw new Error(
      `${where}: proof keeps the text of a mail, but the channels have no "email"; add the email channel or remove proof`,
    );
  }
  if (proof.noCredentials !== undefined) {
    assertReason(`${where}: proof.noCredentials`, proof.noCredentials.reason);
  } else if (catalog.kind === "security") {
    throw new Error(
      `${where}: proof for kind "security" needs proof.noCredentials: { reason }, because a security message can carry codes or sign-in links that stay readable in the stored proof; state why this one carries neither, or remove proof`,
    );
  }
  if (catalog.kind === "marketing") {
    throw new Error(
      `${where}: proof is not allowed for kind "marketing", because a proof is kept for years and marketing needs consent that can be withdrawn; remove proof or change the kind`,
    );
  }
}

function validateRecipientRolesShape(where: string, catalog: CatalogEntry): void {
  if (catalog.recipientRoles === undefined) return;
  if (catalog.recipientRoles.length === 0) {
    throw new Error(
      `${where}: recipientRoles is empty, so no member would ever see the switch; list at least one role or remove recipientRoles`,
    );
  }
  if (catalog.recipientRoles.includes(ROLES.SystemAdmin)) {
    throw new Error(
      `${where}: recipientRoles cannot name SystemAdmin, because the system tenant has no membership row and the switch would never show; use audience "operator" for a message only SystemAdmins receive`,
    );
  }
  if (catalog.audience !== undefined) {
    throw new Error(
      `${where}: recipientRoles only narrows the members of an administration, so it cannot be combined with audience "${catalog.audience}"; remove one of them`,
    );
  }
}

function validateCatalogBasics(where: string, catalog: CatalogEntry): void {
  if (!KEBAB_NOTIFICATION_NAME.test(catalog.category)) {
    throw new Error(
      `${where}: category "${catalog.category}" must be kebab-case (lowercase, digits, dashes); it is the word users see in their settings`,
    );
  }
  if (!Number.isInteger(catalog.timeToLiveMinutes) || catalog.timeToLiveMinutes <= 0) {
    throw new Error(
      `${where}: timeToLiveMinutes must be a whole number above 0 (got ${String(catalog.timeToLiveMinutes)}); it is how long the message may wait before it is dropped as expired`,
    );
  }
  if (Object.keys(catalog.channels).length === 0) {
    throw new Error(
      `${where}: channels is empty, so the notification could never be sent; list at least one channel with "on" or "off"`,
    );
  }
  validateCatalogProof(where, catalog);
  if (
    catalog.substitute !== undefined &&
    (catalog.kind === "security" || catalog.kind === "marketing")
  ) {
    throw new Error(
      `${where}: substitute is not allowed for kind "${catalog.kind}"; ${catalog.kind === "security" ? "a security message must reach only the person it is about, so a substitute would read it" : "marketing needs the consent of the person, which a substitute cannot give"}. Remove substitute or change the kind`,
    );
  }
  validateRecipientRolesShape(where, catalog);
  if (catalog.sound !== undefined && catalog.kind !== "alarm") {
    throw new Error(
      `${where}: sound is only for kind "alarm" (got "${catalog.kind}"); a ringing message must be a real alarm, so remove sound or change the kind`,
    );
  }
}

function validateCatalogKind(
  where: string,
  catalog: CatalogEntry,
  notifDef: NotificationDefinition,
): void {
  const states = Object.values(catalog.channels);
  if (catalog.kind === "security") {
    if (states.includes("off")) {
      throw new Error(
        `${where}: kind "security" cannot be switched off, so every channel must be "on"; remove the "off" channels from the entry`,
      );
    }
    if (notifDef.unsubscribe === true || notifDef.requiresOptIn === true) {
      throw new Error(
        `${where}: kind "security" never carries an unsubscribe link or needs an opt-in; remove unsubscribe and requiresOptIn from the notification`,
      );
    }
  }
  if ((catalog.kind === "notice" || catalog.kind === "alarm") && notifDef.requiresOptIn === true) {
    throw new Error(
      `${where}: kind "${catalog.kind}" cannot use requiresOptIn: true, because only marketing enforces it with a catalog entry; set the channel that needs consent to "off" so the person has to switch it on themselves, and remove requiresOptIn`,
    );
  }
  if (catalog.kind === "marketing") {
    if (notifDef.requiresOptIn !== true) {
      throw new Error(
        `${where}: kind "marketing" needs consent, so declare requiresOptIn: true on the notification`,
      );
    }
    if (states.includes("on")) {
      throw new Error(
        `${where}: kind "marketing" is off until the person agrees, so every channel must be "off"; set the "on" channels to "off"`,
      );
    }
    if (catalog.channels["email"] !== undefined && notifDef.unsubscribe !== true) {
      throw new Error(
        `${where}: kind "marketing" with the email channel needs unsubscribe: true on the notification so the mail carries an unsubscribe link`,
      );
    }
  }
}

export function validateNotificationCatalog(
  featureName: string,
  notificationName: string,
  notifDef: NotificationDefinition,
): void {
  const { catalog } = notifDef;
  // skip: a notification without a catalog entry keeps the pre-catalog behaviour
  if (catalog === undefined) return;
  const where = `${notificationLabel(featureName, notificationName)} catalog entry`;
  validateCatalogBasics(where, catalog);
  validateCatalogKind(where, catalog, notifDef);
}

function roleSetKey(catalog: CatalogEntry): string {
  return catalog.recipientRoles === undefined
    ? ""
    : [...new Set(catalog.recipientRoles)].sort((a, b) => a.localeCompare(b)).join(",");
}

function describeRoles(catalog: CatalogEntry): string {
  return catalog.recipientRoles === undefined
    ? "no recipientRoles"
    : `recipientRoles [${catalog.recipientRoles.join(", ")}]`;
}

// Channels and the effective value of a category come from all its member entries, so they must reach the same members.
function validateCategoryRecipientRoles(state: RegistryState): void {
  const firstByCategory = new Map<string, { catalog: CatalogEntry; notification: string }>();
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    const { catalog } = notifDef;
    if (catalog === undefined || catalog.audience !== undefined) continue;
    const first = firstByCategory.get(catalog.category);
    if (first === undefined) {
      firstByCategory.set(catalog.category, { catalog, notification: qualifiedName });
    } else if (roleSetKey(first.catalog) !== roleSetKey(catalog)) {
      throw new Error(
        `Notification "${qualifiedName}" has ${describeRoles(catalog)} in category "${catalog.category}", but "${first.notification}" has ${describeRoles(first.catalog)}; one category must reach the same members, so give both the same recipientRoles or move one into a category of its own`,
      );
    }
  }
}

export function validateNotificationCatalogCategories(state: RegistryState): void {
  validateCategoryRecipientRoles(state);
  const ownerByCategory = new Map<string, { kind: string; notification: string }>();
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    const { catalog } = notifDef;
    if (catalog === undefined) continue;
    const first = ownerByCategory.get(catalog.category);
    if (first !== undefined && first.kind !== catalog.kind) {
      throw new Error(
        `Notification "${qualifiedName}" puts category "${catalog.category}" under kind "${catalog.kind}", but "${first.notification}" already uses it for kind "${first.kind}"; a category belongs to one kind, so rename the category of one of them`,
      );
    }
    if (first === undefined) {
      ownerByCategory.set(catalog.category, { kind: catalog.kind, notification: qualifiedName });
    }
  }
}
