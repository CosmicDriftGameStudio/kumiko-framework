// actionForm opened via useNavigateWithInitialValues(..., { submitThrough }):
// same screen, but the submit goes to the wrapper handler with the form values
// nested under valuesKey, and server issues under that key land on the field.

import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { type ComponentType, type ReactNode, useState } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import type { Dispatcher, WriteResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import {
  type ButtonProps,
  type FieldProps,
  type FormProps,
  type InputProps,
  PrimitivesProvider,
} from "../../primitives.tsx";
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { ActionFormBody } from "../action-form-body.tsx";
import { type ActionNotice, ActionNoticeProvider } from "../client-actions.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { KumikoScreen } from "../kumiko-screen.tsx";
import { type NavApi, NavProvider, type NavTarget, useNavigateWithInitialValues } from "../nav.tsx";

const noop = (): ReactNode => null;
const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const TextInput: ComponentType<InputProps> = (props) =>
  props.kind === "text" ? (
    <input
      data-testid={`input-${props.name}`}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ) : null;

const FieldWithIssues: ComponentType<FieldProps> = ({ id, issues, children }) => (
  <div data-testid={`field-${id}`}>
    {children}
    {(issues ?? []).map((issue) => (
      <span key={issue.path} data-testid={`issue-${id}`}>
        {issue.path}
      </span>
    ))}
  </div>
);

const PlainForm: ComponentType<FormProps> = ({ onSubmit, children, actions }) => (
  <form data-testid="form" onSubmit={onSubmit}>
    {children}
    {actions}
  </form>
);

const PlainButton: ComponentType<ButtonProps> = ({ children, type, onClick, disabled, testId }) => (
  <button type={type ?? "button"} onClick={onClick} disabled={disabled} data-testid={testId}>
    {children}
  </button>
);

const testPrimitives = createStubPrimitives({
  Button: PlainButton,
  Banner: passChildren,
  Field: FieldWithIssues,
  Input: TextInput,
  EmbeddedListInput: noop,
  DataTable: noop,
  Form: PlainForm,
  Section: passChildren,
  Card: passChildren,
  Grid: passChildren,
  KeyValueList: ({ rows }) => (
    <>
      {rows.map((row) => (
        <span key={row.key}>
          {row.label}: {row.value}
        </span>
      ))}
    </>
  ),
  GridCell: passChildren,
  Text: passChildren,
  Heading: noop,
  Dialog: noop,
  Modal: noop,
  Lightbox: noop,
  ConfigSourceBadge: noop,
  ConfigCascadeView: noop,
  Link: noop,
});

const screen: ActionFormScreenDefinition = {
  id: "compose",
  type: "actionForm",
  handler: "shop:write:compose",
  fields: { subject: { type: "text" }, note: { type: "text" } },
  layout: { sections: [{ columns: 1, fields: ["subject", "note"] }] },
};

type Write = { readonly type: string; readonly payload: unknown };

type QueryAnswer = (type: string) => { readonly isSuccess: true; readonly data: unknown };

const emptyQueryAnswer: QueryAnswer = () => ({ isSuccess: true, data: {} });

function makeDispatcher(
  writes: Write[],
  respond: () => WriteResult,
  queries: Write[] = [],
  answerQuery: QueryAnswer = emptyQueryAnswer,
): Dispatcher {
  return createMockDispatcher({
    write: async (type: string, payload: unknown) => {
      writes.push({ type, payload });
      return respond();
    },
    query: async (type: string, payload: unknown) => {
      queries.push({ type, payload });
      return answerQuery(type);
    },
    batch: async () => ({ isSuccess: true, results: [] }),
  }) satisfies Dispatcher;
}

type Opener = {
  offer: (
    target: string,
    options?: Parameters<ReturnType<typeof useNavigateWithInitialValues>>[2],
  ) => void;
  go: (screenId: string) => void;
  initialValues: Record<string, string>;
  navigations: NavTarget[];
};

function OpenerHook({ opener }: { readonly opener: Opener }): ReactNode {
  const navigateWithInitialValues = useNavigateWithInitialValues();
  opener.offer = (target, options) =>
    navigateWithInitialValues({ screenId: target }, opener.initialValues, options);
  return null;
}

function NoticeScope({
  notify,
  children,
}: {
  readonly notify: ((notice: ActionNotice) => void) | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return notify === undefined ? (
    children
  ) : (
    <ActionNoticeProvider notify={notify}>{children}</ActionNoticeProvider>
  );
}

function App({
  opener,
  dispatcher,
  screenDef,
  onDrawerSuccess,
  notify,
}: {
  readonly opener: Opener;
  readonly dispatcher: Dispatcher;
  readonly screenDef: ActionFormScreenDefinition;
  readonly onDrawerSuccess?: () => void;
  readonly notify?: (notice: ActionNotice) => void;
}): ReactNode {
  const schema = {
    featureName: "shop",
    entities: {},
    screens: [screenDef, { id: "detail", type: "entityEdit", entity: "item" }],
  } as FeatureSchema;
  const [screenId, setScreenId] = useState("home");
  opener.go = setScreenId;
  const nav: NavApi = {
    route: { screenId },
    navigate: (target: NavTarget) => {
      opener.navigations.push(target);
      if ("screenId" in target) setScreenId(target.screenId);
    },
    replace: () => {},
    hrefFor: () => "",
    searchParams: {},
    setSearchParams: () => {},
  };
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "de-DE" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <NavProvider value={nav}>
          <NoticeScope notify={notify}>
            <PrimitivesProvider value={testPrimitives}>
              <OpenerHook opener={opener} />
              {screenId === "compose" &&
                (onDrawerSuccess === undefined ? (
                  <KumikoScreen schema={schema} qn="shop:screen:compose" />
                ) : (
                  <ActionFormBody schema={schema} screen={screenDef} onSuccess={onDrawerSuccess} />
                ))}
            </PrimitivesProvider>
          </NoticeScope>
        </NavProvider>
      </DispatcherProvider>
    </LocaleProvider>
  );
}

function mount(
  respond: () => WriteResult = () => ({ isSuccess: true, data: {} }),
  screenDef: ActionFormScreenDefinition = screen,
  initialValues: Record<string, string> = { subject: "Hello" },
  onDrawerSuccess?: () => void,
  notify?: (notice: ActionNotice) => void,
  answerQuery?: QueryAnswer,
): {
  readonly opener: Opener;
  readonly writes: Write[];
  readonly queries: Write[];
  readonly view: ReturnType<typeof render>;
} {
  const writes: Write[] = [];
  const queries: Write[] = [];
  const opener: Opener = { offer: () => {}, go: () => {}, initialValues, navigations: [] };
  const view = render(
    <App
      opener={opener}
      dispatcher={makeDispatcher(writes, respond, queries, answerQuery)}
      screenDef={screenDef}
      {...(onDrawerSuccess !== undefined && { onDrawerSuccess })}
      {...(notify !== undefined && { notify })}
    />,
  );
  return { opener, writes, queries, view };
}

const submitThrough = {
  handler: "ai:write:execute-dialog-step",
  wrap: { planId: "p1", actionId: "a1" },
  valuesKey: "values",
} as const;

describe("actionForm submitThrough", () => {
  test("sends exactly one write to the wrapper handler with the values nested", async () => {
    const { opener, writes, view } = mount();
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      type: "ai:write:execute-dialog-step",
      payload: { planId: "p1", actionId: "a1", values: { subject: "Hello" } },
    });
  });

  test("a server issue under values.subject shows at the field subject", async () => {
    const { opener, view } = mount(() => ({
      isSuccess: false,
      error: {
        code: "validation_error",
        httpStatus: 400,
        i18nKey: "errors.validation",
        message: "Validation failed",
        details: {
          fields: [{ path: "values.subject", code: "too_small", i18nKey: "errors.validation" }],
        },
      },
    }));
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));

    const issue = await waitFor(() => view.getByTestId("issue-kumiko-edit-subject"));
    expect(issue.textContent).toBe("subject");
    expect(view.queryByTestId("issue-kumiko-edit-note")).toBeNull();
  });

  test("without submitThrough the write goes to the screen handler with the plain values", async () => {
    const { opener, writes, view } = mount();
    act(() => opener.offer("compose"));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ type: "shop:write:compose", payload: { subject: "Hello" } });
  });

  test("a handoff with submitThrough is submittable without any edit", async () => {
    const { opener, view } = mount();
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    expect((view.getByTestId("render-edit-submit") as HTMLButtonElement).disabled).toBe(false);
  });

  test("a handoff without submitThrough keeps the untouched prefilled form's submit disabled", async () => {
    const { opener, view } = mount();
    act(() => opener.offer("compose"));
    await waitFor(() => view.getByTestId("input-subject"));

    expect((view.getByTestId("render-edit-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  test("a handoff with an unfilled hidden required field keeps submit disabled", async () => {
    const hiddenRequiredScreen: ActionFormScreenDefinition = {
      ...screen,
      fields: { ...screen.fields, token: { type: "text", required: true } },
      layout: {
        sections: [{ columns: 1, fields: ["subject", "note", { field: "token", visible: false }] }],
      },
    };
    const { opener, view } = mount(undefined, hiddenRequiredScreen);
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    expect((view.getByTestId("render-edit-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  test("a handoff for another screen does not apply to this form", async () => {
    const { opener, writes, view } = mount();
    act(() => opener.offer("other", { submitThrough }));
    act(() => opener.go("compose"));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.type).toBe("shop:write:compose");
  });
});

describe("actionForm submitThrough response data", () => {
  const wrapperResponse: WriteResult = {
    isSuccess: true,
    data: { id: "rec-7", count: 917, actionId: "a1" },
  };

  test("the redirect reads its id from the wrapper handler's data", async () => {
    const { opener, view } = mount(() => wrapperResponse, {
      ...screen,
      redirect: { screen: "detail", idFrom: "id" },
    });
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));
    opener.navigations.length = 0;

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() =>
      expect(opener.navigations).toContainEqual(
        expect.objectContaining({ screenId: "detail", entityId: "rec-7" }),
      ),
    );
  });

  test("successFacts read their value from the wrapper handler's data", async () => {
    const { opener, view } = mount(() => wrapperResponse, {
      ...screen,
      successFacts: [{ field: "count", label: "shop.fact.count" }],
    });
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(view.container.textContent).toContain("shop.fact.count: 917"));
  });
});

