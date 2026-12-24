// configEdit preview card: live from the form values, empty lines drop out.
import { expect, test } from "bun:test";
import { configScreen, showConfig } from "./_config-edit-stage.tsx";
import { screen, typeInto } from "./test-utils.tsx";

const text = { type: "text" } as const;
const letterhead = configScreen(
  { name: text, city: text, phone: text, email: text, iban: text },
  {
    fieldLabels: { iban: "IBAN" },
    preview: {
      title: "Letterhead preview",
      emptyHint: "Nothing to show yet",
      head: [
        { fields: ["name"], emphasis: "strong" },
        { fields: ["city"] },
        { fields: ["phone", "email"] },
      ],
      foot: [{ fields: ["iban"], labeled: true }],
    },
  },
);
const card = () => screen.getByTestId("config-edit-preview").textContent;
const iban = "DE89 3704 0044 0532 0130 00";

test("shows stored values, joins those of a line, drops empty lines", async () => {
  await showConfig(letterhead, { stored: { name: "Acme", phone: "0123", email: "a@acme.de" } });
  expect(card()).toContain("Letterhead preview");
  expect(card()).toContain("Acme");
  expect(card()).toContain("0123 · a@acme.de");
  expect(card()).not.toContain("IBAN");
  expect(screen.queryByTestId("config-edit-preview-empty")).toBeNull();
});

test("every row is its own block, the footer sits apart from the head", async () => {
  const city = "Main St 1\n04107 Leipzig";
  await showConfig(letterhead, { stored: { name: "Acme", city, phone: "0123", iban } });
  const lines = ["Acme", "Main St 1", "04107 Leipzig", "0123", `IBAN ${iban}`];
  const rows = lines.map((line) => screen.getByText(line).parentElement);
  expect(rows.map((row) => row?.textContent)).toEqual(lines);
  expect(new Set(rows).size).toBe(rows.length);
  const [, street, , phone, foot] = rows.map((row) => row?.parentElement ?? null);
  expect(street).toBe(phone ?? null);
  expect(foot).not.toBe(phone ?? null);
});

test("follows unsaved input, an entirely empty form shows the hint", async () => {
  await showConfig(letterhead);
  expect(screen.getByTestId("config-edit-preview-empty").textContent).toBe("Nothing to show yet");
  typeInto("iban", iban);
  expect(card()).toContain(`IBAN ${iban}`);
  expect(screen.queryByTestId("config-edit-preview-empty")).toBeNull();
});
