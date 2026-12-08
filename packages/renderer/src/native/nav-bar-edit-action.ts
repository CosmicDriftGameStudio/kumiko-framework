import { needsActionConfirm } from "../components/render-edit-action-button.tsx";

type EditCandidate = {
  readonly id: string;
  readonly icon?: string | undefined;
  readonly style?: "primary" | "secondary" | "danger" | undefined;
  readonly confirm?: unknown;
  readonly confirmRequired?: boolean | undefined;
  readonly typeToConfirm?: unknown;
};

/** The one plain edit action goes to the navigation bar like Contacts' "Edit": the pencil icon or the id "edit". */
export function isNavBarEditAction(action: EditCandidate): boolean {
  return (
    (action.icon === "pencil" || action.id === "edit") &&
    action.style !== "danger" &&
    !needsActionConfirm(action) &&
    action.typeToConfirm === undefined
  );
}