describe("actionForm submitThrough payload shaping", () => {
  const excludingScreen: ActionFormScreenDefinition = {
    ...screen,
    writeExcludedFields: ["note"],
  };

  test("write-excluded fields stay out of values and a same-named wrap key survives", async () => {
    const { opener, writes, view } = mount(undefined, excludingScreen, {
      subject: "Hello",
      note: "display only",
    });
    act(() =>
      opener.offer("compose", { submitThrough: { ...submitThrough, wrap: { note: "keep" } } }),
    );
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual({ note: "keep", values: { subject: "Hello" } });
  });
});

describe("actionForm load.passPrefill with a handoff", () => {
  const loadingScreen: ActionFormScreenDefinition = {
    ...screen,
    load: { query: "shop:query:compose-prefill", singleton: true, passPrefill: true },
  };

  test("the handoff values travel in the load payload", async () => {
    const { opener, queries } = mount(undefined, loadingScreen);
    act(() => opener.offer("compose", { submitThrough }));

    await waitFor(() =>
      expect(queries).toContainEqual({
        type: "shop:query:compose-prefill",
        payload: { subject: "Hello" },
      }),
    );
  });
});

describe("actionForm submitThrough is used for one submit", () => {
  test("a form that stays open after success writes to the screen handler on the next submit", async () => {
    const { opener, writes, view } = mount(undefined, { ...screen, resetOnSuccess: true });
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.submit(view.getByTestId("form"));
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => view.getByTestId("input-subject"));
    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[0]?.type).toBe("ai:write:execute-dialog-step");
    expect(writes[1]?.type).toBe("shop:write:compose");
  });
});

