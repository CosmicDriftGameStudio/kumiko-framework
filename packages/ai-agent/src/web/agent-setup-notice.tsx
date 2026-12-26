import {
  AI_AVAILABILITY_REASONS,
  type AiAvailabilityReason,
} from "@cosmicdrift/kumiko-ai-foundation/web";
import {
  useAppFeatures,
  useNav,
  usePrimitives,
  useQuery,
  useTranslation,
  useUserRoles,
} from "@cosmicdrift/kumiko-renderer";
import { CAPABILITY_AVAILABILITY_QN } from "../constants.ts";
import { type SetupTarget, setupReasonKey, setupTargetFor } from "../lib/setup-target.ts";

export type CapabilityAvailabilityAnswer = {
  readonly capabilities: {
    readonly text: {
      readonly available: boolean;
      readonly reason?: unknown;
      readonly isPlatform?: unknown;
      readonly hasConnection?: unknown;
    };
  };
};

export type TextSetupGap = {
  readonly reason?: AiAvailabilityReason;
  readonly isPlatform?: boolean;
  readonly hasConnection?: boolean;
};

function isAvailabilityReason(value: unknown): value is AiAvailabilityReason {
  return AI_AVAILABILITY_REASONS.some((known) => known === value);
}

function useTextCapability(
  enabled: boolean,
): CapabilityAvailabilityAnswer["capabilities"]["text"] | undefined {
  const availability = useQuery<CapabilityAvailabilityAnswer>(
    CAPABILITY_AVAILABILITY_QN,
    {},
    { enabled },
  );
  return availability.data?.capabilities.text;
}

/** Null while the text capability is usable, still loading or failed to load: the chat stays visible then. The availability query only runs while `enabled` is true. */
export function useTextSetupGap(enabled: boolean): TextSetupGap | null {
  const text = useTextCapability(enabled);
  if (text === undefined || text.available) return null;
  return {
    ...(isAvailabilityReason(text.reason) && { reason: text.reason }),
    ...(typeof text.isPlatform === "boolean" && { isPlatform: text.isPlatform }),
    ...(typeof text.hasConnection === "boolean" && { hasConnection: text.hasConnection }),
  };
}

/** True only once the text capability reported itself available; false while loading or when the query failed. */
export function useTextAssistantAvailable(): boolean {
  return useTextCapability(true)?.available === true;
}

const AI_FOUNDATION_FEATURE = "ai-foundation";

/** The button only shows when the app mounts the screen it would open. */
function useSetupTarget({ reason, isPlatform, hasConnection }: TextSetupGap): SetupTarget | null {
  const roles = useUserRoles();
  const features = useAppFeatures();
  const target = setupTargetFor(roles, reason, isPlatform, hasConnection);
  if (target === null) return null;
  const mounted = features.some(
    (feature) =>
      feature.featureName === AI_FOUNDATION_FEATURE &&
      feature.screens.some((screen) => screen.id === target.screenId),
  );
  return mounted ? target : null;
}

export function AgentSetupNotice({ gap }: { readonly gap: TextSetupGap }) {
  const t = useTranslation();
  const nav = useNav();
  const roles = useUserRoles();
  const { Button, Text } = usePrimitives();
  const target = useSetupTarget(gap);
  const isAdmin =
    roles?.includes("SystemAdmin") === true || roles?.includes("TenantAdmin") === true;
  const message =
    isAdmin && gap.reason !== undefined
      ? t(
          setupReasonKey(
            gap.reason,
            roles?.includes("SystemAdmin") === true,
            gap.isPlatform,
            gap.hasConnection,
          ),
        )
      : t(target !== null ? "ai-agent:ui.setupNeededAdmin" : "ai-agent:ui.setupNeededUser");
  return (
    <div className="flex flex-col items-start gap-3 py-3" data-testid="ai-agent-setup-notice">
      <Text>{message}</Text>
      {target !== null ? (
        <Button
          type="button"
          onClick={() => nav.navigate({ screenId: target.screenId })}
          testId="ai-agent-setup-open-standard-models"
        >
          {t(target.labelKey)}
        </Button>
      ) : null}
    </div>
  );
}
