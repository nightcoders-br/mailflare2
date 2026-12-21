// Account emails (verification links, magic links, password resets), sent
// through the Resend API.

import type { Db } from "./db";
import { parseAddressList } from "./mime";
import { canSendMail, sendMail } from "./resend";
import { getSettings } from "./settings";

export type AccountEmail = { to: string; subject: string; text: string };

/** MAIL_FROM, or "Mailflare <mailflare@first-domain>". */
async function sender(env: Env, db: Db): Promise<string> {
    const configured = getSettings(env).mailFrom;
    if (configured) {
        const [mailbox] = parseAddressList(configured);
        if (mailbox) {
            const name = mailbox.name || "Mailflare";
            return `${name} <${mailbox.address}>`;
        }
    }
    const domain = await db.query.domains.findFirst({ orderBy: { createdAt: "asc" } });
    if (!domain) throw new Error("Set MAIL_FROM or add a domain to send account emails");
    return `Mailflare <mailflare@${domain.name}>`;
}

export async function sendAccountEmail(env: Env, db: Db, email: AccountEmail) {
    if (!canSendMail(env)) throw new Error("RESEND_API_KEY is required to send account emails");
    await sendMail(env, {
        from: await sender(env, db),
        to: email.to,
        subject: email.subject,
        text: email.text,
    });
}
