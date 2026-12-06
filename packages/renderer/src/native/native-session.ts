export type NativeAppUser = {
  readonly id: string;
  readonly roles: readonly string[];
};

export type NativeSession = { readonly token: string; readonly user: NativeAppUser };
