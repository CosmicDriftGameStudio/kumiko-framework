import type { AgentSlashCommand } from "@cosmicdrift/kumiko-ai-agent";
import { FEATURE_NAME, Qn } from "./constants.ts";

export const FIELD_SERVICE_SLASH_COMMANDS: readonly AgentSlashCommand[] = [
  {
    id: "today",
    label: `${FEATURE_NAME}:slash.today.label`,
    description: `${FEATURE_NAME}:slash.today.description`,
    action: { kind: "navigate", screenId: Qn.todayScreen },
  },
  {
    id: "jobs",
    label: `${FEATURE_NAME}:slash.jobs.label`,
    description: `${FEATURE_NAME}:slash.jobs.description`,
    action: { kind: "navigate", screenId: Qn.workOrdersScreen },
  },
  {
    id: "note",
    label: `${FEATURE_NAME}:slash.note.label`,
    description: `${FEATURE_NAME}:slash.note.description`,
    action: { kind: "open_form", handlerQn: Qn.fieldNoteCreate },
  },
];
