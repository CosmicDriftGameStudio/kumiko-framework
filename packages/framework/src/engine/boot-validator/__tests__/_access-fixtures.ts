import { BootRuleViolation } from "../boot-rule.ts";

/** The violation a single validator throws; anything else it throws is passed on. */
export function violationOf(check: () => unknown): BootRuleViolation {
  try {
    check();
  } catch (error) {
    if (error instanceof BootRuleViolation) return error;
    throw error;
  }
  throw new Error("expected a boot rule violation");
}

export const ruleIdOf = (check: () => unknown): string => violationOf(check).rule.id;
