import { createContext, useContext } from "react";
import type { WorkspaceSchema } from "../app/feature-schema.ts";
import type { NativeAppUser } from "./native-session.ts";

export type WorkspaceChoice = {
  readonly workspaces: readonly WorkspaceSchema[];
  readonly activeId: string | undefined;
  readonly onSelect: (workspaceId: string) => void;
};

/** A screen listed on the account page, like the app's own items in the web's user menu. */
export type AccountEntry = {
  readonly screenId: string;
  /** A translation key or plain text. */
  readonly label: string;
};

export type AccountContextValue = {
  readonly user: NativeAppUser;
  /** Absent when there is nothing to choose between. */
  readonly workspaceChoice: WorkspaceChoice | undefined;
  readonly entries: readonly AccountEntry[];
  readonly onSignOut: () => void;
};

/** Set by the shell; without it (a bare start page) there is no account row. */
export const AccountContext = createContext<AccountContextValue | undefined>(undefined);

export function useAccount(): AccountContextValue | undefined {
  return useContext(AccountContext);
}

/** The workspace whose short id leads the web address of a screen; undefined when the app declares none. */
export const ActiveWorkspaceContext = createContext<string | undefined>(undefined);
