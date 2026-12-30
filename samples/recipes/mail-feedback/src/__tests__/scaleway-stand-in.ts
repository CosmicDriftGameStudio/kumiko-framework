import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAIL_TOPIC_ARN } from "../feature";

// Stands in for Scaleway: an own root certificate and a signing certificate issued by it.
const pkiDir = mkdtempSync(join(tmpdir(), "mail-feedback-sample-"));
const openssl = (...args: string[]) =>
  execFileSync("openssl", args, { cwd: pkiDir, stdio: "pipe" });
const pem = (file: string) => readFileSync(join(pkiDir, file), "utf8");
writeFileSync(
  join(pkiDir, "ca.cnf"),
  "[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=root\n[ca]\nbasicConstraints=critical,CA:TRUE\n",
);
const newKey = ["-newkey", "rsa:2048", "-nodes"];
openssl("req", "-x509", ...newKey, "-keyout", "root.key", "-out", "root.pem", "-config", "ca.cnf");
openssl("req", ...newKey, "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", "/CN=leaf");
openssl(
  ...["x509", "-req", "-in", "leaf.csr", "-CA", "root.pem", "-CAkey", "root.key"],
  ...["-CAcreateserial", "-days", "1", "-out", "leaf.pem"],
);
export const certificates = { root: pem("root.pem"), leaf: pem("leaf.pem") };
const signingKey = pem("leaf.key");
rmSync(pkiDir, { recursive: true, force: true });

export function signedReport(attemptId: string): string {
  const fields = {
    Message: JSON.stringify({
      id: "evt-1",
      type: "email_mailbox_not_found",
      email_to: "gone@example.com",
      email_headers: [{ key: "X-Kumiko-Attempt", value: attemptId }],
    }),
    MessageId: "msg-1",
    Timestamp: new Date().toISOString(),
    TopicArn: MAIL_TOPIC_ARN,
    Type: "Notification",
  };
  const signed = Object.entries(fields)
    .map(([name, value]) => `${name}\n${value}\n`)
    .join("");
  return JSON.stringify({
    ...fields,
    SignatureVersion: "1",
    SigningCertURL: "https://messaging.s3.fr-par.scw.cloud/fr-par/sns/cert-1.pem",
    Signature: createSign("RSA-SHA1").update(signed).sign(signingKey, "base64"),
  });
}
