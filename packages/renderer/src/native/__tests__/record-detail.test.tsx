import { afterEach, describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

await import("../test-setup/react-native-web-alias.ts");
const { Text } = await import("react-native");
const { NativeDisclosure, NativeHistoryList, NativeRecordNextStep } = await import(
  "../record-detail.tsx"
);

afterEach(cleanup);

describe("record detail blocks native", () => {
  test("the number in the next-step box is a link to tap", () => {
    render(
      <NativeRecordNextStep
        next={{ title: "Next step", headline: "Call back" }}
        contact={{ title: "Maren Petersen", phone: "+49 40 1234" }}
      />,
    );
    screen.getByText("Call back");
    screen.getByRole("link", { name: "+49 40 1234" });
  });

  test("a phone field without any digit is plain text, not a link", () => {
    render(<NativeRecordNextStep contact={{ phone: "on request" }} />);
    screen.getByText("on request");
    expect(screen.queryByRole("link")).toBeNull();
  });

  test("a long entry unfolds and folds again, a short one has no toggle", async () => {
    const user = userEvent.setup();
    render(
      <NativeHistoryList
        items={[
          { id: "a", title: "Call", text: "word ".repeat(100) },
          { id: "b", title: "Mail", text: "short" },
        ]}
        moreLabel="Show more"
        lessLabel="Show less"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await user.click(screen.getByRole("button", { name: "Show less" }));
    screen.getByRole("button", { name: "Show more" });
  });

  test("a section opens on tap and keeps its content mounted while closed", async () => {
    const user = userEvent.setup();
    render(
      <NativeDisclosure title="All details">
        <Text>inside</Text>
      </NativeDisclosure>,
    );
    const header = screen.getByRole("button", { name: /All details/ });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    screen.getByText("inside");
    await user.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
  });
});
