import { AgentLayer } from "@cosmicdrift/kumiko-ai-agent/web";
import { createKumikoApp } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";
import { serviceDeskClientFeatures } from "../client.ts";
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
      <AgentLayer />
    </AppShell>
  );
}

createKumikoApp({ shell: AppShellWithAgent, clientFeatures: serviceDeskClientFeatures() });
