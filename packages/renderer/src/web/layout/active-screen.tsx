import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";

type WorkspaceIdForScreen = (screenId: string) => string | undefined;

const noWorkspaceForScreen: WorkspaceIdForScreen = () => undefined;

type ActiveScreenState = {
  readonly activeScreenId: string | undefined;
  readonly lastWorkScreenId: string | undefined;
  readonly workspaceIdForScreen: WorkspaceIdForScreen;
};

const ActiveScreenContext = createContext<ActiveScreenState>({
  activeScreenId: undefined,
  lastWorkScreenId: undefined,
  workspaceIdForScreen: noWorkspaceForScreen,
});

export const LAST_WORK_SCREEN_STORAGE_KEY = "kumiko.shell.lastWorkScreen";

function readLastWorkScreenId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.sessionStorage.getItem(LAST_WORK_SCREEN_STORAGE_KEY) ?? undefined;
  } catch {
    // Storage can be blocked (privacy mode); the in-memory state still serves this page load.
    return undefined;
  }
}

function writeLastWorkScreenId(screenId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(LAST_WORK_SCREEN_STORAGE_KEY, screenId);
  } catch {
    // Blocked storage: see readLastWorkScreenId.
  }
}

export type ActiveScreenProviderProps = {
  /** Qualified name of the screen the shell currently shows. */
  readonly screenId: string | undefined;
  /** False while the shown screen sits in a sidebar-footer workspace (settings, help). */
  readonly isWorkScreen: boolean;
  /** Short id of the workspace that lists the given screen (qualified name) in its nav. */
  readonly workspaceIdForScreen: WorkspaceIdForScreen;
  readonly children: ReactNode;
};

/** Shells only: publishes the shown screen and remembers the last work screen. */
export function ActiveScreenProvider({
  screenId,
  isWorkScreen,
  workspaceIdForScreen,
  children,
}: ActiveScreenProviderProps): ReactNode {
  const [stored, setStored] = useState(readLastWorkScreenId);
  const workScreenId = isWorkScreen ? screenId : undefined;

  useEffect(() => {
    if (workScreenId === undefined || workScreenId === stored) return;
    writeLastWorkScreenId(workScreenId);
    setStored(workScreenId);
  }, [workScreenId, stored]);

  const value = useMemo(
    () => ({
      activeScreenId: screenId,
      lastWorkScreenId: workScreenId ?? stored,
      workspaceIdForScreen,
    }),
    [screenId, workScreenId, stored, workspaceIdForScreen],
  );

  return <ActiveScreenContext.Provider value={value}>{children}</ActiveScreenContext.Provider>;
}

/** Qualified name (`<feature>:screen:<id>`) of the screen the shell currently shows;
 *  undefined outside a WorkspaceShell or while no screen resolved. */
export function useActiveScreenId(): string | undefined {
  return useContext(ActiveScreenContext).activeScreenId;
}

/** Qualified name of the last screen shown in a workspace without placement "sidebar-footer",
 *  i.e. the last page the user worked on. Kept in sessionStorage so it survives the switch into
 *  settings or help and a reload; undefined before any work screen was shown. */
export function useLastWorkScreenId(): string | undefined {
  return useContext(ActiveScreenContext).lastWorkScreenId;
}

/** Resolves the workspace whose nav lists a screen (qualified name), so a link can switch there
 *  instead of opening the screen inside the current workspace; undefined when none lists it. */
export function useWorkspaceIdForScreen(): (screenId: string) => string | undefined {
  return useContext(ActiveScreenContext).workspaceIdForScreen;
}
