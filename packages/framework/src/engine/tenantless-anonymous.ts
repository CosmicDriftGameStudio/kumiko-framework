export type TenantlessEntryKind = "write" | "query";

export type IsTenantlessAnonymousHandler = (
  kind: TenantlessEntryKind,
  handlerQn: string,
) => boolean;
