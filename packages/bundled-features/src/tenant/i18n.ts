import { handlerTranslationKeys } from "@cosmicdrift/kumiko-framework/engine";

type LocalizedString = { readonly en: string };

export const TENANT_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:tenant-list.title": { en: "Tenants" },
  "screen:tenant-edit.title": { en: "Edit tenant" },
  "screen:members.title": { en: "Team" },
  "screen:member-list.title": { en: "Members" },
  "tenant.members.joinLink.webOnly": { en: "Manage the invite link in the web app." },
  "screen:invite-create.title": { en: "New invitation" },
  "screen:invite-platform-admin.title": { en: "Invite platform admin" },
  "screen:member-roles-edit.title": { en: "Edit roles" },
  "tenant.nav.members": { en: "Team" },
  "tenant.errors.cannotSignOutSelf": {
    en: "You cannot sign yourself out from the member list. Use the user menu.",
  },
  "tenant.errors.cannotRemoveSelf": {
    en: "You cannot remove yourself from the team. Ask another admin.",
  },
  "tenant.errors.cannotRemoveLastTenantAdmin": {
    en: "This is the last owner of the team and cannot be removed. Make someone else an owner first.",
  },
  "tenant.errors.cannotDemoteLastTenantAdmin": {
    en: "This is the last owner of the team. Make someone else an owner first.",
  },
  "tenant.errors.sessionsNotMounted": {
    en: "Sessions cannot be ended because session management is not enabled in this installation.",
  },
  "tenant.errors.tenantProtected": {
    en: "This tenant is protected and cannot be renamed or disabled.",
  },
  "tenant.company.section.contact": { en: "Address and contact" },
  "tenant.company.section.legal": { en: "Legal details" },
  "tenant.company.section.bank": { en: "Bank details" },
  "tenant.company.preview.title": { en: "Letterhead preview" },
  "tenant.company.preview.empty": { en: "Fill in the company details to see the letterhead." },
  "screen:tenant-tenant.title": { en: "Company details" },
  "screen:tenant-system.title": { en: "Company details of all tenants" },
  "tenant.settings": { en: "Company details" },
  "tenant.company.companyName": { en: "Company name" },
  "tenant.company.companyAddress": { en: "Address" },
  "tenant.company.companyPhone": { en: "Phone" },
  "tenant.company.companyEmail": { en: "Email" },
  "tenant.company.companyWebsite": { en: "Website" },
  "tenant.company.companyRegister": { en: "Commercial register" },
  "tenant.company.companyVatId": { en: "VAT ID" },
  "tenant.company.companyManagement": { en: "Management" },
  "tenant.company.companyBank": { en: "Bank" },
  "tenant.company.companyIban": { en: "IBAN" },
  "tenant.company.companyBic": { en: "BIC" },
  "tenant.company.companyRegister.hint": { en: "Required on business letters of a GmbH." },
  "tenant.company.companyManagement.hint": {
    en: "One person per line, as in the commercial register.",
  },
  "tenant.company.companyIban.hint": { en: "Printed on invoices and payment reminders." },
  "tenant.members.actions.editRoles": { en: "Edit roles" },
  "tenant.members.actions.signOut": { en: "End sessions" },
  "tenant.members.actions.signOut.confirm": {
    en: "All sessions of {name} in this tenant will be ended. Personal API tokens stay valid. The person stays a member and can sign in again.",
  },
  "tenant.members.col.name": { en: "Name" },
  "tenant.members.col.email": { en: "Email" },
  "tenant.members.actions.remove": { en: "Remove from team" },
  "tenant.members.actions.remove.confirm": {
    en: "Remove {name} from the team? They are signed out and lose access at once.",
  },
  "tenant.members.invite.next": {
    en: "They get an email with a link. They have access once they accept the invitation.",
  },
  "tenant.members.roles.edit.title": { en: "{name}" },
  // Shown to the inviter, so they describe the other person, unlike the invitee's "you" texts.
  "tenant.members.roleHint.User": { en: "Can take part, but not manage who has access." },
  "tenant.members.roleHint.Member": { en: "Can take part, but not manage who has access." },
  "tenant.members.roleHint.Editor": {
    en: "Can create and change content, but not manage who has access.",
  },
  "tenant.members.roleHint.Admin": { en: "Can change everything, including who has access." },
  "tenant.members.roleHint.TenantAdmin": {
    en: "Can change everything, including who has access, and name further owners.",
  },
  "tenant.members.col.roles": { en: "Roles" },
  "tenant.members.col.status": { en: "Status" },
  "tenant.members.col.created": { en: "Created" },
  "tenant.members.col.lastActivity": { en: "Last activity" },
  "tenant.members.filter.status": { en: "Status" },
  "tenant.members.filter.status.option.active": { en: "Active" },
  "tenant.members.filter.status.option.pending": { en: "Pending" },
  "tenant.members.cancel": { en: "Cancel invitation" },
  "tenant.members.cancel.confirm": {
    en: "Cancel this invitation? The invite link will stop working.",
  },
  "tenant.members.invite.title": { en: "New invitation" },
  "tenant.members.invite.submit": { en: "Send invitation" },
  "tenant.members.invite.platformAdmin.title": { en: "Invite platform admin" },
  "tenant.members.invite.platformAdmin.submit": { en: "Invite platform admin" },
  "tenant:entity:__action-form__:field:globalRoles": { en: "Platform role" },
  "tenant:entity:__action-form__:field:globalRoles:option:SystemAdmin": {
    en: "Platform admin (SystemAdmin)",
  },
  "tenant.members.roles.edit.submit": { en: "Save roles" },
  "tenant:entity:__action-form__:field:email": { en: "Email" },
  "tenant:entity:__action-form__:field:role": { en: "Role" },
  "tenant:entity:__action-form__:field:role:option:User": { en: "User" },
  "tenant:entity:__action-form__:field:role:option:Member": { en: "Member" },
  "tenant:entity:__action-form__:field:role:option:Admin": { en: "Admin" },
  "tenant:entity:__action-form__:field:role:option:TenantAdmin": { en: "Owner" },
  "tenant:entity:__action-form__:field:role:option:Editor": { en: "Editor" },
  "tenant:entity:__action-form__:field:userId": { en: "User ID" },
  "tenant:entity:__action-form__:field:roles": { en: "Roles" },
  "tenant:entity:__action-form__:field:roles:option:User": { en: "User" },
  "tenant:entity:__action-form__:field:roles:option:Member": { en: "Member" },
  "tenant:entity:__action-form__:field:roles:option:Admin": { en: "Admin" },
  "tenant:entity:__action-form__:field:roles:option:TenantAdmin": { en: "Owner" },
  "tenant:entity:__action-form__:field:roles:option:DataProtectionOfficer": {
    en: "Data Protection Officer",
  },
  "tenant:entity:__action-form__:field:roles:option:Editor": { en: "Editor" },
  "tenant:entity:__action-form__:field:roles:option:SystemAdmin": { en: "Administration" },
  "tenant:entity:tenant:field:key": { en: "Key" },
  "tenant:entity:tenant:field:name": { en: "Name" },
  "tenant:entity:tenant:field:isEnabled": { en: "Enabled" },
  "tenant:entity:tenant:field:status": { en: "Status" },
  "tenant:entity:tenant:field:status:option:active": { en: "Active" },
  "tenant:entity:tenant:field:status:option:destroyRequested": {
    en: "Destroy requested",
  },
  "tenant:entity:tenant:field:status:option:destroying": {
    en: "Destroying",
  },
  "tenant:entity:tenant:field:status:option:destroyHeld": {
    en: "Destroy held by retention",
  },
  "tenant:entity:tenant:field:status:option:destroyFailed": {
    en: "Destroy failed",
  },
  "tenant:entity:tenant:field:status:option:destroyed": { en: "Destroyed" },
  "tenant:entity:tenant:field:isEnabled:option:true": { en: "Yes" },
  "tenant:entity:tenant:field:isEnabled:option:false": { en: "No" },
};

export const TENANT_HANDLER_I18N = handlerTranslationKeys("tenant", {
  writes: {
    "add-member": {
      title: { en: "Add member" },
      fields: { userId: { en: "User" }, tenantId: { en: "Tenant" }, roles: { en: "Roles" } },
    },
    "cancel-invitation": {
      title: { en: "Cancel invitation" },
      fields: { invitationId: { en: "Invitation" } },
    },
    disable: { title: { en: "Disable tenant" }, fields: { id: { en: "Tenant" } } },
    enable: { title: { en: "Enable tenant" }, fields: { id: { en: "Tenant" } } },
    "remove-member": {
      title: { en: "Remove member" },
      fields: { userId: { en: "User" }, tenantId: { en: "Tenant" } },
    },
    "sign-out-member": {
      title: { en: "End a member's sessions" },
      fields: { userId: { en: "User" } },
    },
  },
});
