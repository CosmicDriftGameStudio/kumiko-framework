import { describe, expect, test } from "bun:test";
import { violationsOf } from "../../__tests__/boot-fixtures.ts";
import { collectBootRuleViolations, createBootReport } from "../boot-report.ts";
import {
  BootRuleFailures,
  BootRuleViolation,
  BootValidationError,
  bootRuleError,
} from "../boot-rule.ts";

const RULE_A = { id: "demo/rule-a", summary: "Rule a.", fix: "Fix a." } as const;
const RULE_B = { id: "demo/rule-b", summary: "Rule b.", fix: "Fix b." } as const;

const throwing = (thrown: unknown) => () => {
  throw thrown;
};

function thrownBy(fn: () => void): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("expected function to throw");
}

/** One boot phase whose checks throw the given values, in order, for the feature "shop". */
function phaseThrowing(...thrown: readonly unknown[]): () => void {
  const report = createBootReport();
  for (const each of thrown) {
    expect(report.check("validateThing", "shop", throwing(each))).toBe(false);
  }
  return () => report.endPhase();
}

describe("createBootReport", () => {
  test.each([
    ["a crash is rethrown as the original object", [new TypeError("not an object")]],
    ["only the first crash is kept", [new RangeError("first"), new TypeError("second")]],
    ["a non-Error throw counts as a crash", ["plain string"]],
  ])("%s", (_name, crashes) => {
    expect(thrownBy(phaseThrowing(...crashes))).toBe(crashes[0]);
  });

  test("finish throws a pending crash too", () => {
    const report = createBootReport();
    const crash = new RangeError("first");
    report.check("a", undefined, throwing(crash));
    expect(thrownBy(() => report.finish())).toBe(crash);
  });

  test("a crash next to a violation is dropped in favour of the violation", () => {
    const phase = phaseThrowing(new TypeError("follow-up"), new Error("real problem"));
    expect(violationsOf(phase)).toEqual([
      {
        ruleId: "unclassified/validateThing",
        check: "validateThing",
        feature: "shop",
        message: "real problem",
      },
    ]);
  });

  test("endPhase without violations or crash does not throw", () => {
    const report = createBootReport();
    expect(report.check("ok", undefined, () => {})).toBe(true);
    expect(() => report.endPhase()).not.toThrow();
    expect(() => report.finish()).not.toThrow();
  });

  test("a BootRuleViolation keeps its rule id and carries the rule fix", () => {
    const phase = phaseThrowing(bootRuleError(RULE_A, { message: "details" }));
    expect(violationsOf(phase)).toEqual([
      {
        ruleId: "demo/rule-a",
        check: "validateThing",
        feature: "shop",
        message: "details",
        fix: "Fix a.",
      },
    ]);
  });

  test("BootRuleFailures are flattened into one violation each, nested ones too", () => {
    const nested = new BootRuleFailures([new BootRuleViolation(RULE_B, "two"), new Error("three")]);
    const phase = phaseThrowing(
      new BootRuleFailures([new BootRuleViolation(RULE_A, "one"), nested]),
    );
    expect(violationsOf(phase).map((v) => [v.ruleId, v.message])).toEqual([
      ["demo/rule-a", "one"],
      ["demo/rule-b", "two"],
      ["unclassified/validateThing", "three"],
    ]);
  });

  test("a nested BootValidationError contributes its violations", () => {
    const inner = { ruleId: "demo/rule-a", check: "inner", message: "m" };
    expect(violationsOf(phaseThrowing(new BootValidationError([inner])))).toEqual([inner]);
  });
});

describe("BootValidationError", () => {
  test("lists every violation with its fix and a link to its rule", () => {
    const error = new BootValidationError([
      { ruleId: "r/a", check: "a", message: "first", fix: "do this" },
      { ruleId: "r/b", check: "b", message: "second" },
    ]);
    expect(error.name).toBe("BootValidationError");
    expect(error.message).toBe(
      "Boot validation failed: 2 violations\n- [r/a] first\n  Fix: do this\n  Rule: agents/boot-rules.md#r-a\n- [r/b] second\n  Rule: agents/boot-rules.md#r-b",
    );
  });

  test.each([
    ["r/x", "\n  Rule: agents/boot-rules.md#r-x"],
    ["unclassified/x", ""],
  ])("a single violation of %s: singular header, rule link %j", (ruleId, link) => {
    const error = new BootValidationError([{ ruleId, check: "x", message: "boom" }]);
    expect(error.message).toBe(`Boot validation failed: 1 violation\n- [${ruleId}] boom${link}`);
  });
});

describe("collectBootRuleViolations", () => {
  const first = new BootRuleViolation(RULE_A, "first");
  const second = new BootRuleViolation(RULE_B, "second");
  const third = new BootRuleViolation(RULE_A, "third");
  const crash = new TypeError("bug");
  const nothing = () => {};
  const collecting = (...steps: (() => void)[]) =>
    thrownBy(() => collectBootRuleViolations(steps, (step) => step()));

  test("a single failure is rethrown as the same object", () => {
    expect(collecting(nothing, throwing(first))).toBe(first);
  });

  test("several failures become one BootRuleFailures, nested failures flattened", () => {
    const error = collecting(throwing(new BootRuleFailures([first, second])), throwing(third));
    if (!(error instanceof BootRuleFailures)) throw new Error("expected BootRuleFailures");
    expect(error.failures).toEqual([first, second, third]);
    expect(error.message).toBe("first\nsecond\nthird");
  });

  test("a crash without failures is thrown", () => {
    expect(collecting(throwing(crash))).toBe(crash);
  });

  test("a crash next to a failure is dropped and every item still runs", () => {
    let lastStepRan = false;
    const lastStep = () => {
      lastStepRan = true;
    };
    expect(collecting(throwing(crash), throwing(first), lastStep)).toBe(first);
    expect(lastStepRan).toBe(true);
  });

  test("no failures and no crash does not throw", () => {
    expect(() => collectBootRuleViolations([1, 2], nothing)).not.toThrow();
  });
});
