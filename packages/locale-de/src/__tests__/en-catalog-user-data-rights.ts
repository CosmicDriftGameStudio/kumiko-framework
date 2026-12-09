// English copy of the user-data-rights privacy center and deletion flows.

export const userDataRightsEnCatalog: Readonly<Record<string, string>> = {
  "userDataRights.deletion.cancel.error": "Something went wrong. Please try again.",
  "userDataRights.deletion.cancel.intro":
    "Cancelling stops the pending deletion and your account stays active.",
  "userDataRights.deletion.cancel.invalidToken":
    "The link is invalid or expired, or the deletion was already cancelled.",
  "userDataRights.deletion.cancel.missingToken":
    "No token found in the link. Please open the link from the email again.",
  "userDataRights.deletion.cancel.submit": "Cancel deletion",
  "userDataRights.deletion.cancel.submitting": "…",
  "userDataRights.deletion.cancel.successBody": "Your account stays active. You can sign in again.",
  "userDataRights.deletion.cancel.successTitle": "Deletion cancelled",
  "userDataRights.deletion.cancel.title": "Cancel account deletion",
  "userDataRights.deletion.confirm.error": "Something went wrong. Please try again.",
  "userDataRights.deletion.confirm.intro":
    "Confirming starts the deletion grace period. Until it ends you can cancel the deletion via the link in the confirmation email.",
  "userDataRights.deletion.confirm.invalidToken":
    "The link is invalid or expired. Please request a new one.",
  "userDataRights.deletion.confirm.missingToken":
    "No token found in the link. Please open the link from the email again.",
  "userDataRights.deletion.confirm.submit": "Confirm deletion",
  "userDataRights.deletion.confirm.submitting": "…",
  "userDataRights.deletion.confirm.successBody":
    "Your account will be deleted after the grace period. Until then you can cancel the deletion via the link in the confirmation email.",
  "userDataRights.deletion.confirm.successTitle": "Deletion scheduled",
  "userDataRights.deletion.confirm.title": "Confirm account deletion",
  "userDataRights.deletion.request.email": "Email",
  "userDataRights.deletion.request.error": "Something went wrong. Please try again.",
  "userDataRights.deletion.request.intro":
    "Enter the email address of your account. If an account exists, we'll send you a confirmation link to delete it.",
  "userDataRights.deletion.request.submit": "Request confirmation link",
  "userDataRights.deletion.request.submitting": "…",
  "userDataRights.deletion.request.successBody":
    "If the email exists in our system, a message with a confirmation link is on its way. Please check your inbox.",
  "userDataRights.deletion.request.successTitle": "Email sent",
  "userDataRights.deletion.request.title": "Request account deletion",
  "userDataRights.errors.download.expired":
    "Your download has expired. Please request a new export.",
  "userDataRights.errors.download.notFound":
    "The download link is invalid or belongs to a different account.",
  "userDataRights.errors.download.signedUrlNotSupported":
    "The download is currently unavailable due to a server configuration issue. The operator has been notified.",
  "userDataRights.errors.download.unavailable":
    "The export is not yet ready or has failed. Please check the status endpoint.",
  "userDataRights.members.delete.confirm":
    "The account will be deleted after the grace period. The person gets an email and can cancel the deletion until then. If they are also a member of another company this is not possible; remove them from the team instead.",
  "userDataRights.members.delete.confirmLabel": "Start deletion",
  "userDataRights.members.delete.label": "Delete account",
  "userDataRights.members.errors.memberOfOtherTenants":
    "This person is also a member of another company, so the account cannot be deleted. Remove them from the team instead.",
  "userDataRights.members.errors.notRestricted": "This account is not restricted.",
  "userDataRights.members.errors.restrictedMember":
    "This account is restricted. Lift the restriction first, then you can delete it.",
  "userDataRights.members.export.confirm":
    "The person gets an email with a download link to all data the app has stored about them. You do not see the data yourself.",
  "userDataRights.members.export.confirmLabel": "Start export",
  "userDataRights.members.export.label": "Export data",
  "userDataRights.members.lift.confirm":
    "The person can sign in again and their data is processed normally again.",
  "userDataRights.members.lift.confirmLabel": "Lift",
  "userDataRights.members.lift.label": "Lift restriction",
  "userDataRights.members.restrict.confirm":
    "The person is signed out and cannot sign in again; their data is no longer processed or changed until you lift the restriction.",
  "userDataRights.members.restrict.confirmLabel": "Restrict",
  "userDataRights.members.restrict.label": "Restrict account",
  "userDataRights.privacyCenter.deletion.cancel": "Cancel deletion",
  "userDataRights.privacyCenter.deletion.delete": "Delete account",
  "userDataRights.privacyCenter.deletion.dialogDescription":
    "Confirming starts the deletion grace period. You can cancel the deletion until it ends.",
  "userDataRights.privacyCenter.deletion.dialogTitle": "Delete your account?",
  "userDataRights.privacyCenter.deletion.explainer":
    "Request deletion of your account. Until the grace period ends you can cancel the deletion.",
  "userDataRights.privacyCenter.deletion.title": "Delete account (Art. 17)",
  "userDataRights.privacyCenter.errors.generic": "Something went wrong. Please try again.",
  "userDataRights.privacyCenter.export.availableUntil": "Available until {date}",
  "userDataRights.privacyCenter.export.download": "Download export",
  "userDataRights.privacyCenter.export.failed":
    "The last export failed to build. You can try again.",
  "userDataRights.privacyCenter.export.intro":
    "Request a copy of your data. It is prepared in the background; once ready you can download it here.",
  "userDataRights.privacyCenter.export.pending":
    "Your export is being prepared. Please check back later.",
  "userDataRights.privacyCenter.export.ready": "Your export is ready.",
  "userDataRights.privacyCenter.export.request": "Request data export",
  "userDataRights.privacyCenter.export.requestNew": "Request a new export",
  "userDataRights.privacyCenter.export.requesting": "Requesting …",
  "userDataRights.privacyCenter.export.nativeHint":
    "You request and download your data export on the web.",
  "userDataRights.privacyCenter.export.title": "Export your data (Art. 20)",
  "userDataRights.privacyCenter.field.gracePeriodEnd": "Scheduled deletion date",
  "userDataRights.privacyCenter.field.status": "Account status",
  "userDataRights.privacyCenter.field.status.option.active": "Active",
  "userDataRights.privacyCenter.field.status.option.deleted": "Deleted",
  "userDataRights.privacyCenter.field.status.option.deletionRequested": "Deletion requested",
  "userDataRights.privacyCenter.field.status.option.restricted": "Restricted",
  "userDataRights.privacyCenter.restriction.dialogDescription":
    "You will be signed out immediately and cannot sign in again until support lifts the restriction.",
  "userDataRights.privacyCenter.restriction.dialogTitle": "Restrict your account?",
  "userDataRights.privacyCenter.restriction.explainer":
    "Freeze your account: processing of your data is paused and you are signed out. Lifting the restriction afterwards is only possible via support.",
  "userDataRights.privacyCenter.restriction.restrict": "Restrict account",
  "userDataRights.privacyCenter.restriction.title": "Restrict processing (Art. 18)",
  "userDataRights.privacyCenter.subtitle":
    "Download a copy of your data (Art. 20), restrict processing of your account (Art. 18) or delete it (Art. 17).",
  "userDataRights.privacyCenter.subtitleWithoutDeletion":
    "Download a copy of your data (Art. 20) or restrict processing of your account (Art. 18).",
};
