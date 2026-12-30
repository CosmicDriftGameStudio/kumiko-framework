import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createAuthMfaFeature } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { createAuthPasskeyFeature } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";

export const loginFeatures = [
  createAuthEmailPasswordFeature({
    loginMethods: ["password", "code"],
    loginCode: { appUrl: "https://app.example.eu/login" }, // optional: link next to the code
  }),
  createAuthMfaFeature({ issuer: "Example", factors: ["totp", "email"] }),
  createAuthPasskeyFeature({
    rpId: "app.example.eu",
    rpName: "Example",
    origins: ["https://app.example.eu"],
  }),
];
