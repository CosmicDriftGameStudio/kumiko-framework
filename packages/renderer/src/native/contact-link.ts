import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { Linking } from "react-native";
import { telHref } from "../headless/format/phone.ts";

const SINGLE_ADDRESS = /^[^\s@?#&]+@[^\s@?#&]+$/;
const OPENABLE_CONTACT = /^(?:tel:\+?\d+|mailto:[^\s?#&]+)$/;

/** The `tel:` target for a stored number: only digits and a leading "+" survive. */
export function phoneContactHref(value: unknown): string | undefined {
  return typeof value === "string" ? telHref(value) : undefined;
}

/** The `mailto:` target for a single plain address; anything with extra parts (`?cc=`, spaces) stays text. */
export function emailContactHref(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const address = value.trim();
  return SINGLE_ADDRESS.test(address) ? `mailto:${address}` : undefined;
}

/** The contact target of a text field the way the web reads it: `format: "email"` or `"phone"` on a text field. */
export function fieldContactHref(field: {
  readonly type: string;
  readonly format?: string | undefined;
  readonly value: unknown;
}): string | undefined {
  if (field.type !== "text") return undefined;
  if (field.format === "phone") return phoneContactHref(field.value);
  if (field.format === "email") return emailContactHref(field.value);
  return undefined;
}

/** The target of a value drawn with the `phone` format (list column or metric), also in the `native` branch of a renderer. */
export function formattedPhoneHref(renderer: unknown, value: unknown): string | undefined {
  for (const candidate of [propertyOf(renderer, "native"), renderer]) {
    if (propertyOf(candidate, "format") === "phone") return phoneContactHref(value);
  }
  return undefined;
}

/** Hands only `tel:` and `mailto:` addresses to the system; anything else is dropped. */
export function openContactLink(href: string): void {
  if (!OPENABLE_CONTACT.test(href)) return;
  Linking.openURL(href).catch(() => {});
}
