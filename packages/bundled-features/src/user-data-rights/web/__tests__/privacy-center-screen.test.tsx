// Render test against real i18n bundles (catches missing keys — the Section
// must never show raw "userDataRights.privacyCenter.*" keys) plus QN wiring
// (the dispatched query/handler names). Restriction/deletion (status-driven
// branches) are declarative by default (feature.ts, booted in
// inspector-screens.boot.test.ts); PrivacyCenterScreen draws them for apps that opt in.
// Provider wrapper is local (the renderer/web →
// bundled-features dependency direction forbids importing test-utils).

import { describe, expect, spyOn, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  kumikoDefaultTranslations,
  type LiveEventSubscriber,
  LiveEventsProvider,
  LocaleProvider,
  PrimitivesProvider,
  TokensProvider,
} from "@cosmicdrift/kumiko-renderer";
import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import {
  createMockDispatcher,
  type MockQueryHandler,
  type MockWriteHandler,
} from "@cosmicdrift/kumiko-renderer/testing";
import { defaultPrimitives, defaultTokens } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { UserQueries } from "../../../user/index.ts";
import { EXPORT_JOB_STATUS as SCHEMA_EXPORT_JOB_STATUS } from "../../schema/export-job.ts";
import {
  EXPORT_JOB_STATUS,
  USER_ME_QUERY,
  UserDataRightsHandlers,
  UserDataRightsQueries,
} from "../constants.ts";
import { defaultTranslations } from "../default-translations.ts";
import { ExportSection, formatDate, PrivacyCenterScreen } from "../privacy-center-screen.tsx";

const stubLiveEvents: LiveEventSubscriber = () => () => {};
const stubTokens = {
  tokens: defaultTokens,
  mode: "light" as const,
  setMode: () => {},
  toggleMode: () => {},
};
const stubResolver = createStaticLocaleResolver();

type QueryResponses = {
  readonly me?: unknown;
  readonly exportStatus?: unknown;
  readonly auditLog?: unknown;
  /** Signed URL returned by downloadByJob — drives postWithDownload navigation. */
  readonly downloadUrl?: string;
};

function makeDispatcher(
  responses: QueryResponses,
  writes: Array<{ type: string; payload: unknown }>,
  queries: Array<{ type: string; payload: unknown }> = [],
): Dispatcher {
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    queries.push({ type, payload });
    if (type === UserDataRightsQueries.exportStatus) {
      return { isSuccess: true, data: responses.exportStatus ?? { hasJob: false } };
    }
    if (type === UserDataRightsQueries.myAuditLog) {
      return { isSuccess: true, data: responses.auditLog ?? { rows: [] } };
    }
    if (type === UserDataRightsQueries.downloadByJob) {
      if (responses.downloadUrl === undefined) {
        return { isSuccess: true, data: null };
      }
      return { isSuccess: true, data: { url: responses.downloadUrl } };
    }
    if (type === USER_ME_QUERY) return { isSuccess: true, data: responses.me ?? null };
    return { isSuccess: true, data: null };
  };
  const write: MockWriteHandler = async (type: string, payload: unknown) => {
    writes.push({ type, payload });
    return { isSuccess: true, data: {} };
  };
  return createMockDispatcher({
    write,
    query,
    batch: async () => ({ isSuccess: true, results: [] }),
  });
}

function renderExportSection(responses: QueryResponses) {
  // ExportSection renders no Section/title of its own in production (the
  // renderer's ExtensionSectionMount supplies that) — a plain testId wrapper
  // here is test-only scaffolding to detect "mounted".
  return renderWithResponses(
    <div data-testid="export-section-root">
      <ExportSection />
    </div>,
    responses,
  );
}

function renderWithResponses(
  screen: ReactNode,
  responses: QueryResponses,
): {
  view: ReturnType<typeof render>;
  writes: Array<{ type: string; payload: unknown }>;
  queries: Array<{ type: string; payload: unknown }>;
} {
  const writes: Array<{ type: string; payload: unknown }> = [];
  const queries: Array<{ type: string; payload: unknown }> = [];
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <TokensProvider value={stubTokens}>
      <LocaleProvider
        resolver={stubResolver}
        fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
      >
        <PrimitivesProvider value={defaultPrimitives}>
          <LiveEventsProvider value={stubLiveEvents}>
            <DispatcherProvider dispatcher={makeDispatcher(responses, writes, queries)}>
              {children}
            </DispatcherProvider>
          </LiveEventsProvider>
        </PrimitivesProvider>
      </LocaleProvider>
    </TokensProvider>
  );
  const view = render(screen, { wrapper });
  return { view, writes, queries };
}

