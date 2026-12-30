import {
  emailPasswordClient,
  useShellUser,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import { userDataRightsClient } from "@cosmicdrift/kumiko-bundled-features/user-data-rights/web";
import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import { type AppSchema, createKumikoApp, DefaultAppShell } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

// Without the user, the shell hides every role gated nav entry.
function AppShell({ children, schema }: { children: ReactNode; schema: AppSchema }): ReactNode {
  const user = useShellUser();
  return (
    <DefaultAppShell
      brand="User Data Rights Demo"
      schema={schema}
      {...(user !== undefined && { user })}
    >
      {children}
    </DefaultAppShell>
  );
}

createKumikoApp({
  shell: AppShell,
  clientFeatures: [localeDeClient(), emailPasswordClient(), userDataRightsClient()],
});
