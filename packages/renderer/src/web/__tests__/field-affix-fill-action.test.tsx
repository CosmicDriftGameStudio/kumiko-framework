import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { DispatcherProvider, RenderEdit } from "../../index.ts";
import {
  createMockDispatcher,
  type MockQueryHandler,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const siteEntity = {
  fields: {
    baseDomain: { type: "text" },
    slug: { type: "text" },
    seats: { type: "number" },
    weight: { type: "number" },
  },
} as unknown as EntityDefinition;

const SCREEN: EntityEditScreenDefinition = {
  id: "demo:screen:site-edit",
  type: "entityEdit",
  entity: "site",
  layout: {
    sections: [
      {
        title: "Site",
        fields: [
          { field: "baseDomain", visible: false },
          {
            field: "slug",
            readOnly: true,
            prefix: "https://",
            suffix: { field: "baseDomain" },
            fillAction: {
              label: "Roll a name",
              query: "demo:query:suggest-slug",
              field: "suggestion",
              params: { pick: ["seats"] },
            },
          },
          { field: "seats", suffix: "seats" },
          {
            field: "weight",
            fillAction: {
              label: "Suggest weight",
              query: "demo:query:suggest-weight",
              field: "kg",
            },
          },
        ],
      },
    ],
  },
};

type QueryFn = MockQueryHandler;
type QueryResult = { isSuccess: true; data: unknown } | { isSuccess: false };

function queryReturning(result: QueryResult) {
  const calls: Array<readonly [string, unknown]> = [];
  const query = (async (type: string, payload: unknown) => {
    calls.push([type, payload]);
    return result.isSuccess
      ? result
      : { isSuccess: false, error: { code: "handler_failed", message: "boom", details: {} } };
  }) as unknown as QueryFn;
  return Object.assign(query, { calls });
}

function renderSite(options: {
  query: QueryFn;
  write?: MockWriteHandler;
  onDirtyChange?: (dirty: boolean) => void;
  disabled?: boolean;
}) {
  const dispatcher = createMockDispatcher({
    query: options.query,
    ...(options.write !== undefined && { write: options.write }),
  });
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <RenderEdit
        screen={SCREEN}
        entity={siteEntity}
        featureName="demo"
        initial={{ baseDomain: "example.org", slug: "", seats: 3 }}
        writeCommand="site:create"
        {...(options.onDirtyChange !== undefined && { onDirtyChange: options.onDirtyChange })}
        {...(options.disabled === true && { disabled: true })}
      />
    </DispatcherProvider>,
  );
}

function slugInput(): HTMLInputElement {
  const input = screen.getByTestId("field-slug").querySelector("input");
  if (!input) throw new Error("expected the slug input");
  return input;
}

