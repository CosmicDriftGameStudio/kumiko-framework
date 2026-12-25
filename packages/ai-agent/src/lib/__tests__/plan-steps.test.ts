import { describe, expect, test } from "bun:test";
import type { ProposedToolCall } from "../../types.ts";
import { planTitleOf, stepPositions, stepSubject } from "../plan-steps.ts";

const CALL: ProposedToolCall = {
  toolCallId: "call-1",
  toolName: "updateCampaign",
  handlerQn: "campaign:write:campaign:update",
  risk: "low",
  input: { id: "CMP-1" },
  label: "Spring campaign",
  entity: "campaign",
};

describe("stepPositions", () => {
  test("numbers the steps from 1 in card order", () => {
    const second = { ...CALL, toolCallId: "call-2" };
    expect([...stepPositions([CALL, second])]).toEqual([
      ["call-1", 1],
      ["call-2", 2],
    ]);
  });
});

describe("planTitleOf", () => {
  test("the first step that sets a title wins", () => {
    const titled = { ...CALL, toolCallId: "call-2", planTitle: "Handover" };
    const later = { ...CALL, toolCallId: "call-3", planTitle: "Other" };
    expect(planTitleOf([CALL, titled, later])).toBe("Handover");
  });

  test("no step with a title gives undefined", () => {
    expect(planTitleOf([CALL])).toBeUndefined();
  });
});

describe("stepSubject", () => {
  test("names the record and the records it references, each once", () => {
    const call = { ...CALL, references: { vehicleId: "Škoda Karoq", ownerId: "Spring campaign" } };
    expect(stepSubject(call)).toBe("Spring campaign, Škoda Karoq");
  });

  test("leaves out a reference name resolved for an id the input no longer holds", () => {
    const call = {
      ...CALL,
      input: { id: "CMP-1", vehicleId: "v-2" },
      references: { vehicleId: { id: "v-1", label: "Škoda Karoq" } },
    };
    expect(stepSubject(call)).toBe("Spring campaign");
    expect(stepSubject({ ...call, input: { id: "CMP-1", vehicleId: "v-1" } })).toBe(
      "Spring campaign, Škoda Karoq",
    );
  });

  test.each([
    ["the tool name", "updateCampaign"],
    ["the entity name", "campaign"],
    ["the handler name", "campaign:write:campaign:update"],
    ["only control characters", "\u202e\n"],
  ])("a label that is %s names nothing", (_case, label) => {
    expect(stepSubject({ ...CALL, label })).toBeUndefined();
  });

  test("strips control characters from the label and the reference names", () => {
    const call = {
      ...CALL,
      label: "Rechnung 42\n\u202e ✔ ok",
      references: { customerId: "Acme\u202e GmbH" },
    };
    expect(stepSubject(call)).toBe("Rechnung 42 ✔ ok, Acme GmbH");
  });
});
