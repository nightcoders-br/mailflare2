import {
    StorageKeys,
    WorkerBackend,
    createBackend,
    normalizeWorkerUrl,
    generateAliasAddress,
    getMessages,
    resolveLocale,
    formatMessage,
    isLocalePreference,
    localizeError,
    type Alias,
    type AliasSettings,
    type LocalePreference,
    type Messages,
} from "@mailflare/core/headless";
import { defineBackground } from "wxt/utils/define-background";

import type { ContentScriptAlert } from "../utils/alerts";
import { migrateStorage } from "../utils/migrate-storage";

type TabMessage =
    | { command: "copyText"; text: string }
    | { command: "showAlert"; alert: ContentScriptAlert }
    | { command: "dismissAlert"; id: number };

async function sendTabMessage(tabId: number | undefined, message: TabMessage) {
    if (!tabId) return;
    return chrome.tabs.sendMessage(tabId, message);
}

/**
 * Makes sure the content script runs in the tab: tabs opened before the
 * extension was installed or updated don't have it yet. The context menu
 * click grants activeTab for this.
 */
async function ensureContentScript(tabId: number) {
    const ready = await chrome.tabs
        .sendMessage(tabId, { command: "ping" })
        .then(() => true)
        .catch(() => false);
    if (ready) return;
    const files = chrome.runtime.getManifest().content_scripts?.[0]?.js ?? [];
    await chrome.scripting.executeScript({ target: { tabId }, files });
}

function extensionLanguages() {
    const languages = [chrome.i18n.getUILanguage(), ...(navigator.languages ?? [])];
    if (navigator.language) languages.push(navigator.language);
    return languages.filter(Boolean);
}

async function loadMessages(): Promise<Messages> {
    const stored = await chrome.storage.local.get(StorageKeys.Settings);
    const settings = stored[StorageKeys.Settings] as { locale?: unknown } | undefined;
    const preference: LocalePreference = isLocalePreference(settings?.locale)
        ? settings.locale
        : "system";
    return getMessages(resolveLocale(preference, extensionLanguages()));
}

/** The background's texts, from the app's messages ({alias} filled in). */
function text(messages: Messages, key: keyof Messages["background"], alias = "") {
    return formatMessage(messages.background[key], { alias });
}

async function generateAliasInBackground(hostname: string): Promise<Alias> {
    await migrateStorage();
    const messages = await loadMessages();
    const storage = await chrome.storage.local.get([
        StorageKeys.ApiToken,
        StorageKeys.WorkerUrl,
        StorageKeys.ZoneId,
        StorageKeys.AliasSettings,
    ]);

    const apiToken = storage[StorageKeys.ApiToken] as string | undefined;
    const workerUrl = storage[StorageKeys.WorkerUrl] as string | undefined;
    const zoneId = storage[StorageKeys.ZoneId] as string | undefined;
    const aliasSettings = storage[StorageKeys.AliasSettings] as AliasSettings | undefined;

    if (!apiToken) throw new Error(text(messages, "error_not_logged_in"));
    if (!aliasSettings?.destination) throw new Error(text(messages, "error_no_destination"));
    if (aliasSettings.format === "custom" || aliasSettings.prefixFormat === "custom") {
        throw new Error(text(messages, "error_custom"));
    }

    const backend = createBackend(
        workerUrl
            ? { kind: "worker", url: workerUrl, token: apiToken }
            : { kind: "cloudflare", token: apiToken },
    );
    // The default domain saved in the create dialog; else the selected zone's
    // (none when all domains are listed), else the first.
    const domains = await backend.listDomains();
    const domain =
        domains.find((d) => d.domain === aliasSettings.domain) ??
        domains.find((d) => d.zoneId === zoneId) ??
        domains[0];
    if (!domain) throw new Error(text(messages, "error_invalid_domain"));

    const alias = await backend.createAlias({
        zoneId: domain.zoneId,
        address: `${generateAliasAddress({ ...aliasSettings, hostname })}@${domain.domain}`,
        destination: aliasSettings.destination,
        description: hostname,
    });
    // The popup's cached list doesn't have it yet: load it fresh next time.
    const cache: string[] = [StorageKeys.QueryCache];
    await chrome.storage.local.remove(cache);
    return alias;
}

/**
 * Signs in to a Mailflare Worker with an account: the Worker's app asks the
 * user to allow the extension and hands it a session of its own. Stores the
 * connection like the popup's login does, since the sign-in window usually
 * closes the popup.
 */