describe("field prefix, suffix and fillAction", () => {
  test("renders a string prefix, a suffix read from another field and a string suffix", () => {
    renderSite({ query: queryReturning({ isSuccess: true, data: {} }) });

    expect(screen.getByTestId("input-prefix-slug").textContent).toBe("https://");
    expect(screen.getByTestId("input-suffix-slug").textContent).toBe("example.org");
    // A number field draws its suffix inside the field, right behind the number.
    expect(screen.queryByTestId("input-suffix-seats")).toBeNull();
    expect(screen.getByTestId("field-seats").textContent).toContain("seats");
    expect(screen.queryByTestId("input-prefix-seats")).toBeNull();
  });

  test("a suffix from another field renders nothing while that field is empty", () => {
    const dispatcher = createMockDispatcher();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <RenderEdit
          screen={SCREEN}
          entity={siteEntity}
          featureName="demo"
          initial={{ baseDomain: "", slug: "" }}
          writeCommand="site:create"
        />
      </DispatcherProvider>,
    );

    expect(screen.queryByTestId("input-suffix-slug")).toBeNull();
  });

  test("the fill button runs the query with the picked form values and fills a readOnly field", async () => {
    const query = queryReturning({ isSuccess: true, data: { suggestion: "quiet-fox" } });
    const onDirtyChange = mock((_dirty: boolean) => {});
    renderSite({ query, onDirtyChange });
    expect(slugInput().disabled).toBe(true);
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    await userEvent.setup().click(screen.getByTestId("field-fill-slug"));

    await waitFor(() => expect(slugInput().value).toBe("quiet-fox"));
    expect(query.calls[0]?.[0]).toBe("demo:query:suggest-slug");
    expect(query.calls[0]?.[1]).toEqual({ seats: 3 });
    await waitFor(() => expect(onDirtyChange).toHaveBeenCalledWith(true));
  });

  test("a value filled into a readOnly field is part of the submitted payload", async () => {
    const payloads: unknown[] = [];
    const write: MockWriteHandler = async (_type: string, payload: unknown) => {
      payloads.push(payload);
      return { isSuccess: true, data: { id: "1" } };
    };
    renderSite({
      query: queryReturning({ isSuccess: true, data: { suggestion: "quiet-fox" } }),
      write,
    });
    const user = userEvent.setup();

    await user.click(screen.getByTestId("field-fill-slug"));
    await waitFor(() => expect(slugInput().value).toBe("quiet-fox"));
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0]).toMatchObject({ slug: "quiet-fox" });
  });

  test("a failed query shows an error and leaves the value alone", async () => {
    renderSite({ query: queryReturning({ isSuccess: false }) });

    await userEvent.setup().click(screen.getByTestId("field-fill-slug"));

    await waitFor(() => screen.getByTestId("field-fill-error-slug"));
    expect(slugInput().value).toBe("");
  });

  test("a result that is not a string or number counts as a failed fill", async () => {
    renderSite({ query: queryReturning({ isSuccess: true, data: { suggestion: { a: 1 } } }) });

    await userEvent.setup().click(screen.getByTestId("field-fill-slug"));

    await waitFor(() => screen.getByTestId("field-fill-error-slug"));
    expect(slugInput().value).toBe("");
  });

  test("a numeric field accepts only a number from the query", async () => {
    const query = queryReturning({ isSuccess: true, data: { kg: "heavy" } });
    renderSite({ query });

    await userEvent.setup().click(screen.getByTestId("field-fill-weight"));

    await waitFor(() => screen.getByTestId("field-fill-error-weight"));
  });

  test("the button is inert while the query runs and a later success clears the error", async () => {
    let resolveQuery: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveQuery = resolve;
    });
    const query = (async () => pending) as unknown as QueryFn;
    renderSite({ query });
    const user = userEvent.setup();

    await user.click(screen.getByTestId("field-fill-slug"));
    await waitFor(() =>
      expect((screen.getByTestId("field-fill-slug") as HTMLButtonElement).disabled).toBe(true),
    );
    resolveQuery({ isSuccess: true, data: { suggestion: "calm-owl" } });

    await waitFor(() => expect(slugInput().value).toBe("calm-owl"));
    expect((screen.getByTestId("field-fill-slug") as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId("field-fill-error-slug")).toBeNull();
  });

  test("a locked form keeps the fill button visible but disabled", () => {
    renderSite({ query: queryReturning({ isSuccess: true, data: {} }), disabled: true });

    expect((screen.getByTestId("field-fill-slug") as HTMLButtonElement).disabled).toBe(true);
  });
});

const campaignEntity = {
  fields: {
    mode: { type: "text" },
    startsOn: { type: "date" },
    note: { type: "text" },
  },
} as unknown as EntityDefinition;

const CAMPAIGN_SCREEN: EntityEditScreenDefinition = {
  id: "demo:screen:campaign-edit",
  type: "entityEdit",
  entity: "campaign",
  layout: {
    sections: [
      {
        title: "Campaign",
        fields: [
          "mode",
          {
            field: "startsOn",
            fillAction: {
              label: "Suggest start",
              query: "demo:query:suggest-start",
              field: "date",
            },
          },
          {
            field: "note",
            fillAction: {
              label: "Suggest note",
              query: "demo:query:suggest-note",
              field: "text",
              visible: { field: "mode", eq: "advanced" },
            },
          },
        ],
      },
    ],
  },
};

function renderCampaign(query: QueryFn, write?: MockWriteHandler) {
  const dispatcher = createMockDispatcher({
    query,
    ...(write !== undefined && { write }),
  });
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <RenderEdit
        screen={CAMPAIGN_SCREEN}
        entity={campaignEntity}
        featureName="demo"
        initial={{ mode: "basic", startsOn: "", note: "" }}
        writeCommand="campaign:create"
      />
    </DispatcherProvider>,
  );
}

