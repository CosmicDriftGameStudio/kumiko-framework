import { createContext, useContext } from "react";
import type { WorkspaceSchema } from "../app/feature-schema.ts";
import type { AppLink } from "./app-links.tsx";
import type { NativeAppUser } from "./native-session.ts";
import type { SignInAccountActions } from "./sign-in-page.tsx";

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
  /** A menu icon key, drawn as the row's tile where the app supplies symbols. */
  readonly icon?: string;
  /** A translation key or plain text titling the card; neighbouring entries with the same value share one. */
  readonly group?: string;
  /** The "Change password" row follows this entry in its card instead of standing alone. */
  readonly withPasswordRow?: true;
  /** A hook (called as one, every render) giving a second line under the label, e.g. a warning; a translation key or plain text, shown in red. Returns undefined for no line. */
  readonly useHint?: () => string | undefined;
};

export type AccountContextValue = {
  readonly user: NativeAppUser;
  /** Absent when there is nothing to choose between. */
  readonly workspaceChoice: WorkspaceChoice | undefined;
  readonly entries: readonly AccountEntry[];
  /** Legal and help pages, already reduced to the https ones. */
  readonly links?: readonly AppLink[];
  readonly appVersion?: string;
  /** Which account paths the app has mounted; "Forgot password?" on the change-password page needs `resetPassword`, the server address and a known email. */
  readonly accountActions?: SignInAccountActions;
  readonly serverUrl?: string;
  readonly onSignOut: () => void;
  /** The password was changed, so the server already ended this session; the sign-in says so. */
  readonly onPasswordChanged?: (() => void) | undefined;
};

/** Set by the shell; without it (a bare start page) there is no account row. */
export const AccountContext = createContext<AccountContextValue | undefined>(undefined);

export function useAccount(): AccountContextValue | undefined {
  return useContext(AccountContext);
}

/** The workspace whose short id leads the web address of a screen; undefined when the app declares none. */
export const ActiveWorkspaceContext = createContext<string | undefined>(undefined);
