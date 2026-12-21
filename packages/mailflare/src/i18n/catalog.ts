import type { Messages } from "./messages";
import enMessages from "./messages/en.json";
import ptBRMessages from "./messages/pt-BR.json";

export const LOCALES = ["en", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];
export type LocalePreference = "system" | Locale;

export const DEFAULT_LOCALE: Locale = "en";

const ptBR: Messages = ptBRMessages;

export const messagesByLocale: Record<Locale, Messages> = {
    en: enMessages,
    "pt-BR": ptBR,
};

export function isLocale(value: unknown): value is Locale {
    return value === "en" || value === "pt-BR";
}

export function isLocalePreference(value: unknown): value is LocalePreference {
    return value === "system" || isLocale(value);
}

/** Browser (or extension) language tags, most preferred first. */
export function browserLanguages(): string[] {
    if (typeof navigator === "undefined") return [];
    const languages = [...(navigator.languages ?? [])];
    if (navigator.language && !languages.includes(navigator.language)) {
        languages.push(navigator.language);
    }
    return languages;
}

/**
 * Picks a supported locale from language tags. Any `pt` / `pt-*` tag maps to
 * Brazilian Portuguese; English tags map to English; otherwise English.
 */
export function detectLocale(languages: readonly string[] = browserLanguages()): Locale {
    for (const language of languages) {
        const tag = language.trim().toLowerCase().replaceAll("_", "-");
        if (!tag) continue;
        if (tag === "pt" || tag.startsWith("pt-")) return "pt-BR";
        if (tag === "en" || tag.startsWith("en-")) return "en";
    }
    return DEFAULT_LOCALE;
}

export function resolveLocale(
    preference: LocalePreference | undefined,
    languages?: readonly string[],
): Locale {
    if (isLocale(preference)) return preference;
    return detectLocale(languages);
}

export function getMessages(locale: Locale): Messages {
    return messagesByLocale[locale];
}

/** Fills `{name}` placeholders in a message (background / content-script texts). */
export function formatMessage(template: string, values: Record<string, string | number> = {}) {
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in values ? String(values[name]) : match,
    );
}
