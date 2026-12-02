// English copy of the inbound-mail screens and errors.

export const inboundMailEnCatalog: Readonly<Record<string, string>> = {
  "inboundMail.accounts.col.name": "Name",
  "inboundMail.accounts.col.address": "Address",
  "inboundMail.accounts.col.provider": "Provider",
  "inboundMail.accounts.col.status": "Status",
  "inboundMail.accounts.col.connected": "Connected",
  "inboundMail.accounts.col.lastError": "Problem",
  "inboundMail.accounts.col.quarantined": "Quarantined",
  "inboundMail.accounts.lastError.connection_failed":
    "The mail server could not be reached. Syncing is retried automatically.",
  "inboundMail.accounts.lastError.rate_limited":
    "The mail server is limiting requests. Syncing is retried automatically.",
  "inboundMail.accounts.lastError.message_quarantined":
    "A mail could not be imported and was set aside. Confirm the quarantine once you have looked into it.",
  "inboundMail.accounts.lastError.file_storage_unavailable":
    "File storage is not available, so attachments and originals are not saved.",
  "inboundMail.accounts.lastError.encryption_unavailable":
    "The key store is unavailable. New mails are fetched again in the next interval.",
  "inboundMail.accounts.lastError.ingest_unavailable":
    "Mails cannot be imported right now. The next interval tries again.",
  "inboundMail.accounts.errors.addressAlreadyConnected": "This mailbox is already connected.",
  "inboundMail.accounts.errors.addressDisconnected":
    "This mailbox was disconnected before. Use Reactivate in the mailbox list to keep its history.",
  "inboundMail.accounts.errors.personalAddressNotOwn":
    "A personal mailbox can only be connected with the email address of your own account. An admin connects other addresses as a shared mailbox.",
  "inboundMail.accounts.reactivate": "Reactivate",
  "inboundMail.accounts.quarantine": "Quarantine",
  "inboundMail.accounts.errors.credentialRequired":
    "This mailbox has no stored sign-in. Enter the password again to reactivate it.",
  "inboundMail.quarantine.col.sender": "Sender",
  "inboundMail.quarantine.col.subject": "Subject",
  "inboundMail.quarantine.col.reason": "Reason",
  "inboundMail.quarantine.col.mailbox": "Mailbox",
  "inboundMail.quarantine.col.date": "Set aside",
  "inboundMail.quarantine.retry": "Fetch again",
  "inboundMail.quarantine.acknowledge": "Confirm",
  "inboundMail.quarantine.reason.unparseable": "The mail could not be read.",
  "inboundMail.quarantine.reason.invalid_message": "The mail is incomplete or invalid.",
  "inboundMail.quarantine.reason.ingest_failed": "Importing the mail failed repeatedly.",
  "inboundMail.accounts.acknowledgeQuarantine": "Confirm quarantine",
  "inboundMail.accounts.status.active": "Active",
  "inboundMail.accounts.status.auth_error": "Sign-in failed",
  "inboundMail.accounts.status.degraded": "Interrupted",
  "inboundMail.accounts.status.disconnected": "Disconnected",
  "inboundMail.accounts.edit": "Rename",
  "inboundMail.accounts.edit.submit": "Save",
  "inboundMail.accounts.senderCheck": "Sender check",
  "inboundMail.accounts.senderCheck.submit": "Save",
  "inboundMail.accounts.senderCheckHint":
    "Identifier of your mail server from the Authentication-Results header, for example mx.example.com. Enter it only if this server adds the header to every incoming mail, otherwise a sender can forge it. Only with it the system checks whether a sender is genuine. Leave empty to turn the check off.",
  "inboundMail.accounts.disconnect": "Disconnect",
  "inboundMail.accounts.disconnect.confirm":
    "Disconnect this mailbox? No new mail is fetched; stored mail is kept.",
  "inboundMail.accounts.connectImap": "Connect mailbox",
  "inboundMail.accounts.reactivateOauth.confirm":
    "You are taken to the provider's sign-in page. After signing in, the mailbox fetches mail again and keeps its history.",
  "inboundMail.accounts.reconnect.invalidRow": "This mailbox cannot be reactivated from here.",
  "inboundMail.imap.reconnect.hint":
    "The sign-in is checked before saving. Then the system fetches the mail again.",
  "inboundMail.imap.reconnect.submit": "Check and reconnect",
  "inboundMail.imap.reconnect.errors.notPasswordImap":
    "Only password IMAP mailboxes can be reconnected here.",
  "inboundMail.imap.connect.server": "Server sign-in",
  "inboundMail.imap.connect.submit": "Check and connect",
  "inboundMail.imap.connect.errors.hostUnreachable":
    "The IMAP server cannot be reached or is not allowed. Check the server name.",
  "inboundMail.imap.connect.errors.loginRejected":
    "The IMAP server rejected the sign-in. Check the user name and password.",
  "inboundMail.imap.connect.errors.tlsFailed":
    "The encrypted connection failed. Check that the port is the IMAPS port (usually 993).",
  "inboundMail.imap.connect.errors.connectFailed":
    "No connection to the IMAP server. Check the server name and port.",
  "inboundMail.imap.connect.outgoing": "Sending",
  "inboundMail.imap.connect.outgoingHint":
    "Replies go out from this address over your own mail server, with the same user name and password. Leave the field empty if the server is called like the IMAP server, with smtp. instead of imap. Usually 587, even when your provider lists 465/SSL. Port 465 means SSL/TLS, every other port means STARTTLS.",
  "inboundMail.imap.connect.senderCheck": "Sender check",
  "inboundMail.imap.connect.senderCheckHint":
    "Identifier of your mail server from the Authentication-Results header, for example mx.example.com. Enter it only if this server adds the header to every incoming mail, otherwise a sender can forge it. Only with it the system checks whether a sender is genuine. Leave empty if unknown.",
  "inboundMail.imap.connect.errors.smtpHostUnreachable":
    "Receiving works, but sending does not: the outgoing server cannot be reached or is not allowed. Check its name.",
  "inboundMail.imap.connect.errors.smtpLoginRejected":
    "Receiving works, but sending does not: the outgoing server rejected the sign-in.",
  "inboundMail.imap.connect.errors.smtpTlsFailed":
    "Receiving works, but sending does not: the encrypted connection to the outgoing server on port {port} failed.",
  "inboundMail.imap.connect.errors.smtpConnectFailed":
    "Receiving works, but sending does not: no connection to the outgoing server on port {port}.",
  "inboundMail.send.errors.notConfigured":
    "Sending is not set up for this mailbox. Connect the mailbox again with its outgoing server.",
  "inboundMail.send.errors.loginRejected":
    "The outgoing mail server rejected the sign-in. Check the mailbox password.",
  "inboundMail.send.errors.serverUnreachable":
    "The outgoing mail server cannot be reached. Try again later.",
  "inboundMail.send.errors.rejected":
    "The outgoing mail server refused the mail. Check the recipient address.",
  "inboundMail.send.errors.outcomeUnknown":
    "It is unclear whether this mail was sent. Check the mailbox's sent folder before you send it again.",
  "inboundMail.send.errors.invalidMessage":
    "The mail was not sent: a recipient, the subject or the reply reference is invalid.",
  "inboundMail.send.errors.attachmentInvalid":
    "The mail was not sent: an attachment is no longer available.",
  "inboundMail.send.errors.attachmentsTooLarge":
    "The mail was not sent: the attachments together are larger than 18 MB.",
  "inboundMail.errors.invalidCursor": "The pagination cursor is invalid.",
};
