import { readStoredString, writeStoredString } from "./storage.ts";

export const AGENT_WINDOW_MODES = ["docked", "floating", "minimized"] as const;
export type AgentWindowMode = (typeof AGENT_WINDOW_MODES)[number];

export type AgentOpenMode = Exclude<AgentWindowMode, "minimized">;

export function isAgentWindowMode(value: unknown): value is AgentWindowMode {
  return AGENT_WINDOW_MODES.some((mode) => mode === value);
}

export function isAgentOpenMode(value: unknown): value is AgentOpenMode {
  return isAgentWindowMode(value) && value !== "minimized";
}

export const WINDOW_MODE_STORAGE_KEY = "kumiko.ai-agent.window-mode";
export const OPEN_STORAGE_KEY = "kumiko.ai-agent.open";
export const FLOATING_GEOMETRY_STORAGE_KEY = "kumiko.ai-agent.floating-geometry";

export type AgentWindowState = {
  readonly open: boolean;
  readonly minimized: boolean;
  /** null until the user picked a mode — the layer's `defaultMode` applies meanwhile. */
  readonly openMode: AgentOpenMode | null;
};

type StoredWindowMode = { readonly openMode?: AgentOpenMode; readonly minimized?: boolean };

function parseStoredWindowMode(raw: string | null): StoredWindowMode {
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const openMode = "openMode" in parsed ? parsed.openMode : undefined;
    const minimized = "minimized" in parsed ? parsed.minimized : undefined;
    return {
      ...(isAgentOpenMode(openMode) && { openMode }),
      ...(minimized === true && { minimized }),
    };
  } catch {
    return {};
  }
}

export function readWindowState(): AgentWindowState {
  const stored = parseStoredWindowMode(readStoredString("local", WINDOW_MODE_STORAGE_KEY));
  const open = readStoredString("session", OPEN_STORAGE_KEY) === "true";
  return {
    open,
    minimized: open && stored.minimized === true,
    openMode: stored.openMode ?? null,
  };
}

export function writeWindowState(state: AgentWindowState): void {
  writeStoredString(
    "local",
    WINDOW_MODE_STORAGE_KEY,
    JSON.stringify({
      ...(state.openMode !== null && { openMode: state.openMode }),
      minimized: state.open && state.minimized,
    }),
  );
  writeStoredString("session", OPEN_STORAGE_KEY, state.open ? "true" : "false");
}

export function windowModeOf(state: AgentWindowState, defaultMode: AgentOpenMode): AgentWindowMode {
  return state.minimized ? "minimized" : (state.openMode ?? defaultMode);
}

export type LayerModeInput = {
  readonly defaultModeProp: AgentOpenMode | undefined;
  readonly narrowViewport: boolean;
  readonly compact: boolean;
  readonly quietHeader?: boolean;
  readonly chosenOpenMode: AgentOpenMode | null;
  readonly open: boolean;
  readonly minimized: boolean;
};

export function layerModesOf(input: LayerModeInput): {
  readonly openMode: AgentOpenMode;
  readonly windowMode: AgentWindowMode;
} {
  const quiet = input.quietHeader === true;
  const defaultModeProp = quiet ? undefined : input.defaultModeProp;
  const defaultMode = defaultModeProp ?? (input.narrowViewport ? "docked" : "floating");
  // Compact has no mode switch, so a stored "docked" would trap the user. A quiet header
  // offers none either, so a stored or default "floating" would trap the user.
  const chosenOpenMode = input.compact || quiet ? null : input.chosenOpenMode;
  return {
    openMode: chosenOpenMode ?? defaultMode,
    windowMode: windowModeOf(
      { open: input.open, minimized: input.minimized, openMode: chosenOpenMode },
      defaultMode,
    ),
  };
}
