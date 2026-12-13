import type { useDispatcher } from "@cosmicdrift/kumiko-renderer";
import { UserHandlers, UserQueries } from "../../user/web/index.ts";

type OwnUser = { readonly id: string; readonly version: number; readonly locale?: string | null };

/** Stores `locale` as `user.locale` of the signed-in user. `onlyIfUnset` leaves an existing
 *  choice alone (used for the one-time initial save). */
export async function saveOwnLocale(
  dispatcher: ReturnType<typeof useDispatcher>,
  locale: string,
  options?: { readonly onlyIfUnset?: boolean },
): Promise<void> {
  const me = await dispatcher.query<OwnUser | null>(UserQueries.me, {});
  if (!me.isSuccess || me.data === null || me.data.locale === locale) return;
  if (options?.onlyIfUnset === true && me.data.locale) return;
  await dispatcher.write(UserHandlers.update, {
    id: me.data.id,
    version: me.data.version,
    changes: { locale },
  });
}
