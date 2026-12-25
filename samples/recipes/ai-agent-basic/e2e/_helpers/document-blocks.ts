// @runtime test

/** What the template resolver's document-blocks query answers for one template. */
export type BlocksSnapshot = {
  readonly base: { readonly scope: string; readonly version: number };
  readonly blocks: readonly { readonly id: string; readonly type: string }[];
};
