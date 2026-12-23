import type {
  EntityProjectionExtension,
  MultiStreamProjectionDefinition,
  ProjectionDefinition,
} from "@cosmicdrift/kumiko-types/projection";
import { markExecutorManagedTable } from "../db/executor-managed-tables.ts";
import { TENANT_COLUMN } from "../db/render-rls-ddl.ts";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_UI_EXTENSION_RULES } from "./boot-validator/definition-ui-extensions-rules.ts";
import { crossTenantTargetProblem } from "./cross-tenant-target.ts";
import { reasonProblem } from "./escape-hatch-reason.ts";
import type { FeatureBuilderState } from "./feature-builder-state.ts";
import { kebabNameMessage } from "./kebab-name-message.ts";
import { columnSqlName } from "./ownership.ts";
import { isKebabSegment } from "./qualified-name.ts";

export function buildProjectionMethods(state: FeatureBuilderState, name: string) {
  return {
    projection(definition: ProjectionDefinition): void {
      // Rejected at the registration site so the stack trace points at the feature
      // file, not at registry-boot where the name gets qualified.
      if (!isKebabSegment(definition.name)) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.projectionNameNotKebab, {
          message: kebabNameMessage(name, "Projection name", definition.name),
        });
      }
      if (state.projections[definition.name]) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.projectionNameDuplicate, {
          message:
            `[Feature ${name}] Projection "${definition.name}" already registered. ` +
            `Projection names must be unique per feature.`,
        });
      }
      if (typeof definition.table === "object" && definition.table !== null) {
        markExecutorManagedTable(definition.table);
      }
      state.projections[definition.name] = definition;
    },
    multiStreamProjection(definition: MultiStreamProjectionDefinition): void {
      assertMultiStreamProjectionName(state, name, definition.name);
      if (Object.keys(definition.apply).length === 0) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionWithoutApply, {
          message:
            `[Feature ${name}] MultiStreamProjection "${definition.name}" has no apply handlers. ` +
            `Declare at least one event type it reacts to, otherwise the dispatcher has nothing to route.`,
        });
      }
      const problem = crossTenantProblem(definition);
      if (problem !== undefined) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionCrossTenantInvalid, {
          message: `[Feature ${name}] MultiStreamProjection "${definition.name}" declares an invalid crossTenant — ${problem}`,
        });
      }
      state.multiStreamProjections[definition.name] = definition;
    },
    extendEntityProjection(entityName: string, extension: EntityProjectionExtension): void {
      if (Object.keys(extension.apply).length === 0) {
        throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.extendEntityProjectionWithoutApply, {
          message:
            `[Feature ${name}] extendEntityProjection("${entityName}") has no apply handlers. ` +
            `Declare at least one event type, otherwise the rebuild replay has nothing to do.`,
        });
      }
      // Entity existence + apply-key collisions are validated at registry
      // build — r.entity may legally be called after this in the same feature.
      state.entityProjectionExtensions[entityName] ??= [];
      state.entityProjectionExtensions[entityName].push(extension);
    },
  };
}

function assertMultiStreamProjectionName(
  state: FeatureBuilderState,
  featureName: string,
  projectionName: string,
): void {
  if (!isKebabSegment(projectionName)) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionNameNotKebab, {
      message: kebabNameMessage(featureName, "MultiStreamProjection name", projectionName),
    });
  }
  if (state.multiStreamProjections[projectionName] || state.projections[projectionName]) {
    throw bootRuleError(DEFINITION_UI_EXTENSION_RULES.multiStreamProjectionNameDuplicate, {
      message:
        `[Feature ${featureName}] Projection name "${projectionName}" already registered. ` +
        `r.projection and r.multiStreamProjection share a namespace — pick a unique short name.`,
    });
  }
}

function crossTenantProblem({
  crossTenant,
  table,
}: MultiStreamProjectionDefinition): string | undefined {
  if (crossTenant === undefined) return undefined;
  const { targetTenant, reason } = crossTenant;
  const targetProblem =
    typeof targetTenant === "function" ? undefined : crossTenantTargetProblem(targetTenant);
  if (targetProblem !== undefined) return targetProblem;
  if (typeof reason !== "string") {
    return "reason is required: state why this projection reads every tenant";
  }
  const reasonIssue = reasonProblem(reason);
  if (reasonIssue !== undefined) return reasonIssue;
  if (table !== undefined && columnSqlName(table, "tenantId") !== TENANT_COLUMN) {
    return `its table needs a "${TENANT_COLUMN}" column, otherwise row-level security cannot keep the rows in the target tenant`;
  }
  return undefined;
}
