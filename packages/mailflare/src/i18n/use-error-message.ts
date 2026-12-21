import { localizeError } from "./errors";
import { useIntlConfig } from "./index";

/** Localizes Mailflare's own error messages; leaves API / network text as is. */
export function useErrorMessage() {
    const { messages } = useIntlConfig();
    return (error: unknown) => localizeError(error, messages);
}
