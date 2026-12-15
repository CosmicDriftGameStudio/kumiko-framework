// A partly hidden address ("d***@a***.es") tells the owner which mailbox a new link went to
// without handing the whole address to whoever holds a dead link.
export function maskEmailAddress(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const lastDot = domain.lastIndexOf(".");
  const host = lastDot > 0 ? domain.slice(0, lastDot) : domain;
  const topLevel = lastDot > 0 ? domain.slice(lastDot) : "";
  const firstLocal = Array.from(local)[0];
  const firstHost = Array.from(host)[0];
  if (firstLocal === undefined || firstHost === undefined) return null;
  return `${firstLocal}***@${firstHost}***${topLevel}`;
}
