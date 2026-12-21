import type { Messages } from "./messages";

export const ERROR_CODES = [
    "worker_https",
    "not_mailflare_worker",
    "unsupported_api_version",
    "unknown_cloudflare",
    "no_zones",
    "no_session",
    "signin_cancelled",
    "unknown_page",
    "not_allowed",
    "not_logged_in",
    "no_zone",
    "manages_domains_elsewhere",
    "no_accounts",
    "no_api_keys",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const FALLBACKS: Record<ErrorCode, string> = {
    worker_https: "The Worker URL must use https",
    not_mailflare_worker: "This URL is not a Mailflare Worker",
    unsupported_api_version:
        "Unsupported Worker API version {version}; update the app or the Worker",
    unknown_cloudflare: "Unknown Cloudflare API error",
    no_zones: "No zones found for this API token",
    no_session: "The Worker didn't return a session",
    signin_cancelled: "Sign-in was cancelled",
    unknown_page: "Unknown page",
    not_allowed: "Not allowed",
    not_logged_in: "Not logged in",
    no_zone: "No zone selected",
    manages_domains_elsewhere: "This backend manages domains elsewhere",
    no_accounts: "This backend has no accounts",
    no_api_keys: "This backend has no API keys",
};

export class MailflareError extends Error {
    readonly code: ErrorCode;
    readonly values?: Record<string, string | number>;

    constructor(code: ErrorCode, values?: Record<string, string | number>) {
        super(formatFallback(code, values));
        this.name = "MailflareError";
        this.code = code;
        this.values = values;
    }
}

export function isMailflareError(error: unknown): error is MailflareError {
    return error instanceof MailflareError;
}

function formatFallback(code: ErrorCode, values?: Record<string, string | number>) {
    return FALLBACKS[code].replace(/\{(\w+)\}/g, (match, name: string) =>
        values && name in values ? String(values[name]) : match,
    );
}

function matchKnownMessage(
    message: string,
): { code: ErrorCode; values?: Record<string, string | number> } | null {
    for (const code of ERROR_CODES) {
        if (FALLBACKS[code] === message) return { code };
    }
    const version = message.match(
        /^Unsupported Worker API version (.+); update the app or the Worker$/,
    );
    if (version?.[1]) return { code: "unsupported_api_version", values: { version: version[1] } };
    return null;
}

/** Turns a thrown error into text in the current locale when it is one of ours. */
export function localizeError(error: unknown, messages: Messages): string {
    if (isMailflareError(error)) {
        return formatMessage(messages.errors[error.code], error.values);
    }
    const message = error instanceof Error ? error.message : String(error);
    const known = matchKnownMessage(message);
    if (known) return formatMessage(messages.errors[known.code], known.values);
    return message;
}

function formatMessage(template: string, values?: Record<string, string | number>) {
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in values ? String(values[name]) : match,
    );
}
