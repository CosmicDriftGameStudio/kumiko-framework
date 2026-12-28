// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type FeatureSchema, translationsByLocaleFromKeys } from "@cosmicdrift/kumiko-renderer";
import type { WriteResult } from "@cosmicdrift/kumiko-renderer/headless";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { PERMISSION_LIST_QN, PROVIDER_ERROR_CODES, SET_PERMISSION_QN } from "../../constants.ts";
import type { AgentReason, AgentTurn } from "../../types.ts";
import { AGENT_REASONS } from "../../types.ts";
import {
  clickSettingsToggle,
  englishText,
  installVoiceStubs,
  latestRecorder,
  makeDispatcher,
  openDrawerAndSend,
  removeVoiceStubs,
  renderAgentTree,
  resetBrowserStorage,
} from "./agent-layer-harness.tsx";

beforeEach(resetBrowserStorage);

describe("AgentLayer — settings section", () => {
  const OPEN_INCIDENT_QN = "demo-app:write:incident:open";
  const openIncidentForm: ActionFormScreenDefinition = {
    id: "incident-open-form",
    type: "actionForm",
    handler: OPEN_INCIDENT_QN,
    fields: { title: { type: "text" } },
    layout: { sections: [{ title: "Open incident", fields: ["title"] }] },
  };
  const FEATURES: readonly FeatureSchema[] = [
    { featureName: "demo-app", entities: {}, screens: [openIncidentForm] },
  ];

  test("the gear button in the header toggles the body between the transcript and settings, with a way back", async () => {
    const { dispatcher } = makeDispatcher({});
    renderAgentTree(dispatcher);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    const layer = await screen.findByTestId("ai-agent-layer");

    expect(within(layer).queryByTestId("ai-agent-settings-view")).toBeNull();
    within(layer).getByTestId("ai-agent-empty-state");

    clickSettingsToggle(layer);
    within(layer).getByTestId("ai-agent-settings-view");
    expect(within(layer).queryByTestId("ai-agent-empty-state")).toBeNull();

    fireEvent.click(within(layer).getByTestId("ai-agent-settings-back"));
    expect(within(layer).queryByTestId("ai-agent-settings-view")).toBeNull();
    within(layer).getByTestId("ai-agent-empty-state");
  });

  test("a running dictation keeps its stop button when the settings open", async () => {
    installVoiceStubs();
    try {
      const { dispatcher } = makeDispatcher({});
      renderAgentTree(dispatcher);
      fireEvent.click(screen.getByTestId("ai-agent-trigger"));
      const layer = await screen.findByTestId("ai-agent-layer");
      fireEvent.click(await within(layer).findByTestId("ai-agent-voice"));
      await waitFor(() => expect(latestRecorder()).not.toBeNull());

      clickSettingsToggle(layer);

      within(layer).getByTestId("ai-agent-settings-view");
      expect(within(layer).getByTestId("ai-agent-voice").getAttribute("aria-pressed")).toBe("true");
    } finally {
      removeVoiceStubs();
    }
  });

  test("a permission rule shows the resolved handler label, not the qualified name, paired with its delete button in one row", async () => {
    const extraTranslations = translationsByLocaleFromKeys({
      "screen:incident-open-form.title": { de: "Neuer Incident", en: "New incident" },
    });
    const { dispatcher } = makeDispatcher({
      permissionRows: [{ handlerQn: OPEN_INCIDENT_QN }],
    });
    renderAgentTree(dispatcher, FEATURES, { extraTranslations });

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    clickSettingsToggle(screen.getByTestId("ai-agent-layer"));
    const rules = await screen.findByTestId("ai-agent-settings-rules");

    expect(rules.textContent).toContain("New incident");
    expect(rules.textContent).not.toContain(OPEN_INCIDENT_QN);

    const deleteButton = within(rules).getByTestId(
      `ai-agent-settings-rule-delete-${OPEN_INCIDENT_QN}`,
    );
    // Label and its delete action must be the same DetailList row, not two
    // unrelated elements adrift in the section (a past settings bug):
    // DetailList renders each row as one <div> wrapping a <dt>/<dd> pair.
    const row = deleteButton.closest("dd")?.parentElement;
    expect(row?.textContent).toContain("New incident");
  });

  test("a single rule needs neither reset-all nor the link to the full list", async () => {
    const { dispatcher } = makeDispatcher({
      permissionRows: [{ handlerQn: OPEN_INCIDENT_QN }],
    });
    renderAgentTree(dispatcher, FEATURES);

    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    clickSettingsToggle(screen.getByTestId("ai-agent-layer"));
    await screen.findByTestId(`ai-agent-settings-rule-delete-${OPEN_INCIDENT_QN}`);

    screen.getByText(englishText("ai-agent:ui.settingsRulesHeading"));
    expect(screen.queryByTestId("ai-agent-settings-reset-all")).toBeNull();
    expect(screen.queryByText(englishText("ai-agent:nav.myPermissions"))).toBeNull();
    expect(screen.queryByTestId("ai-agent-composer")).toBeNull();
  });
});

