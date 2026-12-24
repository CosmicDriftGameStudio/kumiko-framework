import type { OAuthAccessTokenManager } from "../index.ts";

/** Resolves once `count` callers have asked for the tokens of `accountId`. */
export function callersOf(accountId: string, count: number) {
  const { promise: allArrived, resolve } = Promise.withResolvers<void>();
  let arrived = 0;
  const arrive = (id: string) => {
    if (id === accountId) arrived += 1;
    if (arrived === count) resolve();
  };
  const announced = (manager: OAuthAccessTokenManager): OAuthAccessTokenManager => ({
    ...manager,
    getAccessToken: (account, plugin) => {
      arrive(account.id);
      return manager.getAccessToken(account, plugin);
    },
    storeRefreshToken: (account, refreshToken) => {
      arrive(account.id);
      return manager.storeRefreshToken(account, refreshToken);
    },
  });
  return { allArrived, announced };
}
