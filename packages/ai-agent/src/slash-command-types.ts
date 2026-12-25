// @runtime client
type StringRecord = Readonly<Record<string, string>>;

/** Same fields as the agent's `navigate` tool: a record by entity + id, or a screen by its
 *  qualified id (`<feature>:screen:<id>`) with optional search params. */
export type AgentSlashCommandNavigate =
  | { readonly kind: "navigate"; readonly entity: string; readonly id: string }
  | { readonly kind: "navigate"; readonly screenId: string; readonly params?: StringRecord };

/** Same fields as the agent's `open_form` tool. */
export type AgentSlashCommandOpenForm = {
  readonly kind: "open_form";
  readonly handlerQn: string;
  readonly prefill?: StringRecord;
};

/** Fills the composer with `/<name> ` so the user adds the argument; `instruction` is added to the
 *  system prompt for callers who have the command. App code only, never user input. With
 *  `handlerQn` the command exists only for callers who may run that write handler. */
export type AgentSlashCommandCompose = {
  readonly kind: "compose";
  readonly instruction: string;
  readonly handlerQn?: string;
};

export type AgentSlashCommandAction =
  AgentSlashCommandNavigate | AgentSlashCommandOpenForm | AgentSlashCommandCompose;

/** `label` and `description` are i18n keys or literals. */
export type AgentSlashCommand = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly action: AgentSlashCommandAction;
};

/** A command the caller may run, its target already resolved to the screen it opens. */
export type AvailableSlashCommand = {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly target:
    | {
        readonly kind: "navigate";
        readonly screenId: string;
        readonly entityId?: string;
        readonly params?: StringRecord;
      }
    | {
        readonly kind: "open_form";
        readonly screenId: string;
        readonly prefill?: StringRecord;
      }
    | { readonly kind: "compose" };
};

export type SlashCommandsResult = { readonly commands: readonly AvailableSlashCommand[] };
