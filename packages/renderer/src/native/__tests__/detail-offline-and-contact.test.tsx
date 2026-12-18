import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactElement } from "react";
import type { Dispatcher, DispatcherError, QueryResult } from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  kumikoDefaultTranslations,
  type NavApi,
  NavProvider,
  PrimitivesProvider,
} from "../../index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import {
  cleanup,
  createMockDispatcher,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

await import("../test-setup/react-native-web-alias.ts");
const { Linking } = await import("react-native");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeProjectionDetail } = await import("../projection-detail.tsx");
const { StaleNoticeProvider } = await import("../stale-notice-provider.tsx");
const { detailEntriesOf } = await import("../list-row.tsx");
const { phoneContactHref, emailContactHref, openContactLink } = await import("../contact-link.ts");

afterEach(cleanup);

const NETWORK_ERROR: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};
const SERVER_ERROR: DispatcherError = {
  code: "boom",
  httpStatus: 500,
  i18nKey: "errors.internal",
  message: "boom",
};

const tenantScreen: ProjectionDetailScreenDefinition = {
  id: "tenant-detail",
  type: "projectionDetail",
  query: "files:query:tenant:detail",
  idParam: "id",
  header: { title: "name" },
  metrics: [
    { field: "office", label: "Office", format: { format: "phone" } },
    { field: "balance", label: "Balance", subField: "balanceNote" },
  ],
  layout: {
    sections: [
      {
        title: "Contact",
        fields: [
          { field: "mobile", format: "phone" },
          { field: "mail", format: "email" },
          { field: "tricky", format: "email" },
          { field: "note" },
        ],
      },
    ],
  },
  fieldLabels: { mobile: "Mobile", mail: "Email", tricky: "Other mail", note: "Note" },
};

const schema: FeatureSchema = {
  featureName: "files",
  entities: {},
  screens: [tenantScreen],
};

const RECORD = {
  id: "t-1",
  name: "Ada Lovelace",
  office: "+49 (30) 123-456",
  mobile: "0171 / 555 01",
  mail: "ada@example.com",
  tricky: "ada@example.com?cc=boss@example.com",
  note: "0171 555 01",
  balanceNote: "Reminder sent",
};

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

type Network = { answer: QueryResult<unknown>; readonly dispatcher: Dispatcher };

function networkAnswering(answer: QueryResult<unknown>): Network {
  const network: Network = {
    answer,
    dispatcher: createMockDispatcher({ query: async () => network.answer }),
  };
  return network;
}

function detailPage(network: Network, show: boolean): ReactElement {
  const { dispatcher } = network;
  return (
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <AppFeaturesProvider features={[schema]}>
        <NavProvider value={nav}>
          <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
            <StaleNoticeProvider>
              <PrimitivesProvider value={createNativePrimitives()}>
                {show ? (
                  <NativeProjectionDetail schema={schema} screen={tenantScreen} entityId="t-1" />
                ) : null}
              </PrimitivesProvider>
            </StaleNoticeProvider>
          </DispatcherProvider>
        </NavProvider>
      </AppFeaturesProvider>
    </LocaleProvider>
  );
}

describe("a native detail page with an old answer", () => {
  test("reopened without network it shows the old record with the time of the answer", async () => {
    const network = networkAnswering({ isSuccess: true, data: RECORD });
    const view = render(detailPage(network, true));
    await waitFor(() => screen.getByTestId("projection-detail-field-mobile"));

    view.rerender(detailPage(network, false));
    network.answer = { isSuccess: false, error: NETWORK_ERROR };
    view.rerender(detailPage(network, true));

    expect(screen.getByTestId("projection-detail-field-mail").textContent).toContain(
      "ada@example.com",
    );
    const line = await waitFor(() => screen.getByTestId("kumiko-screen-offline"));
    expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
    screen.getByTestId("kumiko-screen-retry");
  });

  test("another kind of error keeps its own message", async () => {
    const network = networkAnswering({ isSuccess: true, data: RECORD });
    const view = render(detailPage(network, true));
    await waitFor(() => screen.getByTestId("projection-detail-field-mobile"));

    view.rerender(detailPage(network, false));
    network.answer = { isSuccess: false, error: SERVER_ERROR };
    view.rerender(detailPage(network, true));

    await waitFor(() => screen.getByTestId("kumiko-screen-error"));
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
  });

  test("a refusal on reopening shows no old data", async () => {
    const network = networkAnswering({ isSuccess: true, data: RECORD });
    const view = render(detailPage(network, true));
    await waitFor(() => screen.getByTestId("projection-detail-field-mobile"));

    view.rerender(detailPage(network, false));
    network.answer = {
      isSuccess: false,
      error: { code: "forbidden", httpStatus: 403, i18nKey: "errors.forbidden", message: "no" },
    };
    view.rerender(detailPage(network, true));

    await waitFor(() => screen.getByTestId("kumiko-screen-error"));
    expect(screen.queryByTestId("projection-detail-field-mail")).toBeNull();
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
  });
});

