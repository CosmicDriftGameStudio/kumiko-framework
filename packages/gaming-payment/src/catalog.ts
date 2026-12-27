// Pure data without imports: the server and the app both read it, so it must stay loadable on a phone.

export type CatalogProduct = {
  /** Set for an id that only one store sells: the app then asks only that store for it. */
  readonly platform?: "ios" | "android";
} & (
  | { readonly kind: "subscription" | "durable" }
  | {
      readonly kind: "consumable";
      /** One purchase may carry a quantity above 1. Off unless set. */
      readonly multiQuantity?: boolean;
    }
);

export type ProductKind = CatalogProduct["kind"];

/**
 * Keyed by the store's product id. Keep retired products listed: their purchases and refunds still
 * arrive.
 */
export type ProductCatalog = Readonly<Record<string, CatalogProduct>>;

export function defineProductCatalog<const Catalog extends ProductCatalog>(
  catalog: Catalog,
): Catalog {
  return catalog;
}

/** Undefined for unlisted ids, including names every object inherits. */
export function catalogProductOf(
  catalog: ProductCatalog,
  productId: string,
): CatalogProduct | undefined {
  return Object.hasOwn(catalog, productId) ? catalog[productId] : undefined;
}
