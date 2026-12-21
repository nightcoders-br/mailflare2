import { create } from "zustand";

import { isLocalePreference, type LocalePreference } from "../i18n/catalog";
import type { StorageAdapter } from "../storage/storage";
import { StorageKeys } from "../storage/storage";

export type Settings = {
    ruleFilter: boolean;
    copyAlias: boolean;
    showCreateButton: boolean;
    theme: "dark" | "light" | "system";
    locale: LocalePreference;
};

const defaultSettings: Settings = {
    ruleFilter: true,
    copyAlias: true,
    showCreateButton: false,
    theme: "system",
    locale: "system",
};

export type SettingsState = Settings & {
    updateSettings: (partial: Partial<Settings>) => void;
};

let _settingsStorage: StorageAdapter | null = null;

export function initSettingsStore(adapter: StorageAdapter) {
    _settingsStorage = adapter;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
    ...defaultSettings,
    updateSettings: (partial) => {
        set(partial);
        if (_settingsStorage) {
            const { updateSettings: _, ...currentSettings } = get();
            _settingsStorage.set(StorageKeys.Settings, currentSettings);
        }
    },
}));

export async function hydrateSettingsStore(adapter: StorageAdapter) {
    const saved = await adapter.get<Partial<Settings>>(StorageKeys.Settings);
    if (!saved) return;
    useSettingsStore.setState({
        ...defaultSettings,
        ...saved,
        locale: isLocalePreference(saved.locale) ? saved.locale : defaultSettings.locale,
    });
}
