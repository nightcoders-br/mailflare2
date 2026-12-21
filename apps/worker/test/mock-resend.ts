/** Intercepts Resend API calls so tests never hit the network. */

export type ResendPayload = {
    from: string;
    to: string | string[];
    cc?: string | string[];
    reply_to?: string;
    subject: string;
    text?: string;
    html?: string;
    headers?: Record<string, string>;
    attachments?: {
        filename: string;
        content: string;
        content_type?: string;
        content_id?: string;
    }[];
};

export const resendSent: ResendPayload[] = [];
export let resendShouldFail = false;

export function resetResendMock(options?: { fail?: boolean }) {
    resendSent.length = 0;
    resendShouldFail = options?.fail ?? false;
}

const originalFetch = globalThis.fetch.bind(globalThis);

function requestUrl(input: RequestInfo | URL): string {
    if (typeof input === "string") return input;
    if (input instanceof URL) return input.href;
    return input.url;
}

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    if (!url.startsWith("https://api.resend.com/")) return originalFetch(input, init);

    if (resendShouldFail) {
        return new Response(JSON.stringify({ message: "boom" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
        });
    }

    const raw =
        typeof init?.body === "string"
            ? init.body
            : input instanceof Request
              ? await input.clone().text()
              : "";
    const payload = JSON.parse(raw) as ResendPayload;
    resendSent.push(payload);
    return new Response(JSON.stringify({ id: "test" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    });
};
