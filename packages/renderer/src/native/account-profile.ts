import { useEffect, useMemo, useState } from "react";
import * as z from "zod";
import type { CurrentUser } from "../current-user.tsx";
import type { Dispatcher } from "../headless/dispatcher/types.ts";
import { identityOf, type NativeAppUser } from "./native-session.ts";

/** The query the web client asks for the signed-in user; apps without the user feature do not answer it. */
const CURRENT_USER_QUERY = "user:query:user:me";

const profileReply = z.object({
  email: z.string().optional(),
  displayName: z.string().optional(),
  effectiveTimeZone: z.string().optional(),
});

type AccountProfile = z.infer<typeof profileReply>;

async function fetchProfile(
  dispatcher: Dispatcher,
  signal: AbortSignal,
): Promise<AccountProfile | undefined> {
  try {
    const result = await dispatcher.query<unknown>(CURRENT_USER_QUERY, {}, { signal });
    if (!result.isSuccess) return undefined;
    const parsed = profileReply.safeParse(result.data);
    return parsed.success ? parsed.data : undefined;
  } catch {
    // A missing query or a failing network leaves the row on its fallback title.
    return undefined;
  }
}

/** Fills name and email of the signed-in user from the server; the user stays as it is while the answer is missing or fails. */
export function useAccountProfile(
  dispatcher: Dispatcher,
  user: NativeAppUser,
): { readonly user: NativeAppUser; readonly currentUser: CurrentUser | undefined } {
  const userId = user.id;
  // Keyed by user so a signed-in switch never shows the previous user's name while the new answer is pending.
  const [loaded, setLoaded] = useState<
    { readonly userId: string; readonly profile: AccountProfile | undefined } | undefined
  >(undefined);
  useEffect(() => {
    const controller = new AbortController();
    void fetchProfile(dispatcher, controller.signal).then((found) => {
      // skip: unmounted or superseded while the query was in flight
      if (!controller.signal.aborted) setLoaded({ userId, profile: found });
    });
    return () => controller.abort();
  }, [dispatcher, userId]);
  const profile = loaded?.userId === userId ? loaded.profile : undefined;
  return useMemo(() => {
    const merged: NativeAppUser = { ...user, ...identityOf(profile ?? {}) };
    const currentUser =
      merged.email !== undefined && merged.displayName !== undefined
        ? {
            id: user.id,
            email: merged.email,
            displayName: merged.displayName,
            ...(profile?.effectiveTimeZone !== undefined && {
              timeZone: profile.effectiveTimeZone,
            }),
          }
        : undefined;
    return { user: merged, currentUser };
  }, [user, profile]);
}
