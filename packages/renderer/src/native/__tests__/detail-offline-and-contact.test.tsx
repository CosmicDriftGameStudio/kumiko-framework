import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { DispatcherError } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { fireEvent, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import {
  FORBIDDEN_ERROR,
  NETWORK_ERROR,
  networkAnswering,
  renderNative,
  SERVER_ERROR,
} from "./native-test-utils.tsx";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 20 });

const { Linking } = await import("react-native");
const { NativeProjectionDetail } = await import("../projection-detail.tsx");
const { phoneContactHref, emailContactHref, openContactLink } = await import("../contact-link.ts");

afterEach(() => mock.restore());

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
const schema: FeatureSchema = { featureName: "files", entities: {}, screens: [tenantScreen] };

const field = (name: string) => screen.getByTestId(`projection-detail-field-${name}`);

/** Resolves once the record of a tenant is on the page. */
async function openTenant() {
  const network = networkAnswering({
    id: "t-1",
    name: "Ada Lovelace",
    office: "+49 (30) 123-456",
    mobile: "0171 / 555 01",
    mail: "ada@example.com",
    tricky: "ada@example.com?cc=boss@example.com",
    note: "0171 555 01",
    balanceNote: "Reminder sent",
  });
  const page = <NativeProjectionDetail schema={schema} screen={tenantScreen} entityId="t-1" />;
  const { update } = renderNative(page, {
    dispatcher: network.dispatcher,
    retainedAnswers: 5,
    nativePrimitives: true,
    appFeatures: [schema],
    nav: {},
  });
  await screen.findByTestId("projection-detail-field-mobile");
  const reopenFailing = (error: DispatcherError) => {
    update(null);
    network.fail(error);
    update(page);
  };
  return { reopenFailing };
}

describe("a native detail page with an old answer", () => {
  test("reopened without network it shows the old record with the time of the answer", async () => {
    const { reopenFailing } = await openTenant();
    reopenFailing(NETWORK_ERROR);
    expect(field("mail").textContent).toContain("ada@example.com");
    const line = await screen.findByTestId("kumiko-screen-offline");
    expect(line.textContent).toMatch(/No connection, as of \d{2}:\d{2}/);
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
    screen.getByTestId("kumiko-screen-retry");
  });

  test("another kind of error keeps its own message", async () => {
    const { reopenFailing } = await openTenant();
    reopenFailing(SERVER_ERROR);
    await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("kumiko-screen-offline")).toBeNull();
  });

  test("a refusal on reopening shows no old data", async () => {
    const { reopenFailing } = await openTenant();
    reopenFailing(FORBIDDEN_ERROR);
    await screen.findByTestId("kumiko-screen-error");
    expect(screen.queryByTestId("projection-detail-field-mail")).toBeNull();
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
  });
});

describe("contact data", () => {
  test("a phone field, an email field and a phone metric open tel: and mailto:", async () => {
    const opened = spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await openTenant();
    expect(field("mobile").getAttribute("role")).toBe("link");
    expect(field("mobile").getAttribute("aria-label")).toBe("Mobile, 0171 / 555 01");
    fireEvent.click(field("mobile"));
    fireEvent.click(field("mail"));
    fireEvent.click(screen.getByTestId("projection-detail-metric-office"));
    expect(opened.mock.calls).toEqual([
      ["tel:017155501"],
      ["mailto:ada@example.com"],
      ["tel:+4930123456"],
    ]);
  });

  test("an address with extra parts and a field without a format stay plain text", async () => {
    await openTenant();
    expect(field("tricky").getAttribute("role")).toBeNull();
    expect(field("note").getAttribute("role")).toBeNull();
    // A metric without a value shows its subline instead of a bare dash.
    const balance = screen.getByTestId("projection-detail-metric-balance");
    expect(balance.textContent).toContain("Reminder sent");
  });

  test.each<[unknown, string | undefined]>([
    ["+49 (30) 123-456", "tel:+4930123456"],
    ["*#06#", "tel:06"],
    ["call me", undefined],
    [1234, undefined],
  ])("the phone value %p is reduced to digits and a leading plus: %p", (value, href) => {
    expect(phoneContactHref(value)).toBe(href);
  });

  test.each<[string, string | undefined]>([
    [" ada@example.com ", "mailto:ada@example.com"],
    ["a@b.co?cc=x@y.z", undefined],
    ["a b@c.de", undefined],
    ["javascript:alert(1)", undefined],
  ])("only a single plain address becomes mailto: (%p)", (value, href) => {
    expect(emailContactHref(value)).toBe(href);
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
  });
});
