// Page arithmetic shared by the web and native pager; pages are one-based.
export function pagerRange({
  page,
  limit,
  total,
}: {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
}): {
  readonly totalPages: number;
  readonly safePage: number;
  readonly from: number;
  readonly to: number;
} {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const from = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const to = Math.min(safePage * limit, total);
  return { totalPages, safePage, from, to };
}
