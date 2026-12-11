const IPV4_MAPPED_PREFIX = "::ffff:";
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** An IPv4 address that a dual-stack socket reported in its IPv6-mapped form, as people know it. */
export function readableIp(ip: string): string {
  const lower = ip.toLowerCase();
  if (!lower.startsWith(IPV4_MAPPED_PREFIX)) return ip;
  const tail = ip.slice(IPV4_MAPPED_PREFIX.length);
  return IPV4.test(tail) ? tail : ip;
}
