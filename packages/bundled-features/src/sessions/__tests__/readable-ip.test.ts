import { describe, expect, test } from "bun:test";
import { readableIp } from "../readable-ip.ts";

describe("readableIp", () => {
  test("drops the IPv6 mapping of an IPv4 address", () => {
    expect(readableIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
    expect(readableIp("::FFFF:10.0.2.2")).toBe("10.0.2.2");
  });

  test("leaves real IPv6 and plain IPv4 addresses alone", () => {
    expect(readableIp("2001:db8::1")).toBe("2001:db8::1");
    expect(readableIp("::ffff:abcd")).toBe("::ffff:abcd");
    expect(readableIp("192.0.2.7")).toBe("192.0.2.7");
  });
});