async function waitForMount(view: ReturnType<typeof render>): Promise<void> {
  await waitFor(() => {
    if (view.queryByTestId("export-section-root") === null) {
      throw new Error("not mounted yet");
    }
  });
}

/** Export status is a second async query — mount alone races status-dependent UI. */
async function waitForTestId(view: ReturnType<typeof render>, testId: string): Promise<void> {
  await waitFor(() => {
    if (view.queryByTestId(testId) === null) {
      throw new Error(`${testId} not ready`);
    }
  });
}

async function waitForDownloadReady(view: ReturnType<typeof render>): Promise<void> {
  await waitForTestId(view, "privacy-export-download");
}

// CI runs this file in its own `bun test` process (own ci.yml step), NOT in the
// shared `kumiko check` run — see bunfig.ci.toml pathIgnorePatterns. In the shared
// single-process happy-dom, the global `afterEach` from the preload/dom module
// plus accumulated global DOM/event state across ~30 prior DOM test files corrupts
// these in-flight renders. A fresh process has no such accumulation.
// The QN-Drift-Pins + formatDate describes below are pure-logic and CI-stable.
describe("PrivacyCenterScreen", () => {
  test("three boxes; deleting asks first and then sends the deletion request", async () => {
    const { view, writes } = renderWithResponses(<PrivacyCenterScreen />, {
      me: { status: "active" },
    });
    await waitFor(() => {
      expect(view.getByTestId("privacy-deletion-request").hasAttribute("disabled")).toBe(false);
    });
    const boxes = view.getAllByRole("heading", { level: 2 });
    expect(boxes).toHaveLength(3);
    for (const heading of boxes) {
      expect(heading.closest("section")?.querySelectorAll("button")).toHaveLength(1);
    }
    expect(view.container.textContent).not.toContain("userDataRights.privacyCenter");

    fireEvent.click(view.getByTestId("privacy-deletion-request"));
    const confirm = await view.findByTestId("privacy-deletion-dialog-confirm");
    expect(writes).toEqual([]);
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(writes).toEqual([{ type: UserDataRightsHandlers.requestDeletion, payload: {} }]);
    });
  });

  test("a requested deletion can be cancelled", async () => {
    const { view, writes } = renderWithResponses(<PrivacyCenterScreen />, {
      me: { status: "deletionRequested", gracePeriodEnd: "2026-07-11T00:00:00Z" },
    });
    fireEvent.click(await view.findByTestId("privacy-deletion-cancel"));
    await waitFor(() => {
      expect(writes).toEqual([{ type: UserDataRightsHandlers.cancelDeletion, payload: {} }]);
    });
    expect(view.queryByTestId("privacy-deletion-request")).toBeNull();
  });
});

