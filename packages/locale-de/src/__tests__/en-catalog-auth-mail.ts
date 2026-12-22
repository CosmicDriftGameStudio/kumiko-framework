// English copy of the auth-email-password mail texts (subject, body parts per mail kind).

export const authMailEnCatalog: Readonly<Record<string, string>> = {
  "auth.mail.emailChanged.footer":
    "You are getting this e-mail because this address belonged to an account until now.",
  "auth.mail.emailChanged.greeting": "Hi,",
  "auth.mail.emailChanged.ignore":
    "If you didn't change it, contact the operator of the app right away.",
  "auth.mail.emailChanged.intro":
    "your account now uses another email address. You can no longer sign in with this one.",
  "auth.mail.emailChanged.subject": "Your email address was changed",
  "auth.mail.emailChange.subject": "Confirm your new email address",
  "auth.mail.emailChange.greeting": "Hi,",
  "auth.mail.emailChange.intro":
    "this address was entered as the new email address of an account. Click the link below to use it from now on:",
  "auth.mail.emailChange.button": "Use this address",
  "auth.mail.emailChange.expiry":
    "The link is valid for {duration} (until {when}). Until you open it, the old address stays in use.",
  "auth.mail.emailChange.ignore":
    "If you didn't ask for this change, do not open the link. Nothing changes then.",
  "auth.mail.emailChange.footer":
    "You are getting this e-mail because this address was entered as the new address of an account.",
  "auth.mail.activation.button": "Activate account",
  "auth.mail.activation.consentNote":
    "You agreed to receive tips and offers by email. You can unsubscribe in any of these emails.",
  "auth.mail.activation.expiry": "The link is valid for {duration}.",
  "auth.mail.activation.greeting": "Hi,",
  "auth.mail.activation.ignore":
    "If you didn't sign up, you can ignore this email — no account is created until you open the link.",
  "auth.mail.activation.intro":
    "click the link below to activate your account. The next step is choosing your password:",
  "auth.mail.activation.subject": "Activate your account",
  "auth.mail.initialPassword.button": "Set password",
  "auth.mail.initialPassword.expiry":
    "The link is valid for {duration} (until {when}). After that, use “Forgot password?” on the sign-in page.",
  "auth.mail.initialPassword.greeting": "Hi,",
  "auth.mail.initialPassword.ignore":
    "If you weren't expecting this account, you can ignore this email.",
  "auth.mail.initialPassword.intro": "Click the link below to set your password:",
  "auth.mail.initialPassword.subject": "Your access: set your password",
  "auth.mail.initialPassword.appLine": "An account for you has been created for {app}.",
  "auth.mail.initialPassword.subjectApp": "Your access to {app}: set your password",
  "auth.mail.invite.button": "Accept invitation",
  "auth.mail.invite.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.invite.greeting": "Hi,",
  "auth.mail.invite.ignore": "If you weren't expecting this invitation, you can ignore this email.",
  "auth.mail.invite.intro":
    "you've been invited to a workspace as {role}. Click the link below to accept:",
  "auth.mail.invite.subject": "Workspace invitation",
  "auth.mail.reset.button": "Reset password",
  "auth.mail.reset.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.reset.greeting": "Hi,",
  "auth.mail.reset.ignore":
    "If you didn't ask for this, you can safely ignore this email — your password won't change.",
  "auth.mail.reset.intro": "Click the link below to set a new password:",
  "auth.mail.reset.subject": "Set your password",
  "auth.mail.reset.appLine": "This is about your access to {app}.",
  "auth.mail.reset.subjectApp": "Set your password for {app}",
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
    "your account was temporarily locked after several failed sign-in attempts. Click the link below to unlock it immediately:",
  "auth.mail.unlock.subject": "Unlock your account",
  "auth.mail.verify.button": "Verify email",
  "auth.mail.verify.expiry": "The link is valid for {duration} (until {when}).",
  "auth.mail.verify.greeting": "Welcome,",
  "auth.mail.verify.ignore": "If you didn't create this account, you can ignore this email.",
  "auth.mail.verify.intro": "please verify your email address to activate your account:",
  "auth.mail.verify.subject": "Verify your email",
  "auth.mfa.mail.code.subject": "{code} is your code",
  "auth.mfa.mail.code.title": "Your code",
  "auth.mfa.mail.code.intro": "Your code for signing in:",
  "auth.mfa.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.mfa.mail.code.ignore":
    "Not you? Sign in and check your devices and passkeys under Account & Security.",
  "auth.passkey.mail.added.subject": "A new passkey was added",
  "auth.passkey.mail.added.intro": "A new passkey was added to your account: {passkeyName}",
  "auth.passkey.mail.added.ignoreNoPassword":
    "Not you? Sign in and check your devices and passkeys under Account & Security.",
  "auth.passkey.mail.added.when": "Added on {addedAt}.",
  "auth.passkey.mail.added.ignore":
    "Not you? Sign in and check your devices and passkeys under Account & Security. Also change your password.",
  "auth.mail.activation.introPasswordless": "click the link below to confirm your account:",
  "auth.passkey.mail.code.subject": "{code} is your code for the passkey",
  "auth.passkey.mail.code.title": "Confirm adding a passkey",
  "auth.passkey.mail.code.intro": "Use this code to add a passkey to your account:",
  "auth.passkey.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "auth.passkey.mail.code.ignore":
    "Not you? Sign in and check your devices and passkeys under Account & Security.",
  "auth.mail.loginLink.subject": "Your sign-in link",
  "auth.mail.loginLink.greeting": "Hi,",
  "auth.mail.loginLink.intro": "here is your link to sign in without a password:",
  "auth.mail.loginLink.button": "Sign in",
  "auth.mail.loginLink.expiry":
    "The link is valid for {duration} (until {when}) and works once. A newer link replaces it.",
  "auth.mail.loginLink.ignore": "If you did not expect this email, you can ignore it.",
  "auth.mail.loginLink.footer":
    "You are getting this e-mail because a sign-in link was issued for this address.",
};
