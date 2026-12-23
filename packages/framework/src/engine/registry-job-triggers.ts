import { isDeclaredEntityVerb } from "@cosmicdrift/kumiko-types/fields";
import type { NameOrRef } from "@cosmicdrift/kumiko-types/handlers";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { resolveName } from "./handler-helpers.ts";
import { ENTITY_LIFECYCLE_VERBS } from "./registry-event-upcasters.ts";
import { allHandlerQns, qualify, type RegistryState } from "./registry-state.ts";

type TriggerQnType = "write" | "query" | "event";

// Jobs trigger on events only (delivered by pipeline/job-trigger-consumer.ts). Short event names
// are qualified against the job's feature and written back: the job runner matches exact QNs.
export function resolveJobTriggers(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    if (!("on" in jobDef.trigger)) continue;
    const triggerOn = jobDef.trigger.on;
    const resolveTrigger = (trigger: NameOrRef): string =>
      resolveJobTriggerName(state, jobName, resolveName(trigger));
    const resolvedOn = isNameOrRefList(triggerOn)
      ? triggerOn.map(resolveTrigger)
      : resolveTrigger(triggerOn);
    if (jobDef.trigger.catchUp) {
      const targets = typeof resolvedOn === "string" ? [resolvedOn] : resolvedOn;
      assertCatchUpReplaysEvents(state, jobName, targets);
    }
    state.jobMap.set(jobName, { ...jobDef, trigger: { ...jobDef.trigger, on: resolvedOn } });
  }
}

function assertCatchUpReplaysEvents(
  state: RegistryState,
  jobName: string,
  targets: readonly string[],
): void {
  const notEvents = targets.filter((qn) => !state.eventMap.has(qn));
  if (notEvents.length > 0) {
    throw new Error(
      `Job "${jobName}" sets trigger.catchUp but ${notEvents.map((qn) => `"${qn}"`).join(", ")} ` +
        `is not an r.defineEvent event. catchUp replays stored events, so every "on" entry must be an event.`,
    );
  }
}

// Array.isArray does not narrow a readonly array out of a union.
function isNameOrRefList(on: NameOrRef | readonly NameOrRef[]): on is readonly NameOrRef[] {
  return Array.isArray(on);
}

// An already-qualified name (e.g. a misspelled own-feature QN) is not a
// short name; qualify() rejects it, and the "no handler" error below names it.
function qualifyShortTriggerName(
  featureName: string,
  type: TriggerQnType,
  trigger: string,
): string[] {
  try {
    return [qualify(featureName, type, trigger)];
  } catch {
    return [];
  }
}

function resolveJobTriggerName(state: RegistryState, jobName: string, trigger: string): string {
  if (state.eventMap.has(trigger) || isEntityLifecycleEventType(state, trigger)) return trigger;
  const featureName = state.jobFeatureMap.get(jobName);
  const qualifyAs = (types: readonly TriggerQnType[]): string[] =>
    featureName === undefined
      ? []
      : types.flatMap((type) => qualifyShortTriggerName(featureName, type, trigger));
  const eventCandidates = qualifyAs(["event"]);
  const eventMatch = eventCandidates.find((qn) => state.eventMap.has(qn));
  if (eventMatch !== undefined) return eventMatch;
  const allHandlers = allHandlerQns(state);
  const handlerMatch = [trigger, ...qualifyAs(["write", "query"])].find((qn) =>
    allHandlers.has(qn),
  );
  if (handlerMatch !== undefined) {
    throw new Error(
      `Job "${jobName}" triggers on handler "${handlerMatch}". Jobs trigger on events only: a handler trigger ` +
        `fired after the commit and was lost when the process died before the enqueue. Append an r.defineEvent ` +
        `event in the handler (ctx.events.append) and trigger on it, or trigger on the entity event ` +
        `"<entity>.created|updated|deleted|restored|forgotten".`,
    );
  }
  throw new Error(
    `Job "${jobName}" triggers on "${trigger}" but no event with that name exists. ` +
      `Tried: ${[trigger, ...eventCandidates].map((name) => `"${name}"`).join(", ")}`,
  );
}

function isEntityLifecycleEventType(state: RegistryState, name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  const verb = name.slice(dot + 1);
  const entity = state.entityMap.get(name.slice(0, dot));
  if (entity === undefined) return false;
  return isOneOf(ENTITY_LIFECYCLE_VERBS, verb) || isDeclaredEntityVerb(entity, verb);
}
