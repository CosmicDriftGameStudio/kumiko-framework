import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  createAuthMfaFeature,
  mfaStatusCheckerFromFeature,
  mfaVerifierFromFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { createAuthPasskeyFeature } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";

const secondFactor = createAuthMfaFeature({ issuer: "Example", factors: ["totp"] });

export const loginFeatures = [
  // #region methods
  createAuthEmailPasswordFeature({
    loginMethods: ["password", "code"],
    loginCode: { appUrl: "https://app.example.eu/login" }, // optional: link next to the code
    mfaStatusChecker: mfaStatusCheckerFromFeature(secondFactor), // asks for the second factor at login
  }),
  // #endregion methods
  secondFactor,
  // #region passkey
  createAuthPasskeyFeature({
    rpId: "app.example.eu",
    rpName: "Example",
    origins: ["https://app.example.eu"],
    mfaVerifier: mfaVerifierFromFeature(secondFactor), // and before a passkey is added
  }),
  // #endregion passkey
];
