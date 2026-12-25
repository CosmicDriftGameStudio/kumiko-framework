// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { type AgentSlashCommand, createAiAgentFeature } from "../index.ts";
import {
  availableSlashCommands,
  slashCommandInstructions,
  validateSlashCommandTargets,
} from "../slash-commands.ts";

const PLAN_VISIT_QN = "visits:write:plan-visit";
const QUIET_WRITE_QN = "visits:write:quiet-write";
const LIST_SCREEN_ID = "visits:screen:visit-list";
const FORM_SCREEN_ID = "visits:screen:plan-visit-form";

const visitsFeature = defineFeature("visits", (r) => {
  r.writeHandler({
    name: "plan-visit",
    schema: z.object({ note: z.string() }),
    access: { roles: ["User"] },
    description: "Plan a visit.",
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.writeHandler({
    name: "quiet-write",
    schema: z.object({}),
    access: { roles: ["User"] },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });
  r.screen({
    id: "plan-visit-form",
    type: "actionForm",
    handler: PLAN_VISIT_QN,
    fields: { note: { type: "text" } },
    layout: { sections: [{ title: "Plan", fields: ["note"] }] },
  });
  r.screen({
    id: "quiet-form",
    type: "actionForm",
    handler: QUIET_WRITE_QN,
    fields: {},
    layout: { sections: [] },
  });
  r.screen({ id: "visit-list", type: "custom", renderer: { react: "stub" } });
  r.screen({ id: "visit-detail", type: "custom", renderer: { react: "stub" }, detailFor: "visit" });
  r.screen({
    id: "internal",
    type: "custom",
    renderer: { react: "stub" },
    agent: { expose: false },
  });
});

const planVisit: AgentSlashCommand = {
  id: "plan-visit",
  label: "Besuch planen",
  description: "Opens the visit form",
  action: { kind: "open_form", handlerQn: PLAN_VISIT_QN, prefill: { note: "Hello" } },
};
const visitList: AgentSlashCommand = {
  id: "visits",
  label: "Besuche",
  action: { kind: "navigate", screenId: LIST_SCREEN_ID, params: { filter: "open" } },
};
const visitRecord: AgentSlashCommand = {
  id: "visit-one",
  label: "Besuch 1",
  action: { kind: "navigate", entity: "visit", id: "v-1" },
};

function targetCheck(commands: readonly AgentSlashCommand[], denyQns: readonly string[] = []) {
  return () => validateSlashCommandTargets([visitsFeature], commands, denyQns);
}

describe("slashCommands option checks", () => {
  test.each<[string, AgentSlashCommand]>([
    ["kebab-case", { ...visitList, id: "Visits" }],
    ["empty label", { ...visitList, label: "  " }],
    ["empty screenId", { ...visitList, action: { kind: "navigate", screenId: "" } }],
    ["empty id", { ...visitRecord, action: { kind: "navigate", entity: "visit", id: "" } }],
    ["empty handlerQn", { ...planVisit, action: { kind: "open_form", handlerQn: "" } }],
  ])("rejects %s at factory time", (_, command) => {
    expect(() => createAiAgentFeature({ slashCommands: [command] })).toThrow(/slashCommands/);
  });

  test("rejects a duplicate id", () => {
    expect(() => createAiAgentFeature({ slashCommands: [visitList, visitList] })).toThrow(
      'id "visits" is listed twice',
    );
  });

  test("the factory registers the target check as a boot check", () => {
    const agent = createAiAgentFeature({
      slashCommands: [{ ...visitList, action: { kind: "navigate", screenId: "visit-list" } }],
    });
    const run = () => {
      for (const check of agent.bootChecks) check({ features: [visitsFeature, agent] });
    };
    expect(run).toThrow(`did you mean "${LIST_SCREEN_ID}"`);
  });
});

describe("validateSlashCommandTargets", () => {
  test("reachable navigate and open_form targets pass", () => {
    expect(targetCheck([planVisit, visitList, visitRecord])).not.toThrow();
  });

  test.each<[string, AgentSlashCommand, string]>([
    [
      "an unknown handler",
      { ...planVisit, action: { kind: "open_form", handlerQn: "visits:write:nope" } },
      "no registered write handler",
    ],
    [
      "a handler without agent exposure",
      { ...planVisit, action: { kind: "open_form", handlerQn: QUIET_WRITE_QN } },
      "not exposed to the agent",
    ],
    [
      "an entity without detail screen",
      { ...visitRecord, action: { kind: "navigate", entity: "invoice", id: "i-1" } },
      'entity "invoice" has no screen with detailFor',
    ],
    [
      "a screen hidden from the agent",
      { ...visitList, action: { kind: "navigate", screenId: "visits:screen:internal" } },
      "hidden from the agent",
    ],
  ])("rejects %s", (_, command, message) => {
    expect(targetCheck([command])).toThrow(message);
  });

  test("rejects a handler the app denies", () => {
    expect(targetCheck([planVisit], [PLAN_VISIT_QN])).toThrow("is in denyQns");
  });

  test("rejects a write without any form screen", () => {
    const formless = defineFeature("formless", (r) => {
      r.writeHandler({
        name: "go",
        schema: z.object({}),
        access: { roles: ["User"] },
        description: "Go.",
        handler: async () => ({ isSuccess: true as const, data: {} }),
      });
    });
    const command: AgentSlashCommand = {
      ...planVisit,
      action: { kind: "open_form", handlerQn: "formless:write:go" },
    };
    expect(() => validateSlashCommandTargets([formless], [command], [])).toThrow(
      "neither an actionForm screen nor an entityEdit create form",
    );
  });
});

function dispatchTable(
  descriptors: readonly ToolDispatchDescriptor[],
): ReadonlyMap<string, ToolDispatchDescriptor> {
  return new Map(descriptors.map((descriptor, index) => [`tool-${index}`, descriptor]));
}

const navigateDescriptor: ToolDispatchDescriptor = {
  kind: "client",
  op: "navigate",
  entityScreens: new Map([["visit", "visits:screen:visit-detail"]]),
  screenIds: new Set([LIST_SCREEN_ID]),
};
const openFormDescriptor: ToolDispatchDescriptor = {
  kind: "client",
  op: "open_form",
  formScreens: new Map([[PLAN_VISIT_QN, FORM_SCREEN_ID]]),
};
const planVisitWrite: ToolDispatchDescriptor = {
  kind: "server",
  op: "write",
  qn: PLAN_VISIT_QN,
  risk: "mid",
};

describe("availableSlashCommands", () => {
  test("resolves every command the catalog can reach to the screen it opens", () => {
    const available = availableSlashCommands(
      [planVisit, visitList, visitRecord],
      dispatchTable([navigateDescriptor, openFormDescriptor, planVisitWrite]),
    );
    expect(available).toEqual([
      {
        id: "plan-visit",
        label: "Besuch planen",
        description: "Opens the visit form",
        target: { kind: "open_form", screenId: FORM_SCREEN_ID, prefill: { note: "Hello" } },
      },
      {
        id: "visits",
        label: "Besuche",
        target: { kind: "navigate", screenId: LIST_SCREEN_ID, params: { filter: "open" } },
      },
      {
        id: "visit-one",
        label: "Besuch 1",
        target: { kind: "navigate", screenId: "visits:screen:visit-detail", entityId: "v-1" },
      },
    ]);
  });

  test("a compose command carries no instruction to the client", () => {
    const compose: AgentSlashCommand = {
      id: "plan",
      label: "plan",
      action: { kind: "compose", instruction: "SECRET-INSTRUCTION" },
    };
    const available = availableSlashCommands([compose], dispatchTable([]));
    expect(available).toEqual([{ id: "plan", label: "plan", target: { kind: "compose" } }]);
  });

  test("hides open_form commands when the catalog has no open_form tool (read-only mode)", () => {
    const available = availableSlashCommands(
      [planVisit, visitList],
      dispatchTable([navigateDescriptor, planVisitWrite]),
    );
    expect(available.map((command) => command.id)).toEqual(["visits"]);
  });

  test("hides an open_form command whose write the permission filter removed", () => {
    const available = availableSlashCommands(
      [planVisit],
      dispatchTable([navigateDescriptor, openFormDescriptor]),
    );
    expect(available).toEqual([]);
  });

  test("hides navigate targets outside the role-filtered manifest", () => {
    const narrowNavigate: ToolDispatchDescriptor = {
      kind: "client",
      op: "navigate",
      entityScreens: new Map(),
      screenIds: new Set(),
    };
    const available = availableSlashCommands(
      [visitList, visitRecord],
      dispatchTable([narrowNavigate]),
    );
    expect(available).toEqual([]);
  });
});

describe("compose commands", () => {
  const composeCommand = (id: string, handlerQn?: string): AgentSlashCommand => ({
    id,
    label: `Label ${id}`,
    action: {
      kind: "compose",
      instruction: `Do ${id}`,
      ...(handlerQn !== undefined && { handlerQn }),
    },
  });

  test("rejects an empty instruction at factory time", () => {
    const empty: AgentSlashCommand = {
      id: "plan",
      label: "Plan",
      action: { kind: "compose", instruction: "  " },
    };
    expect(() => createAiAgentFeature({ slashCommands: [empty] })).toThrow("empty instruction");
  });

  test("target check rejects an unregistered or denied handlerQn", () => {
    expect(targetCheck([composeCommand("a", "visits:write:nope")])).toThrow(
      "no registered write handler",
    );
    expect(targetCheck([composeCommand("a", PLAN_VISIT_QN)], [PLAN_VISIT_QN])).toThrow(
      "is in denyQns",
    );
    expect(targetCheck([composeCommand("a", PLAN_VISIT_QN), composeCommand("b")])).not.toThrow();
  });

  test("instructions cover only available compose commands, named by the translated label", () => {
    const commands = [
      composeCommand("free"),
      composeCommand("gated", PLAN_VISIT_QN),
      planVisit,
      composeCommand("not-available"),
    ];
    const available = availableSlashCommands(
      commands.filter((command) => command.id !== "not-available"),
      dispatchTable([]),
    );
    expect(available.map((command) => command.id)).toEqual(["free"]);
    expect(slashCommandInstructions(commands, available, (label) => label.toUpperCase())).toEqual([
      "Command /LABEL FREE (id free): Do free",
    ]);
  });

  test("a handlerQn-gated compose command appears once the write is in the catalog", () => {
    const commands = [composeCommand("gated", PLAN_VISIT_QN)];
    const available = availableSlashCommands(commands, dispatchTable([planVisitWrite]));
    expect(slashCommandInstructions(commands, available, (label) => label)).toEqual([
      "Command /Label gated (id gated): Do gated",
    ]);
  });
});