describe("actionForm aiAssist with a load.passPrefill handoff", () => {
  test("the aiAssist query carries the handoff values the load query got", async () => {
    const assistScreen: ActionFormScreenDefinition = {
      ...screen,
      load: { query: "shop:query:compose-prefill", singleton: true, passPrefill: true },
      layout: {
        sections: [
          {
            columns: 1,
            fields: [
              "subject",
              {
                field: "note",
                aiAssist: {
                  query: "shop:query:draft",
                  resultField: "message",
                  chips: [{ label: "Shorter", params: { style: "short" } }],
                },
              },
            ],
          },
        ],
      },
    };
    const { opener, queries, view } = mount(undefined, assistScreen);
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));

    fireEvent.click(await waitFor(() => view.getByText("Shorter")));

    await waitFor(() =>
      expect(queries).toContainEqual({
        type: "shop:query:draft",
        payload: { subject: "Hello", style: "short" },
      }),
    );
  });
});

describe("actionForm preview after a successful submit", () => {
  const previewScreen: ActionFormScreenDefinition = {
    ...screen,
    preview: { query: "shop:query:draft", facts: [{ field: "total", label: "shop.fact.total" }] },
  };
  const previewQueries = (queries: readonly Write[]): number =>
    queries.filter((query) => query.type === "shop:query:draft").length;
  const settle = (): Promise<void> =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  async function submitOnce(
    screenDef: ActionFormScreenDefinition,
    onDrawerSuccess?: () => void,
  ): Promise<{ readonly queries: Write[]; readonly writes: Write[] }> {
    const { opener, writes, queries, view } = mount(
      undefined,
      screenDef,
      { subject: "Hello" },
      onDrawerSuccess,
    );
    act(() => opener.offer("compose"));
    await waitFor(() => view.getByTestId("input-subject"));
    await waitFor(() => expect(previewQueries(queries)).toBe(1));
    fireEvent.submit(view.getByTestId("form"));
    await waitFor(() => expect(writes).toHaveLength(1));
    await settle();
    return { queries, writes };
  }

  test("a form that stays open asks the preview query again", async () => {
    const { opener, writes, queries, view } = mount(undefined, previewScreen);
    act(() => opener.offer("compose"));
    await waitFor(() => view.getByTestId("input-subject"));
    await waitFor(() => expect(previewQueries(queries)).toBe(1));

    fireEvent.submit(view.getByTestId("form"));

    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(previewQueries(queries)).toBe(2));
  });

  test("resetOnSuccess only remounts the preview and adds no reload on top", async () => {
    const { queries } = await submitOnce({ ...previewScreen, resetOnSuccess: true });
    // The form remount asks once; a reload request would make it three.
    expect(previewQueries(queries)).toBe(2);
  });

  test("a redirect does not reload the preview", async () => {
    const { queries } = await submitOnce({
      ...previewScreen,
      redirect: { screen: "detail", idFrom: "id" },
    });
    expect(previewQueries(queries)).toBe(1);
  });

  test("a drawer-hosted form closes through onSuccess and does not reload the preview", async () => {
    let closed = 0;
    const { queries } = await submitOnce(previewScreen, () => {
      closed += 1;
    });
    expect(closed).toBe(1);
    expect(previewQueries(queries)).toBe(1);
  });
});

