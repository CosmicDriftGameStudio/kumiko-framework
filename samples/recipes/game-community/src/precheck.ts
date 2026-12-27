import { GameReportVerdicts, type ReportFiledHandler } from "@cosmicdrift/kumiko-gaming/social";

export const REPORT_MARKS = ["looks-fine", "needs-staff"] as const;

// Replace with your own check of what was reported.
const isClearViolation = (evidence: string | null) =>
  evidence !== null && /free\s*coins/i.test(evidence);

// No `social` from feature.ts here: it imports this file, the way back would be a cycle.
export const precheckReport: ReportFiledHandler<never, (typeof REPORT_MARKS)[number]> = async (
  report,
  reports,
  ctx,
) => {
  await reports.setReportMark(ctx, report.id, report.evidence ? "needs-staff" : "looks-fine");

  const open = await reports.listReports(ctx, { outcome: "open", reportedId: report.reportedId });
  // Only when nothing is left for the staff to judge, including reports beyond the first page.
  const isClearCase =
    open.nextCursor === null &&
    open.reports.length > 0 &&
    open.reports.every((one) => isClearViolation(one.evidence));
  if (isClearCase) {
    await reports.decideAllAbout(ctx, report.reportedId, {
      verdict: GameReportVerdicts.violation,
      reportIds: open.reports.map((one) => one.id),
    });
  }
};
