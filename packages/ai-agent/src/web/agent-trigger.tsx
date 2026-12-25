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

  const dark = appearance === "dark";
  const darkClass = narrowViewport ? DARK_ICON_BUTTON_CLASS : DARK_BUTTON_CLASS;

  return (
    <Button
      variant={dark ? "primary" : "secondary"}
      icon={dark ? "sparkles" : "wand"}
      size={narrowViewport ? "icon" : "md"}
      className={dark ? darkClass : "gap-1.5"}
      onClick={() => setOpen(true)}
      ariaLabel={t("ai-agent:ui.triggerAriaLabel")}
      title={t("ai-agent:ui.triggerAriaLabel")}
      testId="ai-agent-trigger"
    >
      {narrowViewport ? null : (
        <>
          <span>{t("ai-agent:ui.triggerLabel")}</span>
          <kbd
            className={`ml-1 rounded-[4px] px-[5px] py-[2px] font-mono text-[11px] ${dark ? "bg-primary-foreground/20" : "bg-muted text-muted-foreground"}`}
          >
            {t("ai-agent:ui.shortcutHint")}
          </kbd>
        </>
      )}
    </Button>
  );
}