describe("fillAction on a date field and fillAction.visible", () => {
  test("the date input keeps a minimum width beside the button and the button wraps below it", () => {
    renderCampaign(queryReturning({ isSuccess: true, data: {} }));

    const addons = screen.getByTestId("field-startsOn").querySelector("[data-slot=input-addons]");
    expect(addons?.className).toContain("flex-wrap");
    const inputSlot = addons?.querySelector("input")?.closest("div[class*=flex-1]");
    expect(inputSlot?.className).toContain("min-w-44");
    expect(inputSlot?.className).not.toContain("min-w-0");
  });

  test("a date field shows the button and writes the ISO date from the query into the field", async () => {
    const payloads: unknown[] = [];
    const write: MockWriteHandler = async (_type: string, payload: unknown) => {
      payloads.push(payload);
      return { isSuccess: true, data: { id: "1" } };
    };
    renderCampaign(queryReturning({ isSuccess: true, data: { date: "2026-03-05" } }), write);
    const user = userEvent.setup();

    await user.click(screen.getByTestId("field-fill-startsOn"));
    await waitFor(() => {
      const input = screen.getByTestId("field-startsOn").querySelector("input");
      expect(input?.value).toContain("2026");
    });
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0]).toMatchObject({ startsOn: "2026-03-05" });
  });

  test.each([
    ["a non-ISO string", "05.03.2026"],
    ["a number", 20260305],
  ])("a date field counts %s as a failed fill", async (_name, value) => {
    renderCampaign(queryReturning({ isSuccess: true, data: { date: value } }));

    await userEvent.setup().click(screen.getByTestId("field-fill-startsOn"));

    await waitFor(() => screen.getByTestId("field-fill-error-startsOn"));
    expect(screen.getByTestId("field-startsOn").querySelector("input")?.value).toBe("");
  });

  test("the button is absent while visible is false and appears once the condition holds", async () => {
    renderCampaign(queryReturning({ isSuccess: true, data: {} }));
    const user = userEvent.setup();
    expect(screen.queryByTestId("field-fill-note")).toBeNull();
    expect(screen.getByTestId("field-note").querySelector("input")).not.toBeNull();

    const mode = screen.getByTestId("field-mode").querySelector("input");
    if (!mode) throw new Error("expected the mode input");
    await user.clear(mode);
    await user.type(mode, "advanced");

    await waitFor(() => screen.getByTestId("field-fill-note"));
  });
});

const voucherEntity = {
  fields: { code: { type: "text" } },
} as unknown as EntityDefinition;

const VOUCHER_SCREEN: EntityEditScreenDefinition = {
  id: "demo:screen:voucher-edit",
  type: "entityEdit",
  entity: "voucher",
  layout: {
    sections: [
      {
        title: "Voucher",
        fields: [
          {
            field: "code",
            fillAction: {
              label: "Suggest code",
              query: "demo:query:suggest-code",
              field: "code",
              facts: [{ field: "validUntil", label: "demo.fill.validUntil", type: "date" }],
            },
          },
        ],
      },
    ],
  },
};

function renderVoucher(query: QueryFn) {
  return render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <RenderEdit
        screen={VOUCHER_SCREEN}
        entity={voucherEntity}
        featureName="demo"
        initial={{ code: "" }}
        writeCommand="voucher:create"
      />
    </DispatcherProvider>,
  );
}

describe("fillAction error message and facts", () => {
  test("a failure with its own translatable message shows that text instead of the generic one", async () => {
    const query = (async () => ({
      isSuccess: false,
      error: {
        code: "unprocessable",
        httpStatus: 422,
        i18nKey: "errors.validation.invalid_format.date",
        message: "no suggestion",
      },
    })) as unknown as QueryFn;
    renderVoucher(query);

    await userEvent.setup().click(screen.getByTestId("field-fill-code"));

    const banner = await waitFor(() => screen.getByTestId("field-fill-error-code"));
    expect(banner.textContent).toContain("Invalid date, e.g. 2026-10-20.");
    expect(banner.textContent).not.toContain("Could not fetch a suggestion");
  });

  test("a failure without a known message keeps the generic text", async () => {
    renderVoucher(queryReturning({ isSuccess: false }));

    await userEvent.setup().click(screen.getByTestId("field-fill-code"));

    const banner = await waitFor(() => screen.getByTestId("field-fill-error-code"));
    expect(banner.textContent).toContain("Could not fetch a suggestion.");
  });

  test("facts appear under the field after a fill, date formatted, and vanish on a manual edit", async () => {
    renderVoucher(
      queryReturning({ isSuccess: true, data: { code: "SAVE10", validUntil: "2027-03-05" } }),
    );
    const user = userEvent.setup();
    expect(screen.queryByText("demo.fill.validUntil")).toBeNull();

    await user.click(screen.getByTestId("field-fill-code"));

    await waitFor(() => screen.getByText("demo.fill.validUntil"));
    const field = screen.getByTestId("field-code");
    expect(field.textContent).toContain("2027");
    expect(field.textContent).not.toContain("2027-03-05");
    // The facts grow only this cell, so its row has to align to the top.
    expect(field.querySelector("[data-appendix-below]")).not.toBeNull();

    const input = field.querySelector("input");
    if (!input) throw new Error("expected the code input");
    await user.type(input, "x");

    await waitFor(() => expect(screen.queryByText("demo.fill.validUntil")).toBeNull());
  });
});
