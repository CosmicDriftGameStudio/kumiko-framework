//
// useBrowserNavApi({ hasWorkspaces }) — NavTarget-Contract: workspaceId
// Omitting it preserves the current workspace. Regression for a production bug:
// navigate({ screenId }) from within a workspace produced `/<screenId>`;
// parsePath read the screen segment as the workspace ID, and WorkspaceShell
// immediately reverted to the default screen, making edit and toolbar actions
// appear unresponsive.
//

import { beforeEach, describe, expect, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NavProvider, useNav } from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";

const EDIT = { screenId: "component-edit", entityId: "c1" };
const FORM = { screenId: "maintenance-schedule-form" };

function Probe(): React.ReactElement {
  const nav = useNav();
  const buttons = [
    ["go-edit", () => nav.navigate(EDIT)],
    ["go-form", () => nav.navigate(FORM)],
    ["go-other-workspace", () => nav.navigate({ workspaceId: "visual", screenId: "tree" })],
    ["replace-form", () => nav.replace(FORM)],
  ] as const;
  return (
    <div>
      <span data-testid="workspace-id">{nav.route?.workspaceId ?? "(none)"}</span>
      <span data-testid="screen-id">{nav.route?.screenId ?? "(none)"}</span>
      <span data-testid="entity-id">{nav.route?.entityId ?? "(none)"}</span>
      <span data-testid="href-edit">{nav.hrefFor(EDIT)}</span>
      {buttons.map(([testId, onClick]) => (
        <button key={testId} type="button" data-testid={testId} onClick={onClick}>
          {testId}
        </button>
      ))}
    </div>
  );
}

function ProbeInNav({ hasWorkspaces }: { readonly hasWorkspaces: boolean }) {
  const api = useBrowserNavApi({ hasWorkspaces });
  return (
    <NavProvider value={api}>
      <Probe />
    </NavProvider>
  );
}

function press(testId: string): void {
  act(() => {
    fireEvent.click(screen.getByTestId(testId));
  });
}

const textOf = (testId: string) => screen.getByTestId(testId).textContent;

describe("useBrowserNavApi({ hasWorkspaces: true }) — keeps the workspace if none is given", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/admin/component-list");
  });

  test("navigate({ screenId, entityId }) inherits the current workspace", () => {
    render(<ProbeInNav hasWorkspaces />);
    press("go-edit");
    expect(window.location.pathname).toBe("/admin/component-edit/c1");
    expect(textOf("workspace-id")).toBe("admin");
    expect(textOf("screen-id")).toBe("component-edit");
    expect(textOf("entity-id")).toBe("c1");
  });

  test("navigate({ screenId }) (Toolbar case 'Schedule maintenance') remains in the workspace", () => {
    render(<ProbeInNav hasWorkspaces />);
    press("go-form");
    expect(window.location.pathname).toBe("/admin/maintenance-schedule-form");
    expect(textOf("screen-id")).toBe("maintenance-schedule-form");
  });

  test("explicit workspaceId still wins (WorkspaceSwitcher case)", () => {
    render(<ProbeInNav hasWorkspaces />);
    press("go-other-workspace");
    expect(window.location.pathname).toBe("/visual/tree");
    expect(textOf("workspace-id")).toBe("visual");
  });

  test("replace inherits the workspace, just like navigate", () => {
    render(<ProbeInNav hasWorkspaces />);
    press("replace-form");
    expect(window.location.pathname).toBe("/admin/maintenance-schedule-form");
  });

  test("hrefFor inherits the workspace — anchor links do not leave the workspace", () => {
    render(<ProbeInNav hasWorkspaces />);
    expect(textOf("href-edit")).toBe("/admin/component-edit/c1");
  });

  test("without a current route (URL at the root), the target remains unchanged", () => {
    window.history.replaceState(null, "", "/");
    render(<ProbeInNav hasWorkspaces />);
    press("go-form");
    // No workspace to inherit — formatPath remains flat; WorkspaceShell
    // resolves the default workspace as before.
    expect(window.location.pathname).toBe("/maintenance-schedule-form");
  });
});

describe("useBrowserNavApi without workspaces — injection remains disabled", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/task-list");
  });

  test("navigate({ screenId }) remains flat: '/maintenance-schedule-form'", () => {
    render(<ProbeInNav hasWorkspaces={false} />);
    press("go-form");
    expect(window.location.pathname).toBe("/maintenance-schedule-form");
  });
});
