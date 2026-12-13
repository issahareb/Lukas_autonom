// Configuration is operator-owned. No model or request may supply host,
// credentials, destination folder or protocol options.
import { ImapFlow } from "imapflow";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
const env = process.env;
const accounts = env.ENTERPRISE_MAILBOXES
  ? JSON.parse(env.ENTERPRISE_MAILBOXES)
  : null;
if (accounts && (typeof accounts !== "object" || Array.isArray(accounts)))
  throw Error("Invalid mailbox configuration");
export function account(id) {
  if (accounts) return Object.hasOwn(accounts, id) ? accounts[id] : null;
  if(id!=="owner")return null;
  if (
    env.ENTERPRISE_IMAP_HOST &&
    env.ENTERPRISE_IMAP_USER &&
    env.ENTERPRISE_IMAP_PASSWORD
  )
    return {
      host: env.ENTERPRISE_IMAP_HOST,
      user: env.ENTERPRISE_IMAP_USER,
      password: env.ENTERPRISE_IMAP_PASSWORD,
    };
  return null;
}
export const watches = accounts
  ? Object.keys(accounts).filter((id) => accounts[id]?.watch === true)
  : [env.ENTERPRISE_MAIL_WATCH_USER].filter(Boolean);
export async function connectMailbox(config, fn) {
  if (!config?.host || !config.user || !(config.accessToken || config.password))
    throw Error("Mailbox not configured");
  const starttls = config.starttls === true;
  const client = new ImapFlow({
    host: config.host,
    port: config.port ?? (starttls ? 143 : 993),
    secure: !starttls,
    doSTARTTLS: starttls,
    auth: {
      user: config.user,
      ...(config.accessToken
        ? { accessToken: config.accessToken }
        : { pass: config.password }),
    },
    logger: false,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
  client.on("error", () => client.close());
  try {
    await client.connect();
    return await fn(client);
  } finally {
    if (client.usable) await client.logout().catch(() => client.close());
    else client.close();
  }
}
export async function withInbox(config, fn) {
  return connectMailbox(config, async (client) => {
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      return await fn(client);
    } finally {
      lock.release();
    }
  });
}
export async function appendDraft({ user, p, q, workspace, policy }) {
  const config = account(user.id);
  if (
    !user.agents.includes("mail") ||
    !config?.drafts ||
    p.confirm !== true ||
    typeof p.subject !== "string" ||
    !p.subject.trim() ||
    p.subject.length > 200 ||
    /[\r\n\0]/.test(p.subject) ||
    typeof p.content !== "string" ||
    !p.content.trim() ||
    p.content.length > 40000 ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(p.requestId)
  )
    throw Error("Draft rejected");
  const raw = await new MailComposer({
    subject: p.subject,
    text: p.content,
    messageId: "<" + p.requestId + "@draft.invalid>",
    disableUrlAccess: true,
    disableFileAccess: true,
  })
    .compile()
    .build();
  return connectMailbox(config, async (client) => {
    const boxes = await client.list();
    const folder = boxes.find(
      (b) =>
        b.path === config.drafts &&
        b.path.toUpperCase() !== "INBOX" &&
        (!b.specialUse || b.specialUse === "\\Drafts"),
    );
    if (!folder) throw Error("No permitted draft folder");
    if (!(await workspace()) || (await policy(user.id)) !== user.policyVersion)
      throw Error("Revoked");
    // Persist the one-shot claim before APPEND. A lost response must never
    // trigger another append with the same request ID, even after restart.
    const claim = await q(
      `INSERT INTO enterprise_drafts(user_id,request_id)
 SELECT id,$2 FROM enterprise_users WHERE id=$1 AND active AND expires_at>now() AND policy_version=$3 AND 'mail'=ANY(agents)
 ON CONFLICT DO NOTHING`,
      [user.id, p.requestId, user.policyVersion],
    );
    if (!claim.rowCount) return { status: "conflict" };
    try {
      const result = await client.append(folder.path, raw, ["\\Draft"]);
      if (!result) throw Error("Unknown result");
      await q(
        "UPDATE enterprise_drafts SET status='saved',uid=$3 WHERE user_id=$1 AND request_id=$2",
        [user.id, p.requestId, result.uid ?? null],
      );
      return { status: "saved" };
    } catch {
      return { status: "uncertain" };
    }
  });
}
