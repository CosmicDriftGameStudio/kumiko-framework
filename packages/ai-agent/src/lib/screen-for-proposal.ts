// @runtime client
import type { FeatureSchema } from "@cosmicdrift/kumiko-renderer";
import { isCallResultReference } from "../call-references.ts";
import { isRecordWithId } from "../record.ts";

type Screen = FeatureSchema["screens"][number];

// QNs have the shape <feature>:<verb>:<entity>:<action> — the entity segment
// doubles as the client-navigable entity name.
export function entityFromHandlerQn(handlerQn: string): string | undefined {
  const parts = handlerQn.split(":");
  return parts.length === 4 ? parts[2] : undefined;
}

function findScreen(
  features: readonly FeatureSchema[],
  predicate: (screen: Screen) => boolean,
): string | undefined {
  for (const feature of features) {
    const screen = feature.screens.find(predicate);
    if (screen !== undefined) {
      return screen.id;
    }
  }
  return undefined;
}

// The "check in form" button on a proposal card should open the exact form
// the proposed write runs through, not just any screen for the entity — an
// entityList screen for the same entity matches the old entity-only lookup
// too, but opens a list instead of the form the button promises.
// Falls through in three stages, first match wins:
//   1. the actionForm screen whose `handler` is this exact write QN
//   2. the entityEdit screen for the QN's entity (create/update form)
//   3. any screen for that entity (mirrors the previous entity-only lookup)
export function actionFormScreenId(
  features: readonly FeatureSchema[],
  handlerQn: string,
): string | undefined {
  return findScreen(
    features,
    (screen) => screen.type === "actionForm" && screen.handler === handlerQn,
  );
}

export function screenIdForProposal(
  features: readonly FeatureSchema[],
  handlerQn: string,
): string | undefined {
  const exactActionForm = actionFormScreenId(features, handlerQn);
  if (exactActionForm !== undefined) {
    return exactActionForm;
  }

  const entity = entityFromHandlerQn(handlerQn);
  if (entity === undefined) {
    return undefined;
  }

  const entityEdit = findScreen(
    features,
    (screen) => screen.type === "entityEdit" && screen.entity === entity,
  );
  if (entityEdit !== undefined) {
    return entityEdit;
  }

  return screenIdForEntity(features, entity);
}

export function screenIdForEntity(
  features: readonly FeatureSchema[],
  entity: string,
): string | undefined {
  return findScreen(
    features,
    (screen) => ("entity" in screen ? screen.entity : undefined) === entity,
  );
}

export type ProposalFormTarget = {
  readonly screenId: string;
  /** Record id; without it an entityEdit screen opens in create mode. */
  readonly entityId?: string;
};

function actionFromHandlerQn(handlerQn: string): string | undefined {
  const parts = handlerQn.split(":");
  return parts.length === 4 ? parts[3] : undefined;
}

export function isDeleteHandlerQn(handlerQn: string): boolean {
  return actionFromHandlerQn(handlerQn) === "delete";
}

// Target for the "check in form" button. An entityEdit screen without a
// record id opens in create mode, so it only fits a create proposal or a
// proposal that names its record; a delete proposal has no form to prefill.
export function formTargetForProposal(
  features: readonly FeatureSchema[],
  handlerQn: string,
  input: Readonly<Record<string, unknown>>,
): ProposalFormTarget | undefined {
  const exactActionForm = actionFormScreenId(features, handlerQn);
  if (exactActionForm !== undefined) {
    return { screenId: exactActionForm };
  }

  const entity = entityFromHandlerQn(handlerQn);
  const action = actionFromHandlerQn(handlerQn);
  if (entity === undefined || isDeleteHandlerQn(handlerQn)) {
    return undefined;
  }

  // A reference to an earlier plan step names no record yet.
  const recordId = isRecordWithId(input) && !isCallResultReference(input.id) ? input.id : undefined;
  if (action === "create" || recordId !== undefined) {
    const entityEdit = findScreen(
      features,
      (screen) => screen.type === "entityEdit" && screen.entity === entity,
    );
    if (entityEdit !== undefined) {
      return { screenId: entityEdit, ...(action === "create" ? {} : { entityId: recordId }) };
    }
  }

  const otherScreen = findScreen(
    features,
    (screen) =>
      screen.type !== "entityEdit" && ("entity" in screen ? screen.entity : undefined) === entity,
  );
  return otherScreen === undefined ? undefined : { screenId: otherScreen };
}
