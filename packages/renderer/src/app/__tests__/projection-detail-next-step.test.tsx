import { describe, expect, test } from "bun:test";
import { screen } from "../../web/__tests__/test-utils.tsx";
import { DefaultDisclosure, DefaultRecordNextStep } from "../../web/primitives/record-detail.tsx";
import { detailScreen, showScreen } from "./_screen-stage.tsx";

const nextStep = {
  field: "task",
  dueField: "due",
  noteField: "note",
  contact: { fields: ["person", "role"], phoneField: "phone" },
};

async function open(record: Record<string, unknown>) {
  showScreen(detailScreen({ nextStep }), {
    entityId: "c-1",
    data: { id: "c-1", name: "Acme", ...record },
    primitives: { RecordNextStep: DefaultRecordNextStep },
  });
  await screen.findByTestId("form-body");
}

describe("projectionDetail nextStep", () => {
  test("shows the step, how overdue it is, and a dialable contact", async () => {
    await open({
      task: "Send the offer",
      due: "2000-01-01",
      person: "Maren Petersen",
      role: "Owner",
      phone: "+49 40 123-45",
    });
    const box = screen.getByRole("region", { name: "Next step" });
    expect(box.textContent).toContain("Next step");
    expect(box.textContent).toContain("Send the offer");
    expect(box.textContent).toContain("days overdue");
    expect(box.textContent).toContain("Maren Petersen, Owner");
    expect(box.querySelector("a")?.getAttribute("href")).toBe("tel:+494012345");
  });

  test("a missing value drops only itself", async () => {
    await open({ person: "Maren Petersen" });
    const box = screen.getByRole("region", { name: "Maren Petersen" });
    expect(box.textContent).toBe("Maren Petersen");
  });

  test("no values, no box", async () => {
    await open({});
    expect(screen.queryByRole("region", { name: "Next step" })).toBeNull();
  });
});

describe("collapsed fields section", () => {
  test("starts closed behind its title", async () => {
    showScreen(
      detailScreen({
        layout: { sections: [{ title: "All details", collapsed: true, fields: ["name"] }] },
      }),
      {
        entityId: "c-1",
        data: { id: "c-1", name: "Acme" },
        primitives: { Disclosure: DefaultDisclosure },
      },
    );
    const toggle = await screen.findByRole("button", { name: "All details" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.parentElement?.parentElement?.textContent?.split("All details")).toHaveLength(2);
  });
});