describe("AgentLayer — settings reset", () => {
  const RULES = [
    { handlerQn: "demo-app:write:incident:open" },
    { handlerQn: "demo-app:write:incident:close" },
  ];

  async function openSettings(options: Parameters<typeof makeDispatcher>[0]) {
    const made = makeDispatcher(options);
    renderAgentTree(made.dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    clickSettingsToggle(screen.getByTestId("ai-agent-layer"));
    await screen.findByTestId("ai-agent-settings-reset-all");
    return made;
  }

  test("resetting one rule writes ask and reloads the rule list", async () => {
    const { writeCalls, queryCalls } = await openSettings({ permissionRows: RULES });
    const listQueries = () => queryCalls.filter((call) => call.type === PERMISSION_LIST_QN).length;
    const before = listQueries();

    fireEvent.click(screen.getByTestId(`ai-agent-settings-rule-delete-${RULES[0]?.handlerQn}`));

    await waitFor(() => {
      expect(listQueries()).toBeGreaterThan(before);
    });
    expect(writeCalls).toEqual([
      { type: SET_PERMISSION_QN, payload: { handlerQn: RULES[0]?.handlerQn, decision: "ask" } },
    ]);
  });

  test("a failing reset stops the run, shows an error and still reloads the list", async () => {
    const { writeCalls, queryCalls } = await openSettings({
      permissionRows: RULES,
      writeResult: {
        isSuccess: false,
        error: { code: "unprocessable", message: "nope", details: {} },
      } as WriteResult,
    });
    const before = queryCalls.filter((call) => call.type === PERMISSION_LIST_QN).length;

    fireEvent.click(screen.getByTestId("ai-agent-settings-reset-all"));

    await screen.findByTestId("ai-agent-settings-reset-failed");
    expect(writeCalls).toHaveLength(1);
    expect(queryCalls.filter((call) => call.type === PERMISSION_LIST_QN).length).toBeGreaterThan(
      before,
    );
  });
});

describe("AgentLayer — settings reset-all covers every page", () => {
  test("reset-all writes ask for rules beyond the first page and the list hints that more exist", async () => {
    const made = makeDispatcher({
      permissionPages: {
        "": { rows: [{ handlerQn: "demo-app:write:incident:open" }], nextCursor: "c1" },
        c1: { rows: [{ handlerQn: "demo-app:write:incident:close" }], nextCursor: null },
      },
    });
    renderAgentTree(made.dispatcher);
    fireEvent.click(screen.getByTestId("ai-agent-trigger"));
    clickSettingsToggle(screen.getByTestId("ai-agent-layer"));
    await screen.findByTestId("ai-agent-settings-rules-more");

    fireEvent.click(await screen.findByTestId("ai-agent-settings-reset-all"));

    await waitFor(() => {
      expect(made.writeCalls.map((call) => call.payload)).toEqual([
        { handlerQn: "demo-app:write:incident:open", decision: "ask" },
        { handlerQn: "demo-app:write:incident:close", decision: "ask" },
      ]);
    });
  });
});

describe("AgentLayer — monthly cap notice", () => {
  test("a used-up monthly cap shows the dated notice instead of the error state with Reload", async () => {
    const capError = Object.assign(new Error("Cap ai-agent.tokens exceeded"), {
      code: "cap_exceeded",
      httpStatus: 429,
      i18nKey: "ai-agent:errors.cap-exceeded",
      details: { resetAt: "2026-11-01T00:00:00Z" },
    });
    const { dispatcher } = makeDispatcher({ streamFailure: capError });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");
    const notice = await within(layer).findByTestId("ai-agent-cap-notice");
    expect(notice.textContent).toContain(
      "Monthly limit reached, available again from November 1, 2026.",
    );
    expect(notice.textContent).not.toContain("Couldn't load");
    expect(within(layer).queryByTestId("ai-agent-error-state")).toBeNull();
    expect(within(layer).queryByRole("button", { name: "Reload" })).toBeNull();
  });
});

describe("AgentLayer — provider failure notice", () => {
  function providerFailure(code: string, httpStatus: number, reason: AgentReason): Error {
    return Object.assign(new Error("provider failed"), { code, httpStatus, i18nKey: reason });
  }
  function errorTurn(reason: AgentReason, retryAfterSeconds?: number): AgentTurn {
    return {
      id: "turn-provider-error",
      conversationId: "conv-provider-error",
      seq: 2,
      role: "assistant",
      kind: "error",
      payload: {
        kind: "error",
        reason,
        message: "The AI provider failed.",
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      },
    };
  }
  const retryButton = (layer: HTMLElement) =>
    within(layer).getByTestId("ai-agent-provider-error-retry") as HTMLButtonElement;

  const countOccurrences = (layer: HTMLElement, text: string) =>
    (layer.textContent ?? "").split(text).length - 1;

  afterEach(() => {
    setSystemTime();
  });

  test("a failure before any turn exists keeps the cause in the banner", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [[]],
      streamFailure: providerFailure(
        PROVIDER_ERROR_CODES.rate_limited,
        429,
        AGENT_REASONS.providerRateLimited,
      ),
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");
    const banner = await within(layer).findByTestId("ai-agent-provider-error");
    expect(banner.textContent).toContain("The AI is busy right now. Please try again shortly.");
    expect(countOccurrences(layer, "The AI is busy right now. Please try again shortly.")).toBe(1);
    expect(within(layer).queryByTestId("ai-agent-provider-error-ready")).toBeNull();
  });

  test("a rate limit shows the cause and a countdown; the retry unlocks when it ends and sends again", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[errorTurn(AGENT_REASONS.providerRateLimited, 3)]],
      streamFailure: providerFailure(
        PROVIDER_ERROR_CODES.rate_limited,
        429,
        AGENT_REASONS.providerRateLimited,
      ),
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");
    const banner = await within(layer).findByTestId("ai-agent-provider-error");
    expect(countOccurrences(layer, "The AI is busy right now. Please try again shortly.")).toBe(1);
    expect(banner.textContent).not.toContain("The AI is busy right now");
    expect(banner.textContent).toContain("You can try again in 3 s.");
    expect(within(layer).queryByTestId("ai-agent-error-state")).toBeNull();
    expect(within(layer).queryByRole("button", { name: "Reload" })).toBeNull();
    expect(retryButton(layer).disabled).toBe(true);
    expect(retryButton(layer).textContent).toBe("Send again");

    setSystemTime(new Date(Date.now() + 3000));
    await waitFor(() => {
      expect(retryButton(layer).disabled).toBe(false);
    });
    const readyBanner = within(layer).getByTestId("ai-agent-provider-error");
    expect(readyBanner.textContent).not.toContain("You can try again");
    expect(readyBanner.textContent).toContain("You can send the message again now.");
    expect(countOccurrences(layer, "The AI is busy right now. Please try again shortly.")).toBe(1);
    fireEvent.click(retryButton(layer));
    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    expect(streamCalls[1]?.payload).toMatchObject({ prompt: "hello" });
  });

  test("a retry that fails before any new turn does not hide its own cause behind the old error turn", async () => {
    const { dispatcher, streamCalls } = makeDispatcher({
      streamScripts: [[errorTurn(AGENT_REASONS.providerRateLimited, 3)], []],
      streamFailure: (callNumber) =>
        callNumber === 1
          ? providerFailure(
              PROVIDER_ERROR_CODES.rate_limited,
              429,
              AGENT_REASONS.providerRateLimited,
            )
          : providerFailure(
              PROVIDER_ERROR_CODES.unavailable,
              503,
              AGENT_REASONS.providerUnavailable,
            ),
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");
    await within(layer).findByTestId("ai-agent-provider-error");
    setSystemTime(new Date(Date.now() + 3000));
    await waitFor(() => {
      expect(retryButton(layer).disabled).toBe(false);
    });
    fireEvent.click(retryButton(layer));
    await waitFor(() => {
      expect(streamCalls).toHaveLength(2);
    });
    await waitFor(() => {
      expect(within(layer).getByTestId("ai-agent-provider-error").textContent).toContain(
        "The AI is not reachable right now.",
      );
    });
    expect(within(layer).getByTestId("ai-agent-provider-error").textContent).not.toContain(
      "You can try again in",
    );
  });

  test("an unavailable provider without a wait hint has the retry active at once and no error state", async () => {
    const { dispatcher } = makeDispatcher({
      streamScripts: [[errorTurn(AGENT_REASONS.providerUnavailable)]],
      streamFailure: providerFailure(
        PROVIDER_ERROR_CODES.unavailable,
        503,
        AGENT_REASONS.providerUnavailable,
      ),
    });
    renderAgentTree(dispatcher);

    const layer = await openDrawerAndSend("hello");
    const banner = await within(layer).findByTestId("ai-agent-provider-error");
    expect(countOccurrences(layer, "The AI is not reachable right now.")).toBe(1);
    expect(banner.textContent).toContain("You can send the message again now.");
    expect(banner.textContent).not.toContain("You can try again");
    expect(retryButton(layer).disabled).toBe(false);
    expect(within(layer).queryByTestId("ai-agent-error-state")).toBeNull();
    expect(within(layer).queryByText("Couldn't load")).toBeNull();
  });
});
