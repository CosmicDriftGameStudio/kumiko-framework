import { useDispatcher } from "@cosmicdrift/kumiko-renderer";
import { LanguageSwitcher, type LanguageSwitcherProps } from "@cosmicdrift/kumiko-renderer/web";
import { type ReactNode, useCallback } from "react";
import { saveOwnLocale } from "./save-own-locale.ts";

/** LanguageSwitcher that also saves the choice as `user.locale` of the signed-in user, so
 *  notifications and mails reach them in that language on every device. A failed save leaves
 *  the browser choice in place; the next pick tries again. */
export function UserLanguageSwitcher(props: Omit<LanguageSwitcherProps, "onSelect">): ReactNode {
  const dispatcher = useDispatcher();
  const save = useCallback(
    (locale: string): Promise<void> => saveOwnLocale(dispatcher, locale),
    [dispatcher],
  );
  return <LanguageSwitcher {...props} onSelect={(code) => void save(code)} />;
}
