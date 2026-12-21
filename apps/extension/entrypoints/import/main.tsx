import {
    MailflareProvider,
    ExtensionStorageAdapter,
    createPersister,
    ImportWizard,
} from "@mailflare/core";
import React from "react";
import ReactDOM from "react-dom/client";

import { migrateStorage } from "../../utils/migrate-storage";

const storageAdapter = new ExtensionStorageAdapter();
const persister = createPersister(storageAdapter);

// 1.x data has to be converted before the app reads it.
await migrateStorage();

ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <MailflareProvider storageAdapter={storageAdapter} persister={persister} isExtension={true}>
            <ImportWizard />
        </MailflareProvider>
    </React.StrictMode>,
);
