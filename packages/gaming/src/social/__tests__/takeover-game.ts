import {
  createEntity,
  createEntityExecutor,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createGameSocial, type ReportFiledHandler } from "../game-social.ts";

export const filed: string[] = [];
export const reportFiled: {
  also?: ReportFiledHandler<never, "looks-fine" | "needs-staff">;
} = {};
export const social = createGameSocial({
  isPlayer: async () => true,
  reportReasons: ["name", "insult"],
  reportMarks: ["looks-fine", "needs-staff"],
  maxFriends: "unlimited",
  maxOpenRequests: "unlimited",
  keepDecidedDays: "unlimited",
  onReportFiled: async (report, reports, ctx) => {
    filed.push((await reports.reportById(ctx, report.id))?.id ?? "missing");
    await reportFiled.also?.(report, reports, ctx);
  },
});

// Stands for the event-sourced entity a game kept its reports in before.
export const formerEntity = createEntity({
  name: "former-report",
  fields: { title: createTextField({ personal: false, reason: "test_data" }) },
});
export const { executor: formerReports } = createEntityExecutor(formerEntity);
export const formerFeature = defineFeature("test-former-reports", (r) => {
  r.entity(formerEntity);
});
