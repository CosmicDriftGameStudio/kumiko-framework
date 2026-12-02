// English copy of the auth-email-password mail texts (subject, body parts per mail kind).

export const authMailEnCatalog: Readonly<Record<string, string>> = {
  "auth.mail.activation.button": "Activate account",
  "auth.mail.activation.expiry": "The link is valid for {duration}.",
  "auth.mail.activation.greeting": "Welcome,",
  "auth.mail.activation.ignore":
    "If you didn't sign up, you can ignore this email — no account is created until you open the link.",
  "auth.mail.activation.intro":
    "click the link below to activate your account. The next step is choosing your password:",
  "auth.mail.activation.subject": "{app} — Activate your account",
  "auth.mail.appNameDefault": "Account",
  "auth.mail.initialPassword.button": "Set password",
  "auth.mail.initialPassword.expiry":
    "The link is valid for {duration} (until {when}). After that, use “Forgot password?” on the sign-in page.",
  "auth.mail.initialPassword.greeting": "Hi,",
  "auth.mail.initialPassword.ignore":
    "If you weren't expecting this account, you can ignore this email.",
  "auth.mail.initialPassword.intro":
    "your {app} account has been created. Click the link below to set your password:",
  "auth.mail.initialPassword.subject": "{app} — Your access: set your password",
  "auth.mail.invite.button": "Accept invitation",
  "auth.mail.invite.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.invite.greeting": "Hi,",
  "auth.mail.invite.ignore": "If you weren't expecting this invitation, you can ignore this email.",
  "auth.mail.invite.intro":
    "you've been invited to a {app} workspace as {role}. Click the link below to accept:",
  "auth.mail.invite.subject": "{app} — Workspace invitation",
  "auth.mail.reset.button": "Reset password",
  "auth.mail.reset.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.reset.greeting": "Hi,",
  "auth.mail.reset.ignore":
    "If you didn't request a reset, you can safely ignore this email — your password won't change.",
  "auth.mail.reset.intro":
    "you requested a password reset for {app}. Click the link below to set a new password:",
  "auth.mail.reset.subject": "{app} — Reset your password",
  "auth.mail.loginCode.subject": "{code} is your sign-in code",
  "auth.mail.loginCode.title": "Your sign-in code",
  "auth.mail.loginCode.intro": "Use this code to sign in:",
  "auth.mail.loginCode.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.mail.loginCode.ignore": "If you did not try to sign in, you can ignore this email.",
  "auth.mail.loginCode.linkText": "Or sign in directly:",
  "auth.mail.loginCode.linkLabel": "Sign in with this code",
  "auth.mail.unlock.button": "Unlock account",
  "auth.mail.unlock.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.unlock.greeting": "Hi,",
  "auth.mail.unlock.ignore":
    "If you didn't trigger this lock, you can ignore this email — the lock expires on its own.",
  "auth.mail.unlock.intro":
    "your {app} account was temporarily locked after several failed sign-in attempts. Click the link below to unlock it immediately:",
  "auth.mail.unlock.subject": "{app} — Unlock your account",
  "auth.mail.verify.button": "Verify email",
  "auth.mail.verify.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.verify.greeting": "Welcome,",
  "auth.mail.verify.ignore": "If you didn't create this account, you can ignore this email.",
  "auth.mail.verify.intro": "please verify your email address for {app} to activate your account:",
  "auth.mail.verify.subject": "{app} — Verify your email",
  "auth.mfa.mail.code.subject": "{code} is your security code",
  "auth.mfa.mail.code.title": "Your security code",
  "auth.mfa.mail.code.intro": "Your security code for signing in to {app}:",
  "auth.mfa.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.mfa.mail.code.ignore": "Not you? Then change your password.",
  "auth.passkey.mail.added.subject": "A new passkey was added",
  "auth.passkey.mail.added.intro": "A new passkey was added to your account: {passkeyName}",
  "auth.passkey.mail.added.ignoreNoPassword":
    "Not you? Remove the passkey and sign out all devices in your account security settings.",
  "auth.passkey.mail.added.when": "Added on {addedAt}.",
  "auth.passkey.mail.added.ignore":
    "Not you? Remove the passkey in your account security settings and change your password.",
  "auth.mail.activation.introPasswordless": "click the link below to confirm your account:",
  "auth.passkey.mail.code.subject": "{code} is your code for the passkey",
  "auth.passkey.mail.code.title": "Confirm adding a passkey",
  "auth.passkey.mail.code.intro": "Use this code to add a passkey to your account:",
  "auth.passkey.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.passkey.mail.code.ignore":
    "Not you? Then change your password and review your security settings.",
};
