import { describe, expect, test } from "bun:test";
import { fieldTextKey, resolveFieldText } from "../field-text.ts";

const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
  `${key}|${JSON.stringify(params ?? {})}`;

describe("resolveFieldText", () => {
  test("a plain key is translated as is and counts as complete", () => {
    expect(resolveFieldText("a.key", {}, translate)).toEqual({
      text: "a.key|{}",
      complete: true,
    });
  });

  test("params are filled from form values, hidden fields included", () => {
    const ref = { key: "a.key", params: { amount: "price", who: "buyer" } };
    expect(resolveFieldText(ref, { price: 15000, buyer: "Acme" }, translate)).toEqual({
      text: 'a.key|{"amount":"15000","who":"Acme"}',
      complete: true,
    });
  });

  test("an empty or missing param value makes the text incomplete", () => {
    const ref = { key: "a.key", params: { amount: "price" } };
    expect(resolveFieldText(ref, { price: "" }, translate).complete).toBe(false);
    expect(resolveFieldText(ref, {}, translate).complete).toBe(false);
  });
});

describe("resolveFieldText byField", () => {
  const ref = {
    byField: "kind",
    keys: { domain: "a.domainHost", egress: "a.egressHost" },
    otherwise: "a.host",
  };

  test("an inherited property name such as constructor falls back to otherwise", () => {
    expect(resolveFieldText(ref, { kind: "constructor" }, translate).text).toBe("a.host|{}");
  });

  test("picks the key by the value of the named field", () => {
    expect(resolveFieldText(ref, { kind: "domain" }, translate)).toEqual({
      text: "a.domainHost|{}",
      complete: true,
    });
    expect(resolveFieldText(ref, { kind: "egress" }, translate).text).toBe("a.egressHost|{}");
  });

  test("an unlisted, empty or missing value falls back to otherwise", () => {
    expect(resolveFieldText(ref, { kind: "other" }, translate).text).toBe("a.host|{}");
    expect(resolveFieldText(ref, { kind: null }, translate).text).toBe("a.host|{}");
    expect(resolveFieldText(ref, {}, translate)).toEqual({ text: "a.host|{}", complete: true });
  });
});

describe("fieldTextKey", () => {
  test("a byField ref yields otherwise", () => {
    expect(fieldTextKey({ byField: "kind", keys: { a: "x" }, otherwise: "y" })).toBe("y");
  });
});
