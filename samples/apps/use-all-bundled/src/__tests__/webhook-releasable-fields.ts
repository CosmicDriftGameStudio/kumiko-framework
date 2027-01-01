// The field names every bundled entity may release in a derived webhook contract. A change here is a
// review decision: these names leave the system.
export const RELEASABLE_FIELDS: Readonly<Record<string, string>> = {
  "ad-reward/ad-reward-claim":
    "id userId placement subject status source startedAt resolvedAt transactionId rejectionReason",
  "game-grants/game-grant": "id userId content status claimedAt",
  "game-grants/game-grant-receipt":
    "id userId givenAt refundedAt reversedAt platform productId priceMilliunits currency environment purchaseKind purchaseId state recordedKey",
  "config/config-value": "id key value userId",
  "connectors/connector": "id name kind status",
  "connectors/inbound-folder": "id connectorId parentId name idPath deleting",
  "connectors/inbound-item":
    "id connectorId folderId fileRefId relativePath sizeBytes sourceModifiedAt",
  "game-news/game-news-entry": "id texts extra gift publishAt endsAt approvedAt approvedBy",
  "game-news/game-news-read": "id userId newsId",
  "game-sanctions/game-sanction": "id userId level imposedBy imposedAt until liftedAt liftedBy",
  "game-social/game-report":
    "id reporterId reportedId reason subjectKind subjectId reportedAt outcome decisionReason decidedBy decidedAt mark imported",
  "user/user": "id locale timezone emailVerified roles status gracePeriodEnd",
  "tenant/tenant":
    "id key isEnabled status destroyRequestedAt destroyRequestedBy gracePeriodEnd destroyStartedAt destroyedAt",
  "tenant/tenant-membership": "id userId roles",
  "tenant/tenant-invitation": "id role globalRoles status membershipVersion expiresAt",
  "secrets/tenant-secret": "id key kekVersion",
  "auth-external-identity/external-identity":
    "id userId provider appleClientId linkedWithoutFreshSignIn",
  "auth-external-identity/external-identity-apple-revocation": "id clientId",
  "auth-join-link/join-link": "id role",
  "auth-join-link/join-request": "id announces",
  "auth-mfa/user-mfa": "id userId enabledAt lastUsedAt",
  "auth-mfa/user-mfa-email": "id userId enabledAt lastUsedAt",
  "auth-passkey/user-passkey":
    "id userId credentialId publicKey signCount transports backedUp lastUsedAt",
  "broadcasts/broadcast":
    "id subject text linkUrl linkLabel scope chosenTenantIds reach sendAt state round writtenByUserId lastChangedByUserId submittedByUserId submittedAt approvedByUserId approvedAt stoppedByUserId stoppedAt resumedAt resumedByUserId rejectedByUserId rejectedAt approvalWithdrawnByUserId approvalWithdrawnAt cancelledByUserId cancelledAt stopReason rejectionNote recipientCount excludedJson",
  "readiness/probe-run":
    "id status includePaid includeSystemProbes triggeredByUserId requestedAt startedAt finishedAt durationMs okCount failedCount skippedCount results",
  "delivery/notification-policy": "id category channel mode locked setByUserId role",
  "delivery/delivery-absence": "id userId substituteUserId startsOn endsOn cancelledAt setByUserId",
  "delivery/notification-preference":
    "id userId notificationType channel enabled onlyUnread followsDefault collected",
  "delivery/notification-address-opt-out": "id notificationType channel",
  "delivery/notification-address-block": "id reason active liftedBy",
  "delivery/delivery-hold":
    "id heldTenantId channel notificationType status releaseMode releasedAt setByUserId releasedByUserId",
  "delivery/delivery-quiet-hours": "id userId startTime endTime",
  "delivery/delivery-withdrawal": "id subjectKey withdrawnAt",
  "files/fileRef": "id mimeType size contentSha256 entityType entityId fieldName",
  "tier-engine/tier-assignment": "id tier source",
  "cap-counter/cap-counter": "id capName value periodStart lastSoftWarnedAt",
  "compliance-profiles/tenant-compliance-profile": "id profileKey override",
  "data-retention/tenant-retention-override": "id entityName config reason",
  "user-data-rights/export-job":
    "id userId requestedFromTenantId status requestedAt startedAt completedAt expiresAt errorMessage bytesWritten",
  "user-data-rights/export-download-token":
    "id jobId issuedAt expiresAt lastUsedAt useCount ownerUserId",
  "user-data-rights/download-attempt": "id result via jobId attemptedByUserId attemptedAt",
  "waitlist/waitlistEntry":
    "id company portfolio locale status submittedAt invitedAt invitedBy provisionedAt linkedTenantId",
  "helpdesk/helpdesk-request":
    "id kind status source reporterUserId reporterTenantId reporterTenantName reporterTenantPlan page appVersion browser locale fileCount submittedAt answeredAt closedAt replyCount",
  "helpdesk/helpdesk-reply":
    "id requestId reporterUserId fromReporter authorUserId authorName channels sentAt",
  "template-resolver/template-resource":
    "id slug kind locale title folder content contentFormat variableSchema linkedResources meta scope parentTemplateId status draft activeVersion activeSince",
  "document-draft/documentDraft":
    "id subjectType subjectId templateSlug templateVariant templateTitle templateId templateVersion templateScope locale templateBody meta variableSchema status revision fileRefId finalizedAt",
  "template-resolver/user-content-entry": "id ownerId slug kind locale contentFormat",
  "renderer-puppeteer-client/rendered-pdf":
    "id fileRefId templateSlug locale templateId templateVersion templateScope layoutId layoutVersion pageCount",
  "letter-foundation/letter":
    "id status approvalMode preparationIssue idempotencyKey sourceEntityType sourceEntityId costCenterRef createdBy approvedBy fileRefIds mergedFileRefId pageCount sheetCount shippingMode envelope color duplex formRequirement formRiskAcknowledged latestReceiptDate priceSource providerName providerJobId trackingNumber trackingStatus proofFileRefIds cancelableUntil addressMismatch failureReason approvedAt submittedAt submissionUnknownAt acceptedAt onHoldAt sentAt failedAt canceledAt returnedAt",
  "managed-pages/page": "id slug lang title body bodyFormat description ogImage published",
  "custom-fields/field-definition":
    "id entityName fieldKey type required searchable displayOrder serializedField",
  "tags/tag": "id name color scope",
  "tags/tag-assignment": "id tagId entityType entityId",
  "notes-history/note-entry": "id entityType entityId authorId",
  "notes-history/note-mention": "id noteId subjectId",
  "form-draft/form-draft": "id ownerId draftKey",
  "field-approval/field-change-request": "id entityType entityId fieldName status requestedValue",
  "folders/folder": "id name parentId",
  "folders/folder-assignment": "id folderId entityType entityId",
  "documents/filed-document": "id title category issuedAt validUntil file",
  "documents/filed-document-link": "id documentId entityType entityId",
  "ledger/account": "id name type code parentId",
  "ledger/transaction":
    "id date description reference status lines subjectType subjectId sourceRef reversesTransactionId scheduleId period",
  "ledger/schedule":
    "id description startDate endDate interval amount debitAccountId creditAccountId subjectType subjectId sourceRef",
  "document-ingest-foundation/documentExtract": "id fileRefId meta",
  "signature/signatureRequest":
    "id documentFileId title level subjectType subjectId hostType hostId status expiresAt completedFileId completedAt",
  "signature/signatureSigner":
    "id requestId role contactId status method signedAt linkAnchor linkSentAt viewedAt viewCount",
  "notes-demo/note": "id title customFields",
  "ai-agent-attachments/ai-agent-attachment": "id conversationId mimeType size authorId",
  "ai-agent/ai-agent-conversation": "id conversationId ownerId origin lastActivityAt",
  "ai-agent/ai-agent-permission": "id handlerQn scope ownerUserId decision",
  "ai-agent/ai-agent-tool-call":
    "id conversationId runId toolCallId toolName handlerQn outcome approval approvalRisk approvalRuleScope providerId model",
  "ai-agent/ai-agent-turn": "id conversationId seq role kind authorId answersTurnId runId",
  "ai-foundation/ai-connection": "id name kind endpoint providerRouting requireEuZdr",
  "ai-foundation/ai-model-catalog":
    "id connectionId models refreshedAt modelCount status errorReason",
  "ai-pipeline/ai-golden": "id stepKey input expectedOutput description",
  "ai-pipeline/ai-step-policy-revision": "id stepKey revision status enabled params note",
  "ai-pipeline/ai-trial-run":
    "id ranAt stepKey goldenId recordId exampleLabel variant promptOverride connectionId model input output expectedOutput verdict costUsd",
  "ai-provider-openai-compat/model-profile":
    "id modality model connectionId efforts inputMimeTypes toolUse forcedToolChoice reasoningApi audioInputMimeTypes streaming voices outputFormats",
  "prompt-store/prompt-template-version":
    "id promptKey revision content note providerId model effort modelSettingsSetBySystemAdmin authorId",
};
