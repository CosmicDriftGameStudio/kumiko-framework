import { NavigationContext, useNavigation, usePreventRemove } from "@react-navigation/native";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "../index.ts";
import type { AccountContextValue } from "./account-context.ts";
import { isAppInitiatedLeave } from "./app-initiated-leave.ts";
import { ScreenHeaderContext } from "./screen-header.ts";
import { isSystemLook } from "./system-look.ts";
import { useNativeTheme } from "./theme.tsx";

export type PasswordPage = "none" | "change" | "forgot";

const TITLE_KEY: Readonly<Record<PasswordPage, string>> = {
  none: "kumiko.native.account",
  change: "kumiko.native.account.changePassword",
  forgot: "kumiko.native.emailRequest.resetPassword.title",
};

export function passwordChangedOf(account: AccountContextValue): () => void {
  return account.onPasswordChanged ?? account.onSignOut;
}

/** Names the open subpage in the screen header and puts the account title back once it is closed. */
export function useAccountSubpageTitle(page: PasswordPage): void {
  const header = useContext(ScreenHeaderContext);
  const t = useTranslation();
  // The header control and `t` change identity per render; only a page change may set the title.
  const setTitleRef = useRef(header?.setTitle);
  setTitleRef.current = header?.setTitle;
  const tRef = useRef(t);
  tRef.current = t;
  const systemLook = isSystemLook(useNativeTheme());
  const enableLargeTitleRef = useRef(header?.enableLargeTitle);
  enableLargeTitleRef.current = header?.enableLargeTitle;
  // Apple's Settings pages open with a large title; the brand look and Android keep the small bar title.
  useLayoutEffect(() => {
    if (systemLook) enableLargeTitleRef.current?.();
  }, [systemLook]);
  const subpageShown = useRef(false);
  useEffect(() => {
    if (page === "none" && !subpageShown.current) return;
    subpageShown.current = page !== "none";
    setTitleRef.current?.(tRef.current(TITLE_KEY[page]));
  }, [page]);
}

function PreventLeaveToSubpage({ onBack }: { readonly onBack: () => void }): ReactNode {
  const navigation = useNavigation();
  usePreventRemove(true, ({ data }) => {
    // The bottom bar switches areas with a reset; closing only the subpage would swallow that tap.
    if (isAppInitiatedLeave() || data.action.type === "RESET") {
      navigation.dispatch(data.action);
      return;
    }
    onBack();
  });
  return null;
}

/** While a subpage is open, the header's back arrow (and the swipe) closes the subpage instead of leaving the account page. */
export function AccountSubpageBackGuard({ onBack }: { readonly onBack: () => void }): ReactNode {
  if (useContext(NavigationContext) === undefined) return null;
  return <PreventLeaveToSubpage onBack={onBack} />;
}
