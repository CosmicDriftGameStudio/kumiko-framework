import {
  createBooleanField,
  createEntity,
  createEntityExecutor,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

export const GAME_SOCIAL_FEATURE = "game-social";
export const GAME_REPORT_ENTITY_NAME = "game-report";

export const GameReportVerdicts = {
  violation: "violation",
  noViolation: "no-violation",
  unproven: "unproven",
} as const;
export type GameReportVerdict = (typeof GameReportVerdicts)[keyof typeof GameReportVerdicts];

export const OPEN_REPORT = "open";

export const MAX_REPORT_SUBJECT_LENGTH = 100;
export const MAX_REPORT_EVIDENCE_LENGTH = 500;
export const MAX_REPORT_NOTE_LENGTH = 500;
/** Of the game's own data on a report, serialized as JSON. */
export const MAX_REPORT_EXTRA_LENGTH = 2000;
export const MAX_DECISION_REASON_LENGTH = 100;
export const MAX_REPORT_MARK_LENGTH = 40;

export const gameReportEntity = createEntity({
  name: GAME_REPORT_ENTITY_NAME,
  description:
    "A player's report about another player: who reported whom, when and why, the object it is about, and who decided on it with which outcome and note.",
  fields: {
    reporterId: createTextField({ required: true, personal: "ref" }),
    reportedId: createTextField({ required: true, personal: "ref" }),
    reason: createTextField({
      required: true,
      personal: false,
      reason: "fixed_report_ground",
    }),
    subjectKind: createTextField({
      maxLength: MAX_REPORT_SUBJECT_LENGTH,
      personal: false,
      reason: "report_subject_kind",
    }),
    subjectId: createTextField({
      maxLength: MAX_REPORT_SUBJECT_LENGTH,
      personal: false,
      reason: "report_subject_ref",
    }),
    evidence: createTextField({
      maxLength: MAX_REPORT_EVIDENCE_LENGTH,
      personal: { of: "reportedId" },
      find: "none",
    }),
    reportedAt: createTimestampField({ required: true }),
    outcome: createSelectField({
      options: [
        OPEN_REPORT,
        GameReportVerdicts.violation,
        GameReportVerdicts.noViolation,
        GameReportVerdicts.unproven,
      ],
      required: true,
    }),
    note: createTextField({
      maxLength: MAX_REPORT_NOTE_LENGTH,
      personal: { of: "reportedId" },
      find: "none",
    }),
    decisionReason: createTextField({
      maxLength: MAX_DECISION_REASON_LENGTH,
      personal: false,
      reason: "fixed_decision_ground",
    }),
    extra: createTextField({
      maxLength: MAX_REPORT_EXTRA_LENGTH,
      personal: { of: "reportedId" },
      find: "none",
    }),
    decidedBy: createTextField({ personal: "ref" }),
    decidedAt: createTimestampField(),
    mark: createTextField({
      maxLength: MAX_REPORT_MARK_LENGTH,
      personal: false,
      reason: "fixed_report_mark",
    }),
    imported: createBooleanField({ default: false }),
  },
  indexes: [
    { name: "game_report_outcome_idx", columns: ["tenantId", "outcome", "reportedAt"] },
    { name: "game_report_reporter_idx", columns: ["tenantId", "reporterId", "reportedAt"] },
    { name: "game_report_reported_idx", columns: ["tenantId", "reportedId", "reportedAt"] },
    { name: "game_report_decided_idx", columns: ["tenantId", "decidedAt"] },
    { name: "game_report_mark_idx", columns: ["tenantId", "mark", "outcome"] },
  ],
});

export const { executor: gameReportExecutor, table: gameReportTable } =
  createEntityExecutor(gameReportEntity);
