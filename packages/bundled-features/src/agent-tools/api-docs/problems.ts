import {
  handlerFieldLabelKey,
  handlerTitleKey,
  webhookEventDescriptionKey,
} from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import type { AgentDocGap } from "../agent-doc-lint.ts";
import { formatAgentDocGap } from "../agent-doc-lint.ts";

export type ApiDocsProblem =
  | { readonly kind: "patFeatureMissing" }
  | { readonly kind: "unknownEntryStep"; readonly handler: string }
  | { readonly kind: "docGap"; readonly gap: AgentDocGap }
  | {
      readonly kind: "descriptionTranslationMissing";
      readonly qn: string;
      readonly locale: string;
    }
  | {
      readonly kind: "titleTranslationMissing";
      readonly qn: string;
      readonly locale: string;
    }
  | {
      readonly kind: "fieldLabelMissing";
      readonly qn: string;
      readonly field: string;
      readonly locale: string;
    }
  | {
      readonly kind: "uiWriteOutsideScopes";
      readonly qn: string;
      readonly screens: readonly string[];
    }
  | { readonly kind: "unusedUiOnlyWrite"; readonly pattern: string }
  | { readonly kind: "webhookDeliveryTextMissing"; readonly locale: string }
  | {
      readonly kind: "webhookEventWithoutDescriptionTranslation";
      readonly qn: string;
      readonly locale: string;
    }
  | {
      readonly kind: "webhookExampleVersionMismatch";
      readonly qn: string;
      readonly fileVersion: number;
      readonly contractVersion: number;
    }
  | { readonly kind: "unusedWebhookExample"; readonly fileName: string }
  | {
      readonly kind: "scopeSlugCollision";
      readonly slug: string;
      readonly domains: readonly string[];
    }
  | {
      readonly kind: "invalidTextOverride";
      readonly locale: string;
      readonly key: string;
      readonly cause: string;
    };

export function formatApiDocsProblem(problem: ApiDocsProblem): string {
  switch (problem.kind) {
    case "unknownEntryStep":
      return `[unknownEntryStep] apiDocs.entry names "${problem.handler}", which no token scope reaches, so the step is not shown.`;
    case "patFeatureMissing":
      return "[patFeatureMissing] The app mounts no personal-access-tokens feature with scopes, so there is nothing to document.";
    case "docGap":
      return `[docGap] ${formatAgentDocGap(problem.gap)}`;
    case "descriptionTranslationMissing":
      return `[descriptionTranslationMissing] ${problem.qn} has no \`${problem.locale}\` description translation.`;
    case "titleTranslationMissing":
      return `[titleTranslationMissing] ${problem.qn} has no \`${problem.locale}\` title translation (key ${handlerTitleKey(problem.qn)}).`;
    case "fieldLabelMissing":
      return `[fieldLabelMissing] ${problem.qn} field "${problem.field}" has no \`${problem.locale}\` label (key ${handlerFieldLabelKey(problem.qn, problem.field)}).`;
    case "uiWriteOutsideScopes":
      return `[uiWriteOutsideScopes] ${problem.qn} is used by ${problem.screens.join(", ")} but no token scope grants it. Add it to a scope or list it under apiDocs.uiOnlyWrites.`;
    case "unusedUiOnlyWrite":
      return `[unusedUiOnlyWrite] apiDocs.uiOnlyWrites pattern "${problem.pattern}" matches no UI write outside the scopes.`;
    case "webhookDeliveryTextMissing":
      return `[webhookDeliveryTextMissing] Webhook events are public but apiDocs.webhookDelivery has no \`${problem.locale}\` text.`;
    case "webhookEventWithoutDescriptionTranslation":
      return `[webhookEventWithoutDescriptionTranslation] ${problem.qn} has no \`${problem.locale}\` description translation (key ${webhookEventDescriptionKey(problem.qn)}).`;
    case "webhookExampleVersionMismatch":
      return `[webhookExampleVersionMismatch] The recorded example for ${problem.qn} is version ${problem.fileVersion}, the contract is version ${problem.contractVersion}, so the example is not shown.`;
    case "unusedWebhookExample":
      return `[unusedWebhookExample] The webhook example ${problem.fileName} names no event that a token scope lists.`;
    case "scopeSlugCollision":
      return `[scopeSlugCollision] The scopes ${problem.domains.join(", ")} share the reference page slug "${problem.slug}". Rename one of them.`;
    case "invalidTextOverride":
      return `[invalidTextOverride] apiDocs.texts.${problem.locale}["${problem.key}"]: ${problem.cause}`;
  }
}

export function sortApiDocsProblems(problems: readonly ApiDocsProblem[]): ApiDocsProblem[] {
  const keyed = problems.map((problem) => ({ problem, key: formatApiDocsProblem(problem) }));
  return keyed.sort((a, b) => compareByCodepoint(a.key, b.key)).map(({ problem }) => problem);
}
