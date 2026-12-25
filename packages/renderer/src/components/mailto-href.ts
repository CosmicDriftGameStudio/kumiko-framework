// Mail programs cut long mailto links off; beyond this the body travels via the clipboard.
const MAX_MAILTO_LENGTH = 2000;
// One plain address: anything that could start a second recipient or header is rejected.
const SINGLE_ADDRESS = /^[^\s@?#&%,;:<>"]+@[^\s@?#&%,;:<>"]+$/;

export function buildMailto(
  to: string,
  subject: string,
  body: string,
): { readonly href: string; readonly bodyIncluded: boolean } | undefined {
  if (!SINGLE_ADDRESS.test(to)) return undefined;
  const address = encodeURIComponent(to).replace("%40", "@");
  const oneLineSubject = subject.replace(/[\r\n]+/g, " ");
  const head = `mailto:${address}?subject=${encodeURIComponent(oneLineSubject)}`;
  const href = `${head}&body=${encodeURIComponent(body.replace(/\r\n?|\n/g, "\r\n"))}`;
  return href.length <= MAX_MAILTO_LENGTH
    ? { href, bodyIncluded: true }
    : { href: head, bodyIncluded: false };
}
