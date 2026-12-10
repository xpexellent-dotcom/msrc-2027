import { defineConfig } from "@playwright/test";
import staff from "./playwright.staff.config";
import abstracts from "./playwright.abstracts.config";

const [provider, staffApp] = Array.isArray(staff.webServer) ? staff.webServer : [];
const participantApp = Array.isArray(abstracts.webServer) ? abstracts.webServer[1] : undefined;
if (!provider || !staffApp || !participantApp) throw new Error("Decision release verification requires both loopback app servers.");

export default defineConfig({
  ...staff,
  testDir: "./tests/decision-release-e2e",
  reporter: [["list"], ["html", { open: "never", outputFolder: "test-results/abstract-decision-release/browser" }]],
  outputDir: "test-results/abstract-decision-release/runs",
  webServer: [
    { ...provider, env: { VERCEL: "", VERCEL_ENV: "", DECISION_RELEASE_UI_PROVIDER_ENABLED: "true" } },
    staffApp,
    participantApp,
  ],
});
