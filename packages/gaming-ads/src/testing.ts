// Test seam for apps: signs AdMob SSV callbacks with a throwaway ECDSA P-256 key, like Google does,
// and serves the matching verifier-keys document through `fetchVerifierKeys`.

import { generateKeyPairSync, sign } from "node:crypto";
import { DEFAULT_SSV_CALLBACK_PATH } from "./constants.ts";
import type { VerifierKeysFetcher } from "./options.ts";

export type AdmobTestSigner = {
  readonly fetchVerifierKeys: VerifierKeysFetcher;
  /** A callback URL whose query is signed over `params` in the given order. */
  readonly signedCallbackUrl: (params: Readonly<Record<string, string>>, path?: string) => string;
};

export function createAdmobTestSigner(keyId = 1): AdmobTestSigner {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    fetchVerifierKeys: async () => ({ keys: [{ keyId, pem, base64: "" }] }),
    signedCallbackUrl: (params, path = DEFAULT_SSV_CALLBACK_PATH) => {
      const query = Object.entries(params)
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join("&");
      const signature = sign("sha256", Buffer.from(decodeURIComponent(query)), {
        key: privateKey,
        dsaEncoding: "der",
      }).toString("base64url");
      return `http://localhost${path}?${query}&signature=${signature}&key_id=${keyId}`;
    },
  };
}
