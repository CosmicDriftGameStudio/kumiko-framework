// PUBLIC_API_PATHS is an allowlist: a missing entry stays behind auth. The classification still has
// to be total in both directions, or a route falls into a third state that nobody notices.

import { describe, expect, test } from "bun:test";
import {
  NON_PUBLIC_API_PATHS,
  PUBLIC_API_PATHS,
  Routes,
  SESSION_MINTING_PUBLIC_API_PATHS,
} from "../api-constants.ts";

const apiPathsOf = (routes: Record<string, string>) =>
  Object.values(routes).map((route) => `/api${route}`);
const isPublic = (path: string) => PUBLIC_API_PATHS.has(path);
const isNonPublic = (path: string) => NON_PUBLIC_API_PATHS.has(path);
const misclassified = (routes: Record<string, string>) =>
  apiPathsOf(routes).filter((path) => isPublic(path) === isNonPublic(path));

describe("classification of the API routes", () => {
  test("every route is public or non-public, never both", () => {
    expect(misclassified(Routes)).toEqual([]);
  });

  test("a route without classification is detected", () => {
    const routes = { ...Routes, newFeature: "/new-feature-without-classification" };

    expect(misclassified(routes)).toEqual(["/api/new-feature-without-classification"]);
  });

  test("every classified path is a real route", () => {
    const known = new Set(apiPathsOf(Routes));

    expect([...PUBLIC_API_PATHS].filter((path) => !known.has(path))).toEqual([]);
    expect([...NON_PUBLIC_API_PATHS].filter((path) => !known.has(path))).toEqual([]);
  });

  // A new public route has to be sorted into one of the two lists, so a route that answers with
  // a session cookie cannot ship without the Origin guard unnoticed. authSessionRenew answers
  // the token in the body to a native client and sets no cookie.
  test("every public path is session-minting or listed here as not", () => {
    const withoutSession = [
      Routes.authMfaPreauthEnableStart,
      Routes.authRequestLoginCode,
      Routes.authRequestLoginLink,
      Routes.authLoginLinkInfo,
      Routes.authPasskeyLoginOptions,
      Routes.authRequestPasswordReset,
      Routes.authResetPassword,
      Routes.authRequestEmailVerification,
      Routes.authVerifyEmail,
      Routes.authRequestAccountUnlock,
      Routes.authConfirmAccountUnlock,
      Routes.authSignupRequest,
      Routes.authSignupLinkInfo,
      Routes.authInviteInfo,
      Routes.authSessionRenew,
      Routes.health,
      Routes.healthReady,
      Routes.version,
      Routes.clientErrors,
    ].map((route) => `/api${route}`);

    expect([...SESSION_MINTING_PUBLIC_API_PATHS, ...withoutSession].sort()).toEqual(
      [...PUBLIC_API_PATHS].sort(),
    );
  });
});
