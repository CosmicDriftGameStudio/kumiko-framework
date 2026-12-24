// The picker (combobox) of a form field, found and used by the field name.

import { expect } from "bun:test";
import { click, screen, waitFor } from "./test-utils.tsx";

export const picker = (field: string) => screen.getByTestId(`combobox-kumiko-edit-${field}`);

/** Waits until the picker of `field` shows `text` as its value. */
export const pickerShows = (field: string, text: string) =>
  waitFor(() => expect(picker(field).textContent).toContain(text));

export const pickerEnabled = (field: string) =>
  waitFor(() => expect(picker(field).hasAttribute("disabled")).toBe(false));

export async function pick(field: string, option: string): Promise<void> {
  await click(picker(field));
  await click(await screen.findByText(option));
}
