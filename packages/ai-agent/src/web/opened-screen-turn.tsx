import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Icon } from "@cosmicdrift/kumiko-renderer/web";
import { type NavigateTarget, screenOpenOf, shortScreenId } from "../lib/navigate-target.ts";
import { translateOrFallback } from "../lib/translate.ts";
import { useAgentClientTools } from "./client-tools.ts";

export function OpenedScreenTurn({ target }: { readonly target: NavigateTarget }) {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { openScreen } = useAgentClientTools();
  const shortId = shortScreenId(target.screenId);
  const title = translateOrFallback(t, `screen:${shortId}.title`, shortId);
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-status-ok-surface text-status-ok">
        <Icon name="check" className="size-3" />
        <span className="sr-only">{t("ai-agent:ui.toolOk")}</span>
      </span>
      <span>{t("ai-agent:ui.openedScreen")}</span>
      <Button
        type="button"
        variant="link"
        onClick={() => {
          const { target: screen, searchParams } = screenOpenOf(target);
          openScreen(screen, searchParams);
        }}
      >
        {title}
      </Button>
    </div>
  );
}
