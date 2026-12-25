import { AgentLayer } from "@cosmicdrift/kumiko-ai-agent/web";
import { createKumikoApp } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { fieldServiceClientFeatures } from "../client.ts";
import { AgentRouteFocus } from "./agent-route-focus.tsx";
import { NewEntryLauncher } from "./new-entry-launcher.tsx";
import { AppShell } from "./shell.tsx";

function AppShellWithAgent({
  children,
  schema,
}: {
  readonly children: ReactNode;
  readonly schema: Parameters<typeof AppShell>[0]["schema"];
}): ReactNode {
  return (
    <AppShell schema={schema}>
      {children}
      <AgentRouteFocus />
      <NewEntryLauncher />
      <AgentLayer />
    </AppShell>
  );
}

createKumikoApp({ shell: AppShellWithAgent, clientFeatures: fieldServiceClientFeatures() });
