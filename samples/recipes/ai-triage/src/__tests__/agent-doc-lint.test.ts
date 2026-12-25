// `kumiko agent lint` in unit-test form: no Postgres/Redis needed, this only
// inspects the feature definition's static description/agent metadata.

import { describe, expect, test } from "bun:test";
import {
  findAgentDocGaps,
  formatAgentDocGap,
} from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { ticketTriageFeature } from "../feature.ts";

describe("what the recipe promises about itself", () => {
  test("`kumiko agent lint` finds no doc gap in the domain feature", () => {
    const gaps = findAgentDocGaps([ticketTriageFeature]);
    expect(gaps.map(formatAgentDocGap)).toEqual([]);
  });
});
