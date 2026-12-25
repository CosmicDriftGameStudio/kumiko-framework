import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useIsNarrowViewport } from "@cosmicdrift/kumiko-renderer/web";
import { useAgentState } from "./agent-provider.tsx";

export type AgentTriggerAppearance = "default" | "dark";

// `--promo` is defined by the app's theme; only an app that sets it opts into "dark".
const DARK_BUTTON_CLASS = "gap-1.5 border-promo bg-promo text-promo-foreground hover:bg-promo";
const DARK_ICON_BUTTON_CLASS = `${DARK_BUTTON_CLASS} rounded-lg`;

export function AgentTrigger({
  appearance = "default",
}: {
  readonly appearance?: AgentTriggerAppearance;
}) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { setOpen } = useAgentState();
  const narrowViewport = useIsNarrowViewport();

  if (appearance === "dark") {
    return (
      <Button
        icon="sparkles"
        size={narrowViewport ? "icon" : "md"}
        className={narrowViewport ? DARK_ICON_BUTTON_CLASS : DARK_BUTTON_CLASS}
        onClick={() => setOpen(true)}
        ariaLabel={t("ai-agent:ui.triggerAriaLabel")}
        title={t("ai-agent:ui.triggerAriaLabel")}
        testId="ai-agent-trigger"
      >
        {narrowViewport ? null : (
          <>
            <span>{t("ai-agent:ui.triggerLabel")}</span>
            <kbd className="ml-1 rounded-[4px] bg-primary-foreground/20 px-[5px] py-[2px] font-mono text-[11px]">
              {t("ai-agent:ui.shortcutHint")}
            </kbd>
          </>
        )}
      </Button>
    );
  }

  return (
    <Button
      icon="wand"
      onClick={() => setOpen(true)}
      ariaLabel={t("ai-agent:ui.triggerAriaLabel")}
      title={t("ai-agent:ui.triggerAriaLabel")}
      testId="ai-agent-trigger"
    >
      <span className="max-md:sr-only">
        {t("ai-agent:ui.triggerLabel")}
        <span>{t("ai-agent:ui.shortcutHint")}</span>
      </span>
    </Button>
  );
}