describe("actionForm redirect with successMessage", () => {
  const withMessage: ActionFormScreenDefinition = {
    ...screen,
    successMessage: "shop.msg.sent",
    redirect: { screen: "detail", idFrom: "id", onlyWith: "id" },
  };

  async function submit(data: Record<string, unknown>): Promise<{
    readonly notices: ActionNotice[];
    readonly view: ReturnType<typeof render>;
  }> {
    const notices: ActionNotice[] = [];
    const { opener, view } = mount(
      () => ({ isSuccess: true, data }),
      withMessage,
      { subject: "Hello" },
      undefined,
      (notice) => notices.push(notice),
    );
    act(() => opener.offer("compose", { submitThrough }));
    await waitFor(() => view.getByTestId("input-subject"));
    fireEvent.submit(view.getByTestId("form"));
    return { notices, view };
  }

  test("a taken redirect toasts the translated message", async () => {
    const { notices } = await submit({ id: "rec-1" });
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "shop.msg.sent" }]));
  });

  test("a skipped onlyWith redirect keeps the success box and sends no notice", async () => {
    const { notices, view } = await submit({});
    await waitFor(() => expect(view.container.textContent).toContain("shop.msg.sent"));
    expect(notices).toEqual([]);
  });
});

describe("actionForm successMessage in a drawer", () => {
  const drawerMessage: ActionFormScreenDefinition = { ...screen, successMessage: "shop.msg.sent" };

  async function submitInDrawer(
    screenDef: ActionFormScreenDefinition,
    data: Record<string, unknown>,
    initialValues: Record<string, string> = { subject: "Hello" },
    answerQuery?: QueryAnswer,
  ): Promise<{ readonly notices: ActionNotice[]; readonly closed: () => number }> {
    const notices: ActionNotice[] = [];
    let closes = 0;
    const { opener, view } = mount(
      () => ({ isSuccess: true, data }),
      screenDef,
      initialValues,
      () => {
        closes += 1;
      },
      (notice) => notices.push(notice),
      answerQuery,
    );
    act(() => opener.offer("compose"));
    await waitFor(() => view.getByTestId("input-subject"));
    fireEvent.submit(view.getByTestId("form"));
    await waitFor(() => expect(closes).toBe(1));
    return { notices, closed: () => closes };
  }

  test("a drawer that closes without a redirect toasts the message", async () => {
    const { notices } = await submitInDrawer(drawerMessage, { id: "rec-1" });
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "shop.msg.sent" }]));
  });

  test("a drawer that closes into a redirect toasts the message exactly once", async () => {
    const { notices } = await submitInDrawer(
      { ...drawerMessage, redirect: { screen: "detail", idFrom: "id", onlyWith: "id" } },
      { id: "rec-1" },
    );
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "shop.msg.sent" }]));
  });

  test("a failing placeholder lookup still toasts the message", async () => {
    const withReference: ActionFormScreenDefinition = {
      ...drawerMessage,
      fields: { ...screen.fields, customer: { type: "reference", entity: "customer" } },
    };
    const { notices } = await submitInDrawer(
      withReference,
      { id: "rec-1" },
      { subject: "Hello", customer: "c1" },
      (type) => {
        if (type.includes("customer")) throw new Error("lookup failed");
        return { isSuccess: true, data: {} };
      },
    );
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "shop.msg.sent" }]));
  });
});

