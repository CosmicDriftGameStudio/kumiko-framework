// Field names that typically contain PII. Without a `pii: true` /
// `userOwned` / `tenantOwned` / `allowPlaintext` marker → boot warning.
// Compare in lower case for case-insensitive matching (displayName vs displayname).
//
// Deliberately NOT included:
//   - `name` alone — too many business contexts (product.name,
//     tenant.name, role.name) are not PII. Personal names are detected
//     through displayName / firstName / lastName / fullName.
export const PII_DIRECT_NAME_HINTS: ReadonlySet<string> = new Set([
  "email",
  "phone",
  "phonenumber",
  "mobile",
  "address",
  "street",
  "postalcode",
  "zipcode",
  "zip",
  "city",
  "displayname",
  "firstname",
  "lastname",
  "fullname",
  "birthday",
  "birthdate",
  "dateofbirth",
  "dob",
  "ssn",
  "taxid",
  "vatid",
  "passport",
  "iban",
  "bic",
  "ip",
  "ipaddress",
  "useragent",
]);

// Field names that typically contain user-generated content —
// User-Forget must encrypt these with the author subject key.
export const PII_USER_OWNED_NAME_HINTS: ReadonlySet<string> = new Set([
  "body",
  "text",
  "content",
  "message",
  "comment",
  "description",
  "note",
  "notes",
]);

// Field names that typically hold a FK into the `user` entity — carry no
// content of their own, but the subject-data obligation attaches to the
// link, not to annotated content. Without this hint, an entity with no
// userOwned-content field stays invisible to the GDPR-hook-coverage guard
// even though `authorId` is still personal data.
export const PII_USER_REFERENCE_NAME_HINTS: ReadonlySet<string> = new Set([
  "authorid",
  "assigneeid",
  "assigneeuserid",
  "ownerid",
  "createdby",
  "createdbyid",
  "createdbyuserid",
  "updatedby",
  "updatedbyid",
  "updatedbyuserid",
  "invitedby",
  "approvedby",
  "reviewedby",
  "uploadedby",
  "assignedto",
  "reportedby",
  "memberid",
]);
