import { describe, expect, test } from "bun:test";
import {
  bindStepReferences,
  displayCallReferences,
  hasCallReference,
  isCallResultReference,
  referencedCallIds,
  resolveCallReferences,
} from "../call-references.ts";

const vehicle = { toolCallId: "call-vehicle", input: { make: "Škoda" } };
const lookup = { toolCallId: "call-lookup", input: { query: "Karoq" } };

describe("bindStepReferences", () => {
  test("binds $stepN.id to the toolCallId of the Nth call, also nested in arrays and objects", () => {
    const photo = {
      toolCallId: "call-photo",
      input: { vehicleId: "$step1.id", tags: ["$step1.id"], meta: { owner: "$step1.id" } },
    };
    const bound = bindStepReferences([vehicle, photo], new Set(["call-vehicle", "call-photo"]));
    expect(bound).toEqual({
      ok: true,
      inputs: new Map([
        ["call-vehicle", { make: "Škoda" }],
        [
          "call-photo",
          {
            vehicleId: "$result:call-vehicle",
            tags: ["$result:call-vehicle"],
            meta: { owner: "$result:call-vehicle" },
          },
        ],
      ]),
    });
  });

  test("the position counts every call of the response, reads included", () => {
    const photo = { toolCallId: "call-photo", input: { vehicleId: "$step2.id" } };
    const bound = bindStepReferences(
      [lookup, vehicle, photo],
      new Set(["call-vehicle", "call-photo"]),
    );
    expect(bound.ok && bound.inputs.get("call-photo")).toEqual({
      vehicleId: "$result:call-vehicle",
    });
    expect(bound.ok && bound.inputs.has("call-lookup")).toBe(false);
  });

  test("a target that runs first (a proposal change) is a valid reference and binds like a proposed one", () => {
    const publish = { toolCallId: "call-publish", input: { id: "$step1.id" } };
    expect(
      bindStepReferences([vehicle, publish], new Set(["call-publish"]), new Set(["call-vehicle"])),
    ).toEqual({
      ok: true,
      inputs: new Map([
        ["call-vehicle", { make: "Škoda" }],
        ["call-publish", { id: "$result:call-vehicle" }],
      ]),
    });
  });

  describe("a call that runs at once", () => {
    const layout = { toolCallId: "call-layout", input: { slug: "invoice" } };
    const patch = { toolCallId: "call-patch", input: { id: "$step1.id" } };

    test("binds a reference to an earlier call that runs at once", () => {
      const ranFirst = new Set(["call-layout", "call-patch"]);
      expect(bindStepReferences([layout, patch], new Set(), ranFirst)).toEqual({
        ok: true,
        inputs: new Map([
          ["call-layout", { slug: "invoice" }],
          ["call-patch", { id: "$result:call-layout" }],
        ]),
      });
    });

    test("a reference to a proposed call is invalid, it has no record id yet", () => {
      expect(
        bindStepReferences([vehicle, patch], new Set(["call-vehicle"]), new Set(["call-patch"])),
      ).toEqual({ ok: false });
    });

    test("a reference to a read is invalid", () => {
      expect(bindStepReferences([lookup, patch], new Set(), new Set(["call-patch"]))).toEqual({
        ok: false,
      });
    });

    test("a read with a reference-like string runs as typed", () => {
      const read = { toolCallId: "call-read", input: { search: "$step1.id" } };
      expect(bindStepReferences([layout, read], new Set(), new Set(["call-layout"]))).toEqual({
        ok: true,
        inputs: new Map([["call-layout", { slug: "invoice" }]]),
      });
    });
  });

  test("a read target stays invalid even when another call runs first", () => {
    const photo = { toolCallId: "call-photo", input: { vehicleId: "$step1.id" } };
    expect(
      bindStepReferences([lookup, photo], new Set(["call-photo"]), new Set(["call-other"])),
    ).toEqual({ ok: false });
  });

  test("text that only looks similar stays as typed", () => {
    const note = { toolCallId: "call-note", input: { text: "see $step1.id later", n: 1 } };
    expect(bindStepReferences([vehicle, note], new Set(["call-vehicle", "call-note"]))).toEqual({
      ok: true,
      inputs: new Map([
        ["call-vehicle", { make: "Škoda" }],
        ["call-note", { text: "see $step1.id later", n: 1 }],
      ]),
    });
  });

  test.each([
    ["itself", [{ toolCallId: "call-a", input: { id: "$step1.id" } }]],
    [
      "a later call",
      [
        { toolCallId: "call-a", input: { id: "$step2.id" } },
        { toolCallId: "call-b", input: {} },
      ],
    ],
    ["a position outside the response", [{ toolCallId: "call-a", input: { id: "$step9.id" } }]],
    ["step zero", [{ toolCallId: "call-a", input: { id: "$step0.id" } }]],
    [
      "a read, which runs before the card exists",
      [
        { toolCallId: "call-read", input: {} },
        { toolCallId: "call-a", input: { id: "$step1.id" } },
      ],
    ],
    [
      "a bound form the model typed itself",
      [
        { toolCallId: "call-b", input: {} },
        { toolCallId: "call-a", input: { id: "$result:call-b" } },
      ],
    ],
  ])("a reference to %s fails the whole response", (_name, calls) => {
    const proposed = new Set(
      calls.map((call) => call.toolCallId).filter((id) => id !== "call-read"),
    );
    expect(bindStepReferences(calls, proposed)).toEqual({ ok: false });
  });
});

describe("resolveCallReferences", () => {
  test("replaces each bound reference with the record id its step produced", () => {
    const input = { vehicleId: "$result:call-vehicle", list: ["$result:call-vehicle"], n: 2 };
    expect(resolveCallReferences(input, new Map([["call-vehicle", "rec-1"]]))).toEqual({
      ok: true,
      input: { vehicleId: "rec-1", list: ["rec-1"], n: 2 },
    });
  });

  test("names the step that produced no record", () => {
    expect(
      resolveCallReferences({ vehicleId: "$result:call-vehicle" }, new Map([["call-x", "rec-1"]])),
    ).toEqual({ ok: false, missing: "call-vehicle" });
  });

  test("a $stepN.id left unbound is plain text, never resolved", () => {
    expect(resolveCallReferences({ id: "$step1.id" }, new Map([["call-1", "rec-1"]]))).toEqual({
      ok: true,
      input: { id: "$step1.id" },
    });
  });
});

describe("reference predicates and display", () => {
  test("isCallResultReference is true only for the bound form", () => {
    expect(isCallResultReference("$result:call-1")).toBe(true);
    expect(isCallResultReference("$step1.id")).toBe(false);
    expect(isCallResultReference(42)).toBe(false);
  });

  test("hasCallReference sees both forms, referencedCallIds only bound targets", () => {
    expect(hasCallReference({ a: ["$step1.id"] })).toBe(true);
    expect(hasCallReference({ a: { b: "$result:call-1" } })).toBe(true);
    expect(hasCallReference({ a: "plain" })).toBe(false);
    expect([
      ...referencedCallIds({ a: "$result:call-1", b: ["$result:call-2", "$step1.id"] }),
    ]).toEqual(["call-1", "call-2"]);
  });

  test("displayCallReferences swaps each bound reference for its display text", () => {
    expect(
      displayCallReferences({ vehicleId: "$result:call-1", note: "x" }, (id) => `result of ${id}`),
    ).toEqual({ vehicleId: "result of call-1", note: "x" });
  });
});
