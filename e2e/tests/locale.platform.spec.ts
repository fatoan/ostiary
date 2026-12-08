import { query } from "../support/db";
import { AUTH_URL } from "../support/env";
import { expect, test } from "../support/fixtures";

/*
 * Browser locale detection (zh -> cn, nb/nn -> no) and the app-level default language setting
 * (admin console, Sign-in providers; lib/default-locale.ts). Runs in the platform-settings project
 * after every other test and restores the default in finally.
 */

test("browser locale detection and configurable default language apply to unprefixed routes", async ({
  adminPage,
  clientIp,
  playwright,
}) => {
  const probe = await playwright.request.newContext({
    baseURL: AUTH_URL,
    extraHTTPHeaders: { "x-forwarded-for": clientIp },
  });

  async function redirectLocation(path: string, headers: Record<string, string>) {
    const res = await probe.get(path, { maxRedirects: 0, headers });
    expect(res.status()).toBeGreaterThanOrEqual(300);
    expect(res.status()).toBeLessThan(400);
    const location = res.headers()["location"];
    expect(location).toBeTruthy();
    return new URL(location!, AUTH_URL).pathname;
  }

  try {
    // Chinese and Norwegian BCP-47 tags map to Ostiary's locale codes without falling back to English.
    expect(await redirectLocation("/login", { "accept-language": "zh-CN,zh;q=0.9,en;q=0.8" })).toBe("/cn/login");
    expect(await redirectLocation("/login", { "accept-language": "zh-TW,zh;q=0.9,en;q=0.8" })).toBe("/cn/login");
    expect(await redirectLocation("/login", { "accept-language": "nn-NO,en;q=0.9" })).toBe("/no/login");
    expect(await redirectLocation("/login", { "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8" })).toBe("/en/login");
    // Follow the fallback redirect and verify this browser has no sticky language before the save.
    const fallbackHeaders = { "accept-language": "th-TH,*;q=0.1" };
    const landing = await probe.get("/login", { headers: fallbackHeaders });
    expect(landing.ok()).toBe(true);
    expect(new URL(landing.url()).pathname).toBe("/en/login");
    expect((await probe.storageState()).cookies.some(({ name }) => name === "NEXT_LOCALE")).toBe(false);

    // Change the app-level default language in the admin console.
    await adminPage.goto("/en/sign-in-providers");
    const select = adminPage.getByRole("combobox", { name: "Default language", exact: true });
    await expect(select).toHaveText("English (en)");
    await select.click();
    await adminPage.getByRole("option", { name: "Chinese (Simplified) (cn)", exact: true }).click();
    const form = adminPage.locator("form").filter({ has: select });
    const [saveResponse] = await Promise.all([
      adminPage.waitForResponse(
        (res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/en/sign-in-providers",
      ),
      form.getByRole("button", { name: "Save", exact: true }).click(),
    ]);
    expect(saveResponse.ok()).toBe(true);
    await expect(adminPage.getByText("Default language saved.", { exact: true }).last()).toBeVisible();

    // Reload confirms persistence in app_setting.
    await adminPage.reload();
    await expect(select).toHaveText("Chinese (Simplified) (cn)");

    // The auth app picks up the new default language within 30 seconds.
    await expect
      .poll(
        async () => redirectLocation("/login", fallbackHeaders),
        { timeout: 45_000, intervals: [1_000, 3_000] },
      )
      .toBe("/cn/login");

    // Supported browser languages and explicit NEXT_LOCALE cookies still take precedence over defaultLocale.
    expect(await redirectLocation("/login", { "accept-language": "fr-FR,*;q=0.1" })).toBe("/fr/login");
    expect(await redirectLocation("/login", { "accept-language": "th-TH", cookie: "NEXT_LOCALE=de" })).toBe(
      "/de/login",
    );
  } finally {
    await query(`delete from app_setting where key = 'default_locale'`);
    await probe.dispose();
  }
});
