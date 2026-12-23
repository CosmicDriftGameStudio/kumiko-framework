import { readStaticAppConfig } from "@cosmicdrift/kumiko-guards/repo-manifest/app-ports";

/** `ports.e2e` of the app's kumiko.config.ts, for `playwright.config.ts`. Read statically: importing the
 *  config executes every feature of the app, and each Playwright process loads its config again. */
export function readAppE2ePort(appRoot: string = process.cwd()): number {
  const config = readStaticAppConfig(appRoot);
  if (config.kind === "defined") return config.ports.e2e;
  const problem = config.kind === "invalid" ? config.message : `config is ${config.kind}`;
  throw new Error(`kumiko.config.ts in ${appRoot} declares no readable ports.e2e: ${problem}`);
}