describe("ExportSection", () => {
  test("idle: Intro + Request button, translated text (no raw keys)", async () => {
    const { view } = renderExportSection({});
    await waitForMount(view);
    view.getByTestId("privacy-export-request");
    expect(view.container.textContent).not.toContain("userDataRights.privacyCenter");
  });

  test("export done: Download button + available-until date", async () => {
    const { view } = renderExportSection({
      exportStatus: {
        hasJob: true,
        job: { id: "job-123", status: EXPORT_JOB_STATUS.Done, expiresAt: "2026-07-11T00:00:00Z" },
      },
    });
    await waitForDownloadReady(view);
    view.getByTestId("privacy-export-download");
    const ready = view.getByTestId("privacy-export-ready");
    expect(ready.textContent).toContain(formatDate("2026-07-11T00:00:00Z", "en"));
    expect(ready.textContent).not.toContain("T00:00");
  });

  test("export failed: Error banner + re-request available", async () => {
    const { view } = renderExportSection({
      exportStatus: { hasJob: true, job: { id: "job-9", status: EXPORT_JOB_STATUS.Failed } },
    });
    await waitForTestId(view, "privacy-export-failed");
    view.getByTestId("privacy-export-failed");
    view.getByTestId("privacy-export-request");
  });

  test("export pending: in-progress banner, no request button", async () => {
    const { view } = renderExportSection({
      exportStatus: { hasJob: true, job: { id: "job-1", status: EXPORT_JOB_STATUS.Pending } },
    });
    await waitForTestId(view, "privacy-export-pending");
    view.getByTestId("privacy-export-pending");
    expect(view.queryByTestId("privacy-export-request")).toBeNull();
  });

  test("Export-Request dispatches the correct handler-QN", async () => {
    const { view, writes } = renderExportSection({});
    await waitForMount(view);
    fireEvent.click(view.getByTestId("privacy-export-request"));
    await waitFor(() => {
      if (writes.length === 0) throw new Error("no write dispatched");
    });
    expect(writes[0]?.type).toBe(UserDataRightsHandlers.requestExport);
  });

  test("Download button dispatches downloadByJob with the correct jobId", async () => {
    const { view, queries } = renderExportSection({
      exportStatus: {
        hasJob: true,
        job: { id: "job-123", status: EXPORT_JOB_STATUS.Done, expiresAt: "2026-07-11T00:00:00Z" },
      },
    });
    await waitForDownloadReady(view);
    fireEvent.click(view.getByTestId("privacy-export-download"));
    await waitFor(() => {
      if (!queries.some((q) => q.type === UserDataRightsQueries.downloadByJob)) {
        throw new Error("no downloadByJob query dispatched");
      }
    });
    const download = queries.find((q) => q.type === UserDataRightsQueries.downloadByJob);
    expect(download?.payload).toEqual({ jobId: "job-123" });
  });

  test("Download-Button navigates to the signed URL from downloadByJob", async () => {
    const signedUrl = "https://cdn.test/exports/job-123.zip?sig=abc";
    const assign = spyOn(window.location, "assign").mockImplementation(() => {});
    try {
      const { view } = renderExportSection({
        downloadUrl: signedUrl,
        exportStatus: {
          hasJob: true,
          job: { id: "job-123", status: EXPORT_JOB_STATUS.Done, expiresAt: "2026-07-11T00:00:00Z" },
        },
      });
      await waitForDownloadReady(view);
      fireEvent.click(view.getByTestId("privacy-export-download"));
      await waitFor(() => {
        if (assign.mock.calls.length === 0) throw new Error("location.assign not called");
      });
      expect(assign).toHaveBeenCalledWith(signedUrl);
    } finally {
      assign.mockRestore();
    }
  });

  test("Download-Button does not navigate when downloadByJob returns no url", async () => {
    const assign = spyOn(window.location, "assign").mockImplementation(() => {});
    try {
      const { view } = renderExportSection({
        downloadUrl: undefined,
        exportStatus: {
          hasJob: true,
          job: { id: "job-123", status: EXPORT_JOB_STATUS.Done, expiresAt: "2026-07-11T00:00:00Z" },
        },
      });
      await waitForDownloadReady(view);
      fireEvent.click(view.getByTestId("privacy-export-download"));
      // Banner uses t(i18nKey) — assert the resolved EN copy, not the raw key.
      await waitFor(() => {
        expect(view.container.textContent).toContain("Download unavailable — please try again.");
      });
      expect(assign).not.toHaveBeenCalled();
    } finally {
      assign.mockRestore();
    }
  });
});

describe("QN-Drift-Pins (client-Konstanten vs. Feature-Originale)", () => {
  test("USER_ME_QUERY spiegelt UserQueries.me", () => {
    expect(USER_ME_QUERY).toBe(UserQueries.me);
  });

  test("EXPORT_JOB_STATUS mirror matches the schema original", () => {
    expect(EXPORT_JOB_STATUS).toEqual(SCHEMA_EXPORT_JOB_STATUS);
  });
});

describe("formatDate", () => {
  test("an instant shows the day in the reader's time zone, spelled out", () => {
    const zone = Temporal.Now.timeZoneId();
    const lateEvening = "2026-07-11T23:30:00.000Z";
    expect(formatDate(lateEvening, "de")).toBe(
      Temporal.Instant.from(lateEvening)
        .toZonedDateTimeISO(zone)
        .toPlainDate()
        .toLocaleString("de", { dateStyle: "long" }),
    );
  });

  test("null / undefined / empty → em dash", () => {
    expect(formatDate(null, "de")).toBe("—");
    expect(formatDate(undefined, "de")).toBe("—");
    expect(formatDate("", "de")).toBe("—");
  });

  test("date-only string keeps its day", () => {
    expect(formatDate("2026-07-11", "en")).toBe("July 11, 2026");
  });
});
