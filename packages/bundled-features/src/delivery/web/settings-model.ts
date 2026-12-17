import type { PolicySetter } from "@cosmicdrift/kumiko-types/notification-settings";

export function setterIsPerson(
  setter: PolicySetter | null,
): setter is Extract<PolicySetter, { kind: "person" }> {
  return setter?.kind === "person";
}

export type ChangeTarget = {
  /** null: every workspace of the person. */
  readonly tenantIds: readonly string[] | null;
};
