// Outbound mail through the Resend REST API. Incoming mail still arrives via
// Cloudflare Email Routing; this module only sends.

import PostalMime from "postal-mime";

import { getHeader, getHeaders, type ParsedMessage, serializeMessage } from "./mime";

const RESEND_URL = "https://api.resend.com/emails";
const USER_AGENT = "mailflare-worker/2.1.0";

/** Headers Resend sets from the JSON fields; putting them in `headers` is rejected or ignored. */
const SKIP_HEADERS = new Set([
    "from",
    "to",
    "cc",
    "bcc",
    "subject",
    "reply-to",
    "mime-version",
    "content-type",
    "content-transfer-encoding",
    "content-disposition",
    "content-id",
    "content-description",
    "content-language",
]);

const unfold = (value: string) => value.replace(/\r?\n[ \t]+/g, " ");

export type ResendAttachment = {
    filename: string;
    content: string;
    content_type?: string;
    content_id?: string;
};

export type ResendMail = {
    from: string;
    to: string | string[];
    cc?: string | string[];
    replyTo?: string;
    subject: string;
    text?: string;
    html?: string;
    headers?: Record<string, string>;
    attachments?: ResendAttachment[];
};

/** Whether this Worker can send mail (Resend API key is set). */
export function canSendMail(env: Env): boolean {
    return Boolean(env.RESEND_API_KEY?.trim());
}

function bytesToBase64(bytes: Uint8Array): string {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

function attachmentContent(content: ArrayBuffer | Uint8Array | string): string {
    if (typeof content === "string") return content;
    const bytes = content instanceof Uint8Array ? content : new Uint8Array(content);
    return bytesToBase64(bytes);
}

/** Sends one message. Throws after logging the API status and body (never the key). */
export async function sendMail(env: Env, mail: ResendMail): Promise<void> {
    const key = env.RESEND_API_KEY?.trim();
    if (!key) throw new Error("RESEND_API_KEY is required to send email");

    const payload: Record<string, unknown> = {
        from: mail.from,
        to: mail.to,
        subject: mail.subject,
    };
    if (mail.cc) payload.cc = mail.cc;
    if (mail.replyTo) payload.reply_to = mail.replyTo;
    if (mail.text !== undefined) payload.text = mail.text;
    if (mail.html) payload.html = mail.html;
    if (mail.headers && Object.keys(mail.headers).length > 0) payload.headers = mail.headers;
    if (mail.attachments && mail.attachments.length > 0) payload.attachments = mail.attachments;
    if (payload.text === undefined && payload.html === undefined) payload.text = "";

    const response = await fetch(RESEND_URL, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(payload),
    });
    if (!response.ok) {
        const detail = await response.text();
        console.error(`Resend API error ${response.status}: ${detail}`);
        throw new Error(`Resend API error ${response.status}`);
    }
}

/**
 * Sends a rewritten RFC 5322 message. Envelope recipient is `to` (the owner's
 * inbox or the reverse-alias contact); From, thread headers and the body come
 * from the rewritten message.
 */
export async function sendRewrittenMail(
    env: Env,
    to: string,
    message: ParsedMessage,
): Promise<void> {
    const parsed = await PostalMime.parse(serializeMessage(message), {
        attachmentEncoding: "base64",
    });
    const from = getHeader(message.headers, "From");
    if (!from) throw new Error("Rewritten mail is missing From");

    const headers: Record<string, string> = {};
    const seen = new Set<string>();
    for (const header of message.headers) {
        const lower = header.name.toLowerCase();
        if (SKIP_HEADERS.has(lower) || seen.has(lower)) continue;
        seen.add(lower);
        headers[header.name] = getHeaders(message.headers, header.name).map(unfold).join(", ");
    }
    // Threading depends on these even if a later rewrite changes header casing.
    for (const name of ["In-Reply-To", "References", "Message-ID"]) {
        const value = getHeader(message.headers, name);
        if (value) headers[name] = unfold(value);
    }

    const replyTo = getHeader(message.headers, "Reply-To");
    const subject = getHeader(message.headers, "Subject");
    const attachments = parsed.attachments
        .filter((attachment) => attachment.content)
        .map((attachment) => ({
            filename: attachment.filename || "attachment",
            content: attachmentContent(attachment.content),
            ...(attachment.mimeType ? { content_type: attachment.mimeType } : {}),
            ...(attachment.contentId ? { content_id: attachment.contentId } : {}),
        }));

    await sendMail(env, {
        from: unfold(from),
        to,
        replyTo: replyTo ? unfold(replyTo) : undefined,
        subject: subject ? unfold(subject) : "(no subject)",
        text: parsed.text,
        html: parsed.html,
        headers,
        attachments,
    });
}
