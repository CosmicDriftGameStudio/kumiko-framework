// Passwordless activation ends in a full page load, so the welcome is handed over through
// sessionStorage and shown by the first provider that mounts afterwards.

import { useOnKeyChange, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { useToast } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

const WELCOME_TOAST_STORAGE_KEY = "kumiko.auth.welcome-toast";

export function rememberWelcomeToast(): void {
  try {
    window.sessionStorage.setItem(WELCOME_TOAST_STORAGE_KEY, "1");
  } catch {
    // Storage blocked: the welcome is only a courtesy.
  }
}

function takeWelcomeToast(): boolean {
  try {
    const pending = window.sessionStorage.getItem(WELCOME_TOAST_STORAGE_KEY) === "1";
    if (pending) window.sessionStorage.removeItem(WELCOME_TOAST_STORAGE_KEY);
    return pending;
  } catch {
    return false;
  }
}

export function WelcomeToastProvider({ children }: { readonly children: ReactNode }): ReactNode {
  const t = useTranslation();
  const { toast } = useToast();
  useOnKeyChange(true, () => {
    if (takeWelcomeToast()) toast({ title: t("auth.signupComplete.welcome"), variant: "ok" });
  });
  return <>{children}</>;
}