describe("phone numbers and addresses on a native detail page", () => {
  test("a phone field, an email field and a phone metric open tel: and mailto:", async () => {
    const opened = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const network = networkAnswering({ isSuccess: true, data: RECORD });
    render(detailPage(network, true));
    await waitFor(() => screen.getByTestId("projection-detail-field-mobile"));

    const mobile = screen.getByTestId("projection-detail-field-mobile");
    expect(mobile.getAttribute("role")).toBe("link");
    expect(mobile.getAttribute("aria-label")).toBe("Mobile, 0171 / 555 01");
    fireEvent.click(mobile);
    fireEvent.click(screen.getByTestId("projection-detail-field-mail"));
    fireEvent.click(screen.getByTestId("projection-detail-metric-office"));

    expect(opened.mock.calls.map((call) => call[0])).toEqual([
      "tel:017155501",
      "mailto:ada@example.com",
      "tel:+4930123456",
    ]);
    opened.mockRestore();
  });

  test("a metric without a value shows its subline instead of a bare dash", async () => {
    const network = networkAnswering({ isSuccess: true, data: RECORD });
    render(detailPage(network, true));
    const metric = await waitFor(() => screen.getByTestId("projection-detail-metric-balance"));
    expect(metric.textContent).toContain("Reminder sent");
  });

  test("an address with extra parts and a field without a format stay plain text", async () => {
    const network = networkAnswering({ isSuccess: true, data: RECORD });
    render(detailPage(network, true));
    await waitFor(() => screen.getByTestId("projection-detail-field-mobile"));
    expect(screen.getByTestId("projection-detail-field-tricky").getAttribute("role")).toBeNull();
    expect(screen.getByTestId("projection-detail-field-note").getAttribute("role")).toBeNull();
  });
});

describe("contact targets", () => {
  test("a phone value is reduced to digits and a leading plus, nothing else survives", () => {
    expect(phoneContactHref("+49 (30) 123-456")).toBe("tel:+4930123456");
    expect(phoneContactHref("*#06#")).toBe("tel:06");
    expect(phoneContactHref("call me")).toBeUndefined();
    expect(phoneContactHref(1234)).toBeUndefined();
  });

  test("only a single plain address becomes mailto:", () => {
    expect(emailContactHref(" ada@example.com ")).toBe("mailto:ada@example.com");
    expect(emailContactHref("a@b.co?cc=x@y.z")).toBeUndefined();
    expect(emailContactHref("a b@c.de")).toBeUndefined();
    expect(emailContactHref("javascript:alert(1)")).toBeUndefined();
  });

  test("the system gets nothing but tel: and mailto:", () => {
    const opened = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    openContactLink("https://evil.example");
    openContactLink("javascript:alert(1)");
    openContactLink("tel:+4930123456?x=1");
    expect(opened).not.toHaveBeenCalled();
    openContactLink("tel:+4930123456");
    openContactLink("mailto:ada@example.com");
    expect(opened).toHaveBeenCalledTimes(2);
    opened.mockRestore();
  });

  test("a list column with the phone format dials on the page drawn from the row", () => {
    const columns: DataTableProps["columns"] = [
      { field: "name", label: "Name", type: "text", sortable: false },
      {
        field: "phone",
        label: "Phone",
        type: "text",
        sortable: false,
        renderer: { format: "phone" },
      },
      { field: "city", label: "City", type: "text", sortable: false },
    ];
    const row = { id: "r1", values: { name: "Ada", phone: "+49 30 99", city: "Berlin" } };
    const entries = detailEntriesOf({ columns }, row, "en-US", (key: string) => key, 0);
    expect(entries.find((entry) => entry.field === "phone")?.contactHref).toBe("tel:+493099");
    expect(entries.find((entry) => entry.field === "city")?.contactHref).toBeUndefined();
  });
});
