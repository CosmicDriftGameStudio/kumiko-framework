import { describe, expect, test } from "bun:test";
import { createAdmobSsvVerifier } from "../admob-ssv.ts";
import { createAdmobTestSigner } from "../testing.ts";

const params = {
  ad_network: "5450213213286189855",
  ad_unit: "1234567890",
  custom_data: "tenant:claim with spaces",
  reward_amount: "1",
  timestamp: "1780000000000",
  transaction_id: "tx-1",
  user_id: "user-1",
};

function verifierFor(signer: ReturnType<typeof createAdmobTestSigner>) {
  return createAdmobSsvVerifier({
    keysUrl: "https://keys.invalid/verifier-keys.json",
    fetchVerifierKeys: signer.fetchVerifierKeys,
  });
}

describe("createAdmobSsvVerifier", () => {
  test("accepts a query signed with the published key, percent-encoding included", async () => {
    const signer = createAdmobTestSigner();

    const result = await verifierFor(signer).verifyRequest(signer.signedCallbackUrl(params));

    expect(result.verdict).toBe("valid");
    expect(result).toMatchObject({
      signedContent: expect.stringContaining("custom_data=tenant:claim with spaces"),
    });
  });

  test("rejects a changed parameter, a foreign key and a missing or misplaced signature", async () => {
    const signer = createAdmobTestSigner();
    const verifier = verifierFor(signer);
    const signed = signer.signedCallbackUrl(params);

    const verdictOf = async (url: string) => (await verifier.verifyRequest(url)).verdict;

    expect(await verdictOf(signed.replace("tx-1", "tx-2"))).toBe("invalid");
    expect(await verdictOf(createAdmobTestSigner().signedCallbackUrl(params))).toBe("invalid");
    expect(await verdictOf("http://localhost/ssv/admob")).toBe("invalid");
    expect(await verdictOf("http://localhost/ssv/admob?user_id=1")).toBe("invalid");
    expect(await verdictOf(signed.replace("&key_id=1", "&extra=1&key_id=1"))).toBe("invalid");
    expect(await verdictOf(signed.replace("&key_id=1", "&key_id=9"))).toBe("invalid");
  });

  test("answers keys_unavailable while no key list can be loaded", async () => {
    const verifier = createAdmobSsvVerifier({
      keysUrl: "https://keys.invalid/verifier-keys.json",
      fetchVerifierKeys: async () => {
        throw new Error("offline");
      },
    });

    const result = await verifier.verifyRequest(createAdmobTestSigner().signedCallbackUrl(params));

    expect(result.verdict).toBe("keys_unavailable");
  });

  test("a fetcher that throws synchronously does not wedge later refreshes", async () => {
    const signer = createAdmobTestSigner();
    let calls = 0;
    const verifier = createAdmobSsvVerifier({
      keysUrl: "https://keys.invalid/verifier-keys.json",
      fetchVerifierKeys: () => {
        calls += 1;
        if (calls === 1) throw new Error("sync failure");
        return signer.fetchVerifierKeys();
      },
    });
    const url = signer.signedCallbackUrl(params);
    const realNow = Date.now;
    const start = realNow();
    try {
      expect((await verifier.verifyRequest(url)).verdict).toBe("keys_unavailable");
      // past the refetch back-off
      Date.now = () => start + 61_000;
      expect((await verifier.verifyRequest(url)).verdict).toBe("valid");
    } finally {
      Date.now = realNow;
    }
  });

  test("downloads the key list once and serves it from the cache", async () => {
    const signer = createAdmobTestSigner();
    let downloads = 0;
    const verifier = createAdmobSsvVerifier({
      keysUrl: "https://keys.invalid/verifier-keys.json",
      fetchVerifierKeys: async () => {
        downloads += 1;
        return signer.fetchVerifierKeys();
      },
    });

    await verifier.verifyRequest(signer.signedCallbackUrl(params));
    await verifier.verifyRequest(signer.signedCallbackUrl({ ...params, transaction_id: "tx-2" }));

    expect(downloads).toBe(1);
  });
});
