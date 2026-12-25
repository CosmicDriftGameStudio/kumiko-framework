import { AgentTrigger, useAgentState } from "@cosmicdrift/kumiko-ai-agent/web";
import {
  DefaultTopbarActions,
  useShellUser,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import type { AppSchema } from "@cosmicdrift/kumiko-renderer";
import { WorkspaceShell } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

const Brand = (): ReactNode => (
  <div className="flex items-center gap-2 group-data-[collapsible=icon]:justify-center">
    <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
      <span className="text-sm font-semibold">S</span>
    </div>
    <strong className="truncate text-foreground tracking-tight group-data-[collapsible=icon]:hidden">
      Service Desk
    </strong>
  </div>
);

// The trigger sits in the topbar so it never covers form footers; the open panel has its own close button.
const TopbarActions = (): ReactNode => {
  const { open } = useAgentState();
  return (
    <>
      {!open && <AgentTrigger />}
      <DefaultTopbarActions />
    </>
  );
};

export function AppShell({
  children,
  schema,
}: {
  readonly children: ReactNode;
  readonly schema: AppSchema;
}): ReactNode {
  const user = useShellUser();
  return (
    <WorkspaceShell
      schema={schema}
      brand={<Brand />}
      topbarActions={<TopbarActions />}
      {...(user !== undefined && { user })}
    >
      {children}
    </WorkspaceShell>
  );
}
