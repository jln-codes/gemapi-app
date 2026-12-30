const path = require("node:path");
const { defineConfig, devices } = require("@playwright/test");

const baseURL = process.env.GEMAPI_E2E_URL || "http://127.0.0.1:8080";
const address = new URL(baseURL);
const guestPort = process.env.GEMAPI_TEST_GUEST_PORT;
const publicGuest = baseURL === "https://gemapi.dev" && /^[1-9]\d{3,4}$/.test(guestPort || "")
  && /^[a-zA-Z0-9+/]{43}=$/.test(process.env.GEMAPI_TEST_TLS_PIN || "");
if (!publicGuest && (!["http:", "https:"].includes(address.protocol) || !["127.0.0.1", "localhost"].includes(address.hostname))) {
  throw new Error("Playwright exige un serveur de qualification sur boucle locale.");
}

module.exports = defineConfig({
  expect: {
    toHaveScreenshot: {
      pathTemplate: path.join(process.env.GEMAPI_UI_VISUAL_REFERENCE_DIR ||
        path.resolve(__dirname, "tests/e2e/visual-references/forms"), "{arg}{ext}"),
    },
  },
  testDir: "./tests/e2e",
  timeout: 120_000,
  testMatch: "gemapi-*.spec.js",
  projects: process.env.GEMAPI_TEST_BROWSER === "firefox"
    ? [{ name:"firefox", use:{...devices["Desktop Firefox"], launchOptions:{executablePath:process.env.GEMAPI_FIREFOX_BIN}} }]
    : [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  use: { baseURL,
    launchOptions: process.env.GEMAPI_TEST_TLS_PIN
      ? {args: ["--ignore-certificate-errors-spki-list=" + process.env.GEMAPI_TEST_TLS_PIN,
          ...(publicGuest ? ["--no-proxy-server", "--host-resolver-rules=MAP gemapi.dev 127.0.0.1:" + guestPort] : [])]} : {},
    trace: process.env.GEMAPI_TEST_PASSWORD ? "off" : "retain-on-failure" },
});
