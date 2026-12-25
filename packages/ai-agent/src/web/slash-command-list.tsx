import { usePrimitives } from "@cosmicdrift/kumiko-renderer";
import { useRef } from "react";
import type { Translate } from "../lib/translate.ts";
import { useIsDockedPresentation } from "./agent-presentation.tsx";
import type { SlashCommandMenu } from "./use-slash-command-menu.ts";

export function SlashCommandList({
  menu,
  t,
}: {
  readonly menu: SlashCommandMenu;
  readonly t: Translate;
}) {
  const { Button, Text } = usePrimitives();
  const docked = useIsDockedPresentation();
  const listRef = useRef<HTMLUListElement>(null);
  if (!menu.open) return null;
  return (
    <ul
      ref={listRef}
      className={
        docked
          ? "ai-agent-cmd-pop absolute inset-x-4 bottom-[calc(100%-2px)] z-10 flex flex-col p-1"
          : "flex flex-col gap-1"
      }
      aria-label={t("ai-agent:ui.slashCommands")}
      data-testid="ai-agent-slash-commands"
    >
      {menu.matches.map((command, index) => {
        const active = index === menu.activeIndex;
        return (
          <li key={command.id}>
            <Button
              type="button"
              variant={active && !docked ? "secondary" : "ghost"}
              size="sm"
              width="full"
              className={
                docked
                  ? `h-auto justify-between gap-3 rounded-[5px] px-2.5 py-[7px] text-[12.5px] font-normal ${active ? "bg-primary/10 text-primary" : ""}`
                  : "h-auto justify-start whitespace-normal py-1.5"
              }
              pressed={active}
              onClick={() => menu.run(command, listRef.current?.ownerDocument ?? document)}
              testId={`ai-agent-slash-command-${command.id}`}
            >
              <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3 text-left">
                <Text variant="code">/{t(command.label)}</Text>
                {command.description === undefined ? null : (
                  <Text variant="muted">{t(command.description)}</Text>
                )}
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
