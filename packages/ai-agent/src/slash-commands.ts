import type {
  ToolCatalog,
  ToolDispatchDescriptor,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  type ConfigKeyHandle,
  type FeatureDefinition,
  type HandlerContext,
  isAgentVisibleScreen,
  type QueryEvent,
  qn,
  resolveAgentExposure,
  toKebab,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { writeHandlersByQn } from "./access-rules.ts";
import { buildApproveCatalog } from "./approve-pipeline.ts";
import type { CallerAccess } from "./constants.ts";
import type {
  AgentSlashCommand,
  AgentSlashCommandAction,
  AvailableSlashCommand,
  SlashCommandsResult,
} from "./slash-command-types.ts";

const SLASH_COMMAND_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function emptyActionField(action: AgentSlashCommandAction): string | undefined {
  if (action.kind === "compose")
    return action.instruction.trim() === "" ? "instruction" : undefined;
  if (action.kind === "open_form") return action.handlerQn === "" ? "handlerQn" : undefined;
  if ("entity" in action) {
    if (action.entity === "") return "entity";
    return action.id === "" ? "id" : undefined;
  }
  return action.screenId === "" ? "screenId" : undefined;
}

export function validateSlashCommandOptions(commands: readonly AgentSlashCommand[]): void {
  const seen = new Set<string>();
  for (const command of commands) {
    if (!SLASH_COMMAND_ID_PATTERN.test(command.id)) {
      throw new Error(
        `[ai-agent] slashCommands: id "${command.id}" must be kebab-case (a-z, 0-9, single dashes).`,
      );
    }
    if (seen.has(command.id)) {
      throw new Error(`[ai-agent] slashCommands: id "${command.id}" is listed twice.`);
    }
    seen.add(command.id);
    if (command.label.trim() === "") {
      throw new Error(`[ai-agent] slashCommands: "${command.id}" has an empty label.`);
    }
    const emptyField = emptyActionField(command.action);
    if (emptyField !== undefined) {
      throw new Error(`[ai-agent] slashCommands: "${command.id}" has an empty ${emptyField}.`);
    }
  }
}

type ScreenDefinition = FeatureDefinition["screens"][string];
type QualifiedScreen = { readonly id: string; readonly def: ScreenDefinition };

function qualifiedScreensOf(features: readonly FeatureDefinition[]): readonly QualifiedScreen[] {
  return features.flatMap((feature) =>
    Object.entries(feature.screens).map(([shortId, def]) => ({
      id: qn(toKebab(feature.name), "screen", toKebab(shortId)),
      def,
    })),
  );
}

// Mirrors the agent's open_form lookup minus `:update`: a slash command carries no record, so an
// update form would open empty in create mode.
function formScreenFor(
  handlerQn: string,
  screens: readonly QualifiedScreen[],
): QualifiedScreen | undefined {
  const actionForm = screens.find(
    ({ def }) => def.type === "actionForm" && "handler" in def && def.handler === handlerQn,
  );
  if (actionForm !== undefined) return actionForm;
  return screens.find(
    ({ def }) =>
      def.type === "entityEdit" &&
      "entity" in def &&
      typeof def.entity === "string" &&
      handlerQn.endsWith(`:${def.entity}:create`),
  );
}

function hiddenScreenProblem(screen: QualifiedScreen): string | undefined {
  return isAgentVisibleScreen(screen.def)
    ? undefined
    : `screen "${screen.id}" is hidden from the agent (agent.expose: false)`;
}

function slashCommandTargetProblem(
  action: AgentSlashCommandAction,
  screens: readonly QualifiedScreen[],
  writeHandlers: ReturnType<typeof writeHandlersByQn>,
  denied: ReadonlySet<string>,
): string | undefined {
  if (action.kind === "compose") {
    if (action.handlerQn === undefined) return undefined;
    if (!writeHandlers.has(action.handlerQn)) {
      return `handlerQn "${action.handlerQn}" is no registered write handler`;
    }
    return denied.has(action.handlerQn)
      ? `handlerQn "${action.handlerQn}" is in denyQns`
      : undefined;
  }
  if (action.kind === "open_form") {
    const def = writeHandlers.get(action.handlerQn);
    if (def === undefined) return `handlerQn "${action.handlerQn}" is no registered write handler`;
    if (denied.has(action.handlerQn)) return `handlerQn "${action.handlerQn}" is in denyQns`;
    if (!resolveAgentExposure(def, "write").expose) {
      return `handlerQn "${action.handlerQn}" is not exposed to the agent (description or agent.expose)`;
    }
    const form = formScreenFor(action.handlerQn, screens);
    if (form === undefined) {
      return `handlerQn "${action.handlerQn}" has neither an actionForm screen nor an entityEdit create form`;
    }
    return hiddenScreenProblem(form);
  }
  if ("entity" in action) {
    const detail = screens.find(({ def }) => "detailFor" in def && def.detailFor === action.entity);
    if (detail === undefined) return `entity "${action.entity}" has no screen with detailFor`;
    return hiddenScreenProblem(detail);
  }
  const screen = screens.find(({ id }) => id === action.screenId);
  if (screen === undefined) {
    const byShortId = screens.find(({ id }) => id.endsWith(`:screen:${action.screenId}`));
    const hint = byShortId === undefined ? "" : ` (did you mean "${byShortId.id}"?)`;
    return `screenId "${action.screenId}" is no mounted screen${hint}`;
  }
  return hiddenScreenProblem(screen);
}

// A target the agent can never reach would make the command silently never show up.
export function validateSlashCommandTargets(
  features: readonly FeatureDefinition[],
  commands: readonly AgentSlashCommand[],
  denyQns: readonly string[],
): void {
  const screens = qualifiedScreensOf(features);
  const writeHandlers = writeHandlersByQn(features);
  const denied = new Set(denyQns);
  const problems = commands.flatMap((command) => {
    const problem = slashCommandTargetProblem(command.action, screens, writeHandlers, denied);
    return problem === undefined ? [] : [`"${command.id}": ${problem}`];
  });
  if (problems.length > 0) {
    throw new Error(
      `[ai-agent] slashCommands point at unreachable targets: ${problems.join("; ")}.`,
    );
  }
}

type NavigateDescriptor = Extract<ToolDispatchDescriptor, { readonly op: "navigate" }>;
type OpenFormDescriptor = Extract<ToolDispatchDescriptor, { readonly op: "open_form" }>;

function isNavigateDescriptor(
  descriptor: ToolDispatchDescriptor,
): descriptor is NavigateDescriptor {
  return descriptor.kind === "client" && descriptor.op === "navigate";
}

function isOpenFormDescriptor(
  descriptor: ToolDispatchDescriptor,
): descriptor is OpenFormDescriptor {
  return descriptor.kind === "client" && descriptor.op === "open_form";
}

type CatalogTargets = {
  readonly navigate: NavigateDescriptor | undefined;
  readonly openForm: OpenFormDescriptor | undefined;
  readonly writeQns: ReadonlySet<string>;
};

function resolvedTarget(
  action: AgentSlashCommandAction,
  { navigate, openForm, writeQns }: CatalogTargets,
): AvailableSlashCommand["target"] | undefined {
  if (action.kind === "compose") {
    if (action.handlerQn !== undefined && !writeQns.has(action.handlerQn)) return undefined;
    return { kind: "compose" };
  }
  if (action.kind === "open_form") {
    // The open_form descriptor itself is never filtered by permission rules; the write's own
    // server descriptor is, so a `never` rule or a role without access hides the command.
    const screenId = writeQns.has(action.handlerQn)
      ? openForm?.formScreens.get(action.handlerQn)
      : undefined;
    if (screenId === undefined) return undefined;
    return { kind: "open_form", screenId, ...(action.prefill && { prefill: action.prefill }) };
  }
  if ("entity" in action) {
    const screenId = navigate?.entityScreens.get(action.entity);
    return screenId === undefined ? undefined : { kind: "navigate", screenId, entityId: action.id };
  }
  if (navigate?.screenIds.has(action.screenId) !== true) return undefined;
  return {
    kind: "navigate",
    screenId: action.screenId,
    ...(action.params && { params: action.params }),
  };
}

export function availableSlashCommands(
  commands: readonly AgentSlashCommand[],
  dispatchTable: ToolCatalog["dispatchTable"],
): readonly AvailableSlashCommand[] {
  const descriptors = [...dispatchTable.values()];
  const targets: CatalogTargets = {
    navigate: descriptors.find(isNavigateDescriptor),
    openForm: descriptors.find(isOpenFormDescriptor),
    writeQns: new Set(
      descriptors.flatMap((descriptor) =>
        descriptor.kind === "server" && descriptor.op === "write" ? [descriptor.qn] : [],
      ),
    ),
  };
  return commands.flatMap((command) => {
    const target = resolvedTarget(command.action, targets);
    if (target === undefined) return [];
    return [
      {
        id: command.id,
        label: command.label,
        ...(command.description !== undefined && { description: command.description }),
        target,
      },
    ];
  });
}

const slashCommandsSchema = z.object({});

export function buildSlashCommandsHandler(
  commands: readonly AgentSlashCommand[],
  modeConfigKey: ConfigKeyHandle<"select">,
  denyQns: readonly string[],
  callerAccess: CallerAccess,
) {
  return {
    name: "slash-commands",
    schema: slashCommandsSchema,
    ...callerAccess,
    agent: { expose: false },
    handler: async (
      event: QueryEvent<z.infer<typeof slashCommandsSchema>>,
      ctx: HandlerContext,
    ): Promise<SlashCommandsResult> => {
      if (commands.length === 0) return { commands: [] };
      const catalog = await buildApproveCatalog(ctx, modeConfigKey, event.user, denyQns);
      return { commands: availableSlashCommands(commands, catalog.dispatchTable) };
    },
  };
}

/** The app's instructions for the compose commands this caller has, as one system message section.
 *  Empty when there are none. The instruction comes from app code, never from user input; the
 *  name is the translated label, as the user types it. */
export function slashCommandInstructions(
  commands: readonly AgentSlashCommand[],
  available: readonly AvailableSlashCommand[],
  translateLabel: (label: string) => string,
): readonly string[] {
  const availableIds = new Set(available.map((command) => command.id));
  return commands.flatMap((command) =>
    command.action.kind === "compose" && availableIds.has(command.id)
      ? [
          `Command /${translateLabel(command.label)} (id ${command.id}): ${command.action.instruction}`,
        ]
      : [],
  );
}
