import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { BootWarning } from "../boot-validator/boot-warning.ts";
import { validateGdprStoragePersistence } from "../boot-validator/gdpr-storage.ts";
import { defineFeature } from "../define-feature.ts";

const S3_ENV = ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY", "S3_SECRET_KEY"] as const;

const fileProvider = (name: string) =>
  defineFeature(`file-provider-${name}`, (r) => {
    const build = async () => {
      throw new Error("the boot check only cares that a provider is mounted");
    };
    r.applyExtension({ name: "fileProvider", entity: name, build });
  });
const userDataRights = defineFeature("user-data-rights", () => {});

function warningsOf(...features: Parameters<typeof validateGdprStoragePersistence>[0]) {
  const warnings: BootWarning[] = [];
  validateGdprStoragePersistence(features, (warning) => warnings.push(warning));
  return warnings;
}

describe("validateGdprStoragePersistence", () => {
  let savedEnv: Array<readonly [string, string | undefined]>;

  beforeEach(() => {
    savedEnv = S3_ENV.map((key) => [key, process.env[key]] as const);
    for (const key of S3_ENV) delete process.env[key];
  });

  afterEach(() => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("user-data-rights without a durable file provider warns that exports get lost", () => {
    const ephemeral = {
      kind: "gdpr/ephemeral-store" as const,
      feature: "user-data-rights",
      message: expect.stringContaining("LOST on restart"),
    };
    expect(warningsOf(userDataRights, fileProvider("inmemory"))).toEqual([ephemeral]);
    expect(warningsOf(userDataRights)).toEqual([ephemeral]);
  });

  test("s3-env as the only store warns about the unset variables until they are set", () => {
    const boot = () => warningsOf(userDataRights, fileProvider("s3-env"));
    const unset = { kind: "gdpr/s3-env-unset" as const, feature: "user-data-rights" };
    expect(boot()).toEqual([{ ...unset, message: expect.stringContaining("S3_BUCKET") }]);
    expect(boot()).toEqual([{ ...unset, message: expect.stringContaining("s3-env") }]);
    for (const key of S3_ENV) process.env[key] = "x";
    expect(boot()).toEqual([]);
  });

  test.each([
    ["without user-data-rights", [fileProvider("inmemory")]],
    ["with s3", [userDataRights, fileProvider("s3")]],
    // The use-all-bundled shape mounts both.
    [
      "with s3 next to an unset s3-env",
      [userDataRights, fileProvider("s3"), fileProvider("s3-env")],
    ],
  ])("nothing is warned about %s", (_name, features) => {
    expect(warningsOf(...features)).toEqual([]);
  });
});
