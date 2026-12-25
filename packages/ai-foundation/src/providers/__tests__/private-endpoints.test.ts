import { afterEach, describe, expect, test } from "bun:test";
import { withAllowedPrivateEndpoints } from "../../testing.ts";
import { allowedPrivateOriginOf, parseAllowedPrivateEndpoints } from "../private-endpoints.ts";

describe("parseAllowedPrivateEndpoints", () => {
  test.each([
    ["http://10.0.0.5:11434", "http://10.0.0.5:11434"],
    ["https://192.168.1.20:8443", "https://192.168.1.20:8443"],
    ["http://172.16.0.1:80", "http://172.16.0.1"],
    ["http://100.64.0.9:9000", "http://100.64.0.9:9000"],
    ["http://127.0.0.1:11434", "http://127.0.0.1:11434"],
    ["http://[::1]:11434", "http://[::1]:11434"],
    ["http://[fd00::5]:11434", "http://[fd00::5]:11434"],
    ["https://llm.lan:8443", "https://llm.lan:8443"],
    ["https://llm.lan:443", "https://llm.lan"],
    ["  http://10.0.0.5:11434  ", "http://10.0.0.5:11434"],
    ["http://10.0.0.5:11434/", "http://10.0.0.5:11434"],
    ["HTTP://LLM.LAN:8443", "http://llm.lan:8443"],
  ])("accepts %s", (raw, origin) => {
    expect(parseAllowedPrivateEndpoints(raw)).toEqual({ origins: [origin], invalidPositions: [] });
  });

  test.each([
    ["no scheme", "10.0.0.5:11434"],
    ["no port", "http://10.0.0.5"],
    ["no port on a name", "https://llm.lan"],
    ["a path", "http://10.0.0.5:11434/v1"],
    ["a query", "http://10.0.0.5:11434?x=1"],
    ["a fragment", "http://10.0.0.5:11434#x"],
    ["credentials", "http://user:secret@10.0.0.5:11434"],
    ["a wildcard", "http://*.lan:8443"],
    ["a wildcard port", "http://10.0.0.5:*"],
    ["a public IPv4", "http://8.8.8.8:80"],
    ["the metadata address", "http://169.254.169.254:80"],
    ["the metadata address as decimal", "http://2852039166:80"],
    ["the metadata address mapped into IPv6", "http://[::ffff:169.254.169.254]:80"],
    ["the AWS metadata address over IPv6", "http://[fd00:ec2::254]:80"],
    ["the Alibaba metadata address", "http://100.100.100.200:80"],
    ["the Alibaba metadata address mapped into IPv6", "http://[::ffff:100.100.100.200]:80"],
    ["the unspecified address", "http://0.0.0.0:80"],
    ["link-local IPv6", "http://[fe80::1]:80"],
    ["multicast IPv6", "http://[ff02::1]:80"],
    ["a public IPv6", "http://[2606:4700::1111]:80"],
    ["another scheme", "ftp://10.0.0.5:21"],
    ["a port above 65535", "http://10.0.0.5:99999"],
    ["port 0", "http://10.0.0.5:0"],
    ["whitespace in the host", "http://llm .lan:8443"],
    ["a backslash", "http://llm.lan\\evil:8443"],
  ])("rejects %s", (_reason, raw) => {
    expect(parseAllowedPrivateEndpoints(raw)).toEqual({ origins: [], invalidPositions: [1] });
  });

  test("reports positions among the non-empty entries and keeps the valid ones", () => {
    expect(
      parseAllowedPrivateEndpoints(
        " http://10.0.0.5:11434 ,, http://8.8.8.8:80, https://llm.lan:8443,nope",
      ),
    ).toEqual({
      origins: ["http://10.0.0.5:11434", "https://llm.lan:8443"],
      invalidPositions: [2, 4],
    });
  });

  test("an unset or empty value allows nothing", () => {
    const none = { origins: [], invalidPositions: [] };
    expect(parseAllowedPrivateEndpoints(undefined)).toEqual(none);
    expect(parseAllowedPrivateEndpoints("")).toEqual(none);
    expect(parseAllowedPrivateEndpoints(" , ,")).toEqual(none);
  });
});

describe("allowedPrivateOriginOf", () => {
  let restore: () => void = () => {};
  afterEach(() => restore());

  test("returns only the matching origin", () => {
    restore = withAllowedPrivateEndpoints("http://10.0.0.5:11434,https://llm.lan:8443");
    expect(allowedPrivateOriginOf("https://llm.lan:8443/v1/chat")).toBe("https://llm.lan:8443");
  });

  test("returns nothing when the env is unset", () => {
    restore = withAllowedPrivateEndpoints(undefined);
    expect(allowedPrivateOriginOf("http://10.0.0.5:11434/v1")).toBeUndefined();
  });
});
