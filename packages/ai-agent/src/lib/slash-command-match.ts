// @runtime client
import type { AvailableSlashCommand } from "../slash-command-types.ts";
import type { Translate } from "./translate.ts";

/** The text after a leading "/", or undefined when the draft is no slash command. */
export function slashCommandQuery(draft: string): string | undefined {
  if (!draft.startsWith("/") || draft.includes("\n")) return undefined;
  return draft.slice(1);
}

function foldedForMatch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function matchingSlashCommands(
  commands: readonly AvailableSlashCommand[],
  query: string,
  t: Translate,
): readonly AvailableSlashCommand[] {
  const needle = foldedForMatch(query.trim());
  return commands.filter(
    (command) => foldedForMatch(t(command.label)).includes(needle) || command.id.includes(needle),
  );
}

/** True once a compose command's full name is typed and the user went on after it: the menu then
 *  steps aside, so Enter sends the draft as it stands. */
export function isComposingArgument(
  commands: readonly AvailableSlashCommand[],
  query: string,
  t: Translate,
): boolean {
  const folded = foldedForMatch(query);
  const nameOf = (command: AvailableSlashCommand) => foldedForMatch(t(command.label));
  const typedNames = new Set(
    commands
      .filter(
        (command) => command.target.kind === "compose" && folded.startsWith(`${nameOf(command)} `),
      )
      .map(nameOf),
  );
  // "plan " must not close the menu while "plan visit" still matches the query.
  return (
    typedNames.size > 0 &&
    matchingSlashCommands(commands, query, t).every((command) => typedNames.has(nameOf(command)))
  );
}
