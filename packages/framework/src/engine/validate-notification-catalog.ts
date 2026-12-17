import type { NotificationDefinition } from "@cosmicdrift/kumiko-types/config";
import type { RegistryState } from "./registry-state.ts";

export const KEBAB_NOTIFICATION_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function notificationLabel(featureName: string, notificationName: string): string {
  return `Notification "${featureName}:notify:${notificationName}"`;
}

type CatalogEntry = NonNullable<NotificationDefinition["catalog"]>;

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

export function validateNotificationCatalogCategories(state: RegistryState): void {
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
