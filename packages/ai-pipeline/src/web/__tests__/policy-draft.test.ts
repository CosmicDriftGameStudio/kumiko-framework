import { describe, expect, test } from "bun:test";
import type { ParamsFieldDescriptor } from "../../schema-introspect.ts";
import type { StepPolicy } from "../../types.ts";
import {
  buildParams,
  buildSetPolicyPayload,
  draftFromPolicy,
  type PolicyDraft,
} from "../lib/policy-draft.ts";

const NUMBER_FIELDS: readonly ParamsFieldDescriptor[] = [
  { name: "temperature", kind: "number", required: true, min: 0, max: 1 },
  { name: "retries", kind: "number", required: false },
];

function draft(overrides: Partial<PolicyDraft> = {}): PolicyDraft {
  return {
    enabled: true,
    params: {},
    rawParamsJson: "{}",
    ...overrides,
  };
}

describe("draftFromPolicy", () => {
  test("maps enabled and params into the draft", () => {
    const policy: StepPolicy = { enabled: true, params: { temperature: 0.2 } };
    expect(draftFromPolicy(policy, NUMBER_FIELDS)).toEqual({
      enabled: true,
      params: { temperature: "0.2" },
      rawParamsJson: JSON.stringify({ temperature: 0.2 }, null, 2),
    });
  });

  test("non-string param values are stringified for the input controls", () => {
    const policy: StepPolicy = {
      enabled: true,
      params: { retries: 3, strict: true },
    };
    const result = draftFromPolicy(policy, null);
    expect(result.params["retries"]).toBe("3");
    expect(result.params["strict"]).toBe("true");
  });

  // Regression: rawParamsJson used to be an unseeded "__raw" key inside
  // `params`, so a step whose paramsSchema doesn't introspect (kind: null)
  // opened with an EMPTY textarea — clicking Save without touching it wiped
  // every existing param override back to `{}`.
  test("seeds rawParamsJson so a null-schema step's Save round-trips existing params unchanged", () => {
    const policy: StepPolicy = {
      enabled: true,
      params: { foo: 1, nested: { a: "b" } },
    };
    const result = buildParams(null, draftFromPolicy(policy, null));
    expect(result).toEqual({ ok: true, params: { foo: 1, nested: { a: "b" } } });
  });
});

describe("json-kind round trip", () => {
  test("a string stored in a json-kind field is saved back unchanged", () => {
    const fields: readonly ParamsFieldDescriptor[] = [
      { name: "hint", kind: "json", required: false },
    ];
    const policy: StepPolicy = { enabled: true, params: { hint: "abc" } };
    expect(buildParams(fields, draftFromPolicy(policy, fields))).toEqual({
      ok: true,
      params: { hint: "abc" },
    });
  });
});

describe("buildParams", () => {
  test("skips fields left blank rather than sending them as empty strings", () => {
    const result = buildParams(
      NUMBER_FIELDS,
      draft({ params: { temperature: "0.5", retries: "" } }),
    );
    expect(result).toEqual({ ok: true, params: { temperature: 0.5 } });
  });

  test("paramsSchema === null parses rawParamsJson", () => {
    expect(buildParams(null, draft({ rawParamsJson: '{"anything": [1,2,3]}' }))).toEqual({
      ok: true,
      params: { anything: [1, 2, 3] },
    });
  });

  test("invalid rawParamsJson reports an error instead of throwing", () => {
    const result = buildParams(null, draft({ rawParamsJson: "{not json" }));
    expect(result).toEqual({ ok: false, error: { key: "ai-pipeline:policy.error.paramsJson" } });
  });

  // Regression: a non-numeric value used to be silently dropped from the
  // payload (falls back to the author default) instead of blocking the
  // save — the tenant-admin never learns their input was rejected.
  test("an invalid number field reports an error instead of silently dropping it", () => {
    const result = buildParams(
      NUMBER_FIELDS,
      draft({ params: { temperature: "abc", retries: "3" } }),
    );
    expect(result).toEqual({
      ok: false,
      error: { key: "ai-pipeline:policy.error.fieldNumber", field: "temperature" },
    });
  });

  test("invalid JSON in a json-kind field reports an error instead of sending it as a string", () => {
    const jsonField: readonly ParamsFieldDescriptor[] = [
      { name: "extra", kind: "json", required: false },
    ];
    const result = buildParams(jsonField, draft({ params: { extra: "{not json" } }));
    expect(result).toEqual({
      ok: false,
      error: { key: "ai-pipeline:policy.error.fieldJson", field: "extra" },
    });
  });
});

describe("buildSetPolicyPayload", () => {
  test("carries stepKey, enabled and params only", () => {
    const payload = buildSetPolicyPayload("dd:extract", draft({ enabled: false }), {
      temperature: 0.9,
    });
    expect(payload).toEqual({
      stepKey: "dd:extract",
      enabled: false,
      params: { temperature: 0.9 },
    });
  });
});
