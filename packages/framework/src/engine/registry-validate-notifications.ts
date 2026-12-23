import type { NotificationDefinition } from "@cosmicdrift/kumiko-types/config";
import type { PostSaveHookFn } from "@cosmicdrift/kumiko-types/hooks";
import { HookPhases } from "./hook-helpers.ts";
import { allHandlerQns, qualify, type RegistryState } from "./registry-state.ts";

// Runs after all features are registered so cross-feature triggers resolve.
export function resolveNotificationTriggersAndRegisterHooks(state: RegistryState): void {
  const allHandlers = allHandlerQns(state);
  for (const [qualifiedName, featureName] of state.notificationFeatureMap) {
    const notifDef = state.notificationMap.get(qualifiedName);
    // Both maps are filled together.
    if (notifDef === undefined) continue;
    const { trigger, recipient, data } = notifDef;
    // Trigger-less notifications are only sent explicitly via ctx.notify.
    if (trigger === undefined || recipient === undefined || data === undefined) continue;

    const triggerOn = resolveTriggerHandler(
      allHandlers,
      { qualifiedName, featureName },
      trigger.on,
    );
    state.notificationMap.set(qualifiedName, { ...notifDef, trigger: { on: triggerOn } });
    state.postSaveHooks
      .getOrInsertComputed(triggerOn, () => [])
      .push({
        phase: HookPhases.afterCommit,
        featureName,
        fn: notifyAfterSave(qualifiedName, recipient, data),
      });
  }
}

// A fully qualified trigger is taken as is; a short one means the own feature, write before query.
function resolveTriggerHandler(
  allHandlers: ReadonlySet<string>,
  notification: { readonly qualifiedName: string; readonly featureName: string },
  triggerName: string,
): string {
  if (allHandlers.has(triggerName)) return triggerName;
  const writeQn = qualify(notification.featureName, "write", triggerName);
  const queryQn = qualify(notification.featureName, "query", triggerName);
  if (allHandlers.has(writeQn)) return writeQn;
  if (allHandlers.has(queryQn)) return queryQn;
  throw new Error(
    `Notification "${notification.qualifiedName}" triggers on "${triggerName}" ` +
      `but no handler with that name exists. ` +
      `Tried: "${triggerName}", "${writeQn}", and "${queryQn}"`,
  );
}

function notifyAfterSave(
  qualifiedName: string,
  recipient: NonNullable<NotificationDefinition["recipient"]>,
  buildData: NonNullable<NotificationDefinition["data"]>,
): PostSaveHookFn {
  return async (result, context) => {
    if (!context.notify) {
      context.obs.log?.debug(
        `notification ${qualifiedName}: skipping — no notify function configured on context`,
      );
      // skip: the context has no notifier
      return;
    }
    const to = recipient(result);
    if (to === null) {
      context.obs.log?.debug(
        `notification ${qualifiedName}: skipping — recipient resolver returned null for result ${result.id}`,
      );
      // skip: the resolver opted out for this row
      return;
    }
    const data = buildData(result);
    await context.notify(qualifiedName, { to, data });
  };
}

// The record mapping feeds template variables from an entity row, so every part
// of it is checked against the finished registry: entity, variables, field roots.
export function validateNotificationRecordMappings(state: RegistryState): void {
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    const { record, variables } = notifDef;
    if (record === undefined) continue;
    const where = `Notification "${qualifiedName}" record mapping`;
    const entity = state.entityMap.get(record.entity);
    if (entity === undefined) {
      throw new Error(`${where}: entity "${record.entity}" is not registered`);
    }
    if (variables === undefined) {
      throw new Error(`${where} needs declared variables to map onto`);
    }
    for (const [variable, path] of Object.entries(record.map)) {
      if (!Object.hasOwn(variables, variable)) {
        throw new Error(`${where}: "${variable}" is not a declared variable`);
      }
      const root = path.split(".")[0] ?? "";
      if (root !== "id" && !Object.hasOwn(entity.fields, root)) {
        throw new Error(
          `${where}: path "${path}" for variable "${variable}" does not start with a field of entity "${record.entity}"`,
        );
      }
    }
  }
}

export function validateNotificationRenamedFrom(state: RegistryState): void {
  const ownerByAlias = new Map<string, string>();
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    for (const alias of notifDef.renamedFrom ?? []) {
      const where = `Notification "${qualifiedName}" renamedFrom "${alias}"`;
      if (alias === "*") {
        throw new Error(`${where}: "*" is the preference wildcard, not a notification name`);
      }
      if (state.notificationMap.has(alias)) {
        throw new Error(
          `${where} is a current notification name; remove it from renamedFrom or rename the notification`,
        );
      }
      const otherOwner = ownerByAlias.get(alias);
      if (otherOwner !== undefined && otherOwner !== qualifiedName) {
        throw new Error(
          `${where} is also declared by notification "${otherOwner}"; an alias can have only one owner, remove it from one of them`,
        );
      }
      ownerByAlias.set(alias, qualifiedName);
    }
  }
}
