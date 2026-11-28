// Server + client i18n for user-data-rights (operator screens + nav). Pure
// data, importable from the web bundle (web/default-translations.ts derives the client keys).
type LocalizedString = { readonly en: string };

export const USER_DATA_RIGHTS_I18N: Readonly<Record<string, LocalizedString>> = {
  "user-data-rights:feature.label": { en: "Privacy" },
  "user-data-rights:notify.export-ready.label": { en: "Data export ready" },
  "user-data-rights:notify.export-failed.label": { en: "Data export failed" },
  "user-data-rights:notify.deletion-requested.label": { en: "Deletion requested" },
  "user-data-rights:notify.deletion-executed.label": { en: "Deletion completed" },
  "user-data-rights:nav.exportJobs": { en: "GDPR exports" },
  "screen:export-job-list.title": { en: "GDPR exports" },
  "screen:export-job-detail.title": { en: "Export job" },
  "screen:download-attempt-list.title": { en: "Download attempts" },
  "screen:privacy-center.title": { en: "Privacy" },
  "userDataRights.privacyCenter.subtitle": {
    en: "Download a copy of your data (Art. 20), restrict processing of your account (Art. 18) or delete it (Art. 17).",
  },
  "userDataRights.privacyCenter.subtitleWithoutDeletion": {
    en: "Download a copy of your data (Art. 20) or restrict processing of your account (Art. 18).",
  },
  "userDataRights.members.delete.confirm": {
    en: "The account will be deleted after the grace period. The person gets an email and can cancel the deletion until then. If they are also a member of another company this is not possible; remove them from the team instead.",
  },
  "userDataRights.members.delete.confirmLabel": {
    en: "Start deletion",
  },
  "userDataRights.members.delete.label": {
    en: "Delete account",
  },
  "userDataRights.members.errors.memberOfOtherTenants": {
    en: "This person is also a member of another company, so the account cannot be deleted. Remove them from the team instead.",
  },
  "userDataRights.members.errors.notRestricted": {
    en: "This account is not restricted.",
  },
  "userDataRights.members.errors.restrictedMember": {
    en: "This account is restricted. Lift the restriction first, then you can delete it.",
  },
  "userDataRights.members.export.confirm": {
    en: "The person gets an email with a download link to all data the app has stored about them. You do not see the data yourself.",
  },
  "userDataRights.members.export.confirmLabel": {
    en: "Start export",
  },
  "userDataRights.members.export.label": {
    en: "Export data",
  },
  "userDataRights.members.lift.confirm": {
    en: "The person can sign in again and their data is processed normally again.",
  },
  "userDataRights.members.lift.confirmLabel": {
    en: "Lift",
  },
  "userDataRights.members.lift.label": {
    en: "Lift restriction",
  },
  "userDataRights.members.restrict.confirm": {
    en: "The person is signed out and cannot sign in again; their data is no longer processed or changed until you lift the restriction.",
  },
  "userDataRights.members.restrict.confirmLabel": {
    en: "Restrict",
  },
  "userDataRights.members.restrict.label": {
    en: "Restrict account",
  },
  "user-data-rights:entity:export-job:field:userId": { en: "User" },
  "user-data-rights:entity:export-job:field:status": { en: "Status" },
  "user-data-rights:entity:export-job:field:status:option:pending": { en: "Pending" },
  "user-data-rights:entity:export-job:field:status:option:running": { en: "Running" },
  "user-data-rights:entity:export-job:field:status:option:done": { en: "Done" },
  "user-data-rights:entity:export-job:field:status:option:failed": { en: "Failed" },
  "user-data-rights:entity:export-job:field:requestedAt": { en: "Requested" },
  "user-data-rights:entity:export-job:field:completedAt": { en: "Completed" },
  "user-data-rights:entity:export-job:field:expiresAt": { en: "Expires" },
  "user-data-rights:entity:export-job:field:requestedFromTenantId": {
    en: "Tenant",
  },
  "user-data-rights:entity:export-job:field:startedAt": { en: "Started" },
  "user-data-rights:entity:export-job:field:downloadStorageKey": {
    en: "Storage key",
  },
  "user-data-rights:entity:export-job:field:bytesWritten": { en: "Bytes" },
  "user-data-rights:entity:export-job:field:errorMessage": { en: "Error" },
  "user-data-rights:entity:download-attempt:field:attemptedAt": {
    en: "Attempted at",
  },
  "user-data-rights:entity:download-attempt:field:result": { en: "Result" },
  "user-data-rights:entity:download-attempt:field:via": { en: "Via" },
  "user-data-rights:entity:download-attempt:field:ip": { en: "IP" },
  "user-data-rights:entity:download-attempt:field:attemptedByUserId": {
    en: "User",
  },
  "user-data-rights:entity:download-attempt:field:jobId": { en: "Job" },
};