async function connectWorkerAccount(workerUrl: string): Promise<string> {
    const messages = await loadMessages();
    const url = normalizeWorkerUrl(workerUrl);
    const authorize = new URL("/authorize", url);
    authorize.searchParams.set("redirect_uri", chrome.identity.getRedirectURL());
    const result = await chrome.identity.launchWebAuthFlow({
        url: authorize.toString(),
        interactive: true,
    });
    const params = new URLSearchParams(result ? new URL(result).hash.slice(1) : "");
    const token = params.get("token");
    if (!token) {
        throw new Error(
            !result || params.get("error") === "access_denied"
                ? messages.errors.signin_cancelled
                : messages.errors.no_session,
        );
    }
    const error = await WorkerBackend.verify(url, token);
    if (error) throw new Error(localizeError(new Error(error), messages));

    await chrome.storage.local.set({ [StorageKeys.ApiToken]: token, [StorageKeys.WorkerUrl]: url });
    const stale: string[] = [StorageKeys.ZoneId, StorageKeys.QueryCache];
    await chrome.storage.local.remove(stale);
    return token;
}

async function syncContextMenu() {
    const messages = await loadMessages();
    const title = messages.background.context_menu;
    try {
        await chrome.contextMenus.update("mailflare-generate", { title });
    } catch {
        chrome.contextMenus.create({
            title,
            contexts: ["page", "editable"],
            // Where the content script runs, which shows the result and copies the alias.
            documentUrlPatterns: ["https://*/*"],
            id: "mailflare-generate",
        });
    }
}

export default defineBackground(() => {
    // First start after updating from 1.x (and a no-op afterwards).
    void migrateStorage();
    void syncContextMenu();

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[StorageKeys.Settings]) {
            void syncContextMenu();
        }
    });

    chrome.contextMenus.onClicked.addListener(async (info, tab) => {
        if (info.menuItemId !== "mailflare-generate" || !info.pageUrl) return;

        const tabId = tab?.id;
        if (tabId === undefined) return;
        const loadingAlertId = Date.now();
        const messages = await loadMessages();
        // Messages to the page are best effort: the alias is created either way.
        const notify = (message: TabMessage) => sendTabMessage(tabId, message).catch(() => false);
        await ensureContentScript(tabId).catch(() => {});
        await notify({
            command: "showAlert",
            alert: {
                id: loadingAlertId,
                message: text(messages, "alert_loading"),
                isLoading: true,
            },
        });

        try {
            const alias = await generateAliasInBackground(new URL(info.pageUrl).hostname);
            await notify({ command: "dismissAlert", id: loadingAlertId });
            const copied = (await notify({ command: "copyText", text: alias.address })) === true;
            await notify({
                command: "showAlert",
                alert: {
                    id: Date.now(),
                    type: "success",
                    message: text(
                        messages,
                        copied ? "alert_created_copied" : "alert_created",
                        alias.address,
                    ),
                    timeout: 5000,
                },
            });
        } catch (error) {
            await notify({ command: "dismissAlert", id: loadingAlertId });
            await notify({
                command: "showAlert",
                alert: {
                    id: Date.now(),
                    type: "error",
                    message: localizeError(error, messages),
                },
            });
        }
    });

    // Quick-create button in email inputs (content script).
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message?.command !== "generateAlias") return;
        // Use the sender's URL, not anything from the message, for the hostname.
        const hostname = sender.url ? new URL(sender.url).hostname : undefined;
        if (!sender.tab || !hostname) {
            void loadMessages().then((messages) =>
                sendResponse({ success: false, message: messages.errors.unknown_page }),
            );
            return true;
        }
        generateAliasInBackground(hostname)
            .then((alias) => sendResponse({ success: true, alias: alias.address }))
            .catch(async (error: unknown) => {
                const messages = await loadMessages();
                sendResponse({
                    success: false,
                    message: localizeError(error, messages),
                });
            });
        return true; // Keep the channel open for the async response.
    });

    // Account sign-in, requested by the popup (an extension page, never a tab).
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message?.command !== "connectWorkerAccount") return;
        if (sender.id !== chrome.runtime.id || sender.tab || typeof message.url !== "string") {
            void loadMessages().then((messages) =>
                sendResponse({ success: false, message: messages.errors.not_allowed }),
            );
            return true;
        }
        connectWorkerAccount(message.url)
            .then((token) => sendResponse({ success: true, token }))
            .catch(async (error: unknown) => {
                const messages = await loadMessages();
                sendResponse({
                    success: false,
                    message: localizeError(error, messages),
                });
            });
        return true; // Keep the channel open for the async response.
    });

    chrome.runtime.onInstalled.addListener(() => {
        void syncContextMenu();
    });
});