describe("actionForm preview after the success box", () => {
  const previewScreen: ActionFormScreenDefinition = {
    ...screen,
    successMessage: "shop.msg.sent",
    submitPrefilled: true,
    preview: {
      query: "shop:query:draft",
      facts: [{ field: "total", label: "shop.fact.total" }],
      bannerField: "banner",
      submitDisabledField: "blocked",
    },
  };
  // The submit itself makes the previewed offer unavailable, so only answers after it lock.
  function previewAnswers(isSubmitted: () => boolean): QueryAnswer {
    return () => ({
      isSuccess: true,
      data: { total: 1, banner: { tone: "warn", text: "Preview banner" }, blocked: isSubmitted() },
    });
  }

  test("the preview hides while the success box shows, the submit stays locked, and an edit brings the preview back", async () => {
    let submitted = false;
    const { opener, writes, view } = mount(
      undefined,
      previewScreen,
      { subject: "Hello" },
      undefined,
      undefined,
      previewAnswers(() => submitted),
    );
    act(() => opener.offer("compose"));
    await waitFor(() => view.getByTestId("input-subject"));
    await waitFor(() => expect(view.container.textContent).toContain("Preview banner"));
    const submitButton = (): HTMLButtonElement => {
      const button = view.container.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (button === null) throw new Error("no submit button");
      return button;
    };
    await waitFor(() => expect(submitButton().disabled).toBe(false));

    submitted = true;
    fireEvent.submit(view.getByTestId("form"));
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(view.container.textContent).toContain("shop.msg.sent"));
    await waitFor(() => expect(submitButton().disabled).toBe(true));
    expect(view.container.textContent).not.toContain("Preview banner");

    fireEvent.change(view.getByTestId("input-subject"), { target: { value: "Changed" } });
    await waitFor(() => expect(view.container.textContent).not.toContain("shop.msg.sent"));
    await waitFor(() => expect(view.container.textContent).toContain("Preview banner"));
  });
});
