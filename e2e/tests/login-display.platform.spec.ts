import type { Page } from "@playwright/test";

import { query } from "../support/db";
import { ADMIN_URL, AUTH_URL, MOCK_URL } from "../support/env";
import { expect, test } from "../support/fixtures";
import { authorizeUrl, createClient, pkce } from "../support/oauth";
import { openProvider, upsertProviderRow } from "../support/social";

const english = { sms: "China Telecom SMS verification", wechatPhone: "WeChat QR + Phone", wechat: "Continue with WeChat", sso: "Sign in with SSO" };
const chinese = { sms: "电信短信验证码", wechatPhone: "微信扫码绑定手机", wechat: "使用 WeChat 继续", sso: "使用 SSO 登录" };
const custom = { sms: "短信快速登录", wechatPhone: "扫码并绑定手机", wechat: "<Wechat test>", sso: "组织单点登录" };
const passwordDescription = "Sign in with your email or username and password.";
const lastPasswordHint = "You last signed in with email and password.";

function entries(page: Page, names: typeof english) {
  return {
    sms: page.getByRole("button", { name: names.sms, exact: true }),
    wechatPhone: page.getByRole("link", { name: names.wechatPhone, exact: true }),
    wechat: page.getByRole("button", { name: names.wechat, exact: true }),
    sso: page.getByRole("link", { name: names.sso, exact: true }),
  };
}

async function configureProviders(adminPage: Page) {
  const sms = await openProvider(adminPage, english.sms);
  await sms.getByRole("switch", { name: "Enable SMS sign-in" }).check();
  await sms.getByLabel("Gateway URL").fill(`${MOCK_URL}/unused-sms`);
  await sms.getByLabel("Customer code (cust_code)").fill("dummy-customer");
  await sms.getByLabel("Service code (sp_code)").fill("dummy-service");
  await sms.getByLabel("Gateway password").fill("dummy-password");
  await sms.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sms).toBeHidden();

  await adminPage.goto("/en/sign-in-providers");
  await adminPage.getByRole("button", { name: /^WeChat QR \+ Phone/ }).click();
  const wechatPhone = adminPage.getByRole("dialog");
  await wechatPhone.getByRole("switch", { name: "Enable WeChat QR + Phone" }).check();
  await wechatPhone.getByLabel("AppID", { exact: true }).fill("wx-e2e-dummy-app");
  await wechatPhone.getByLabel("AppSecret", { exact: true }).fill("dummy-wechat-secret");
  await wechatPhone.getByRole("button", { name: "Save", exact: true }).click();
  await expect(wechatPhone).toBeHidden();

  // Dummy credentials are enough to render the OAuth button. Do not start either WeChat flow or send any SMS.
  await upsertProviderRow("wechat", {}, { clientId: "wx-e2e-dummy-social", clientSecret: "dummy-social-secret" });
}

async function saveSettings(page: Page, switchLabel: string) {
  const form = page.locator("form").filter({ has: page.getByRole("switch", { name: switchLabel, exact: true }) });
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === "POST" && new URL(res.url()).pathname === "/en/sign-in-providers"),
    form.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  expect(response.ok()).toBe(true);
  await expect(page.getByText("Sign-in settings saved.", { exact: true }).last()).toBeVisible();
}

test("login display settings preserve the direct SSO route, Admin fallback and per-app controls", async ({ adminPage, adminApi, page }) => {
  const app = await createClient(adminApi, { scope: "openid profile email" });
  const appSignIn = () => authorizeUrl(app, { scope: "openid profile email", challenge: pkce().challenge });
  const showSso = adminPage.getByRole("switch", { name: "Show SSO sign-in link", exact: true });
  const passwordSwitch = "Email or username and password";
  const identifier = page.getByLabel("Email or username", { exact: true });
  const cardTitle = page.locator('[data-slot="card-title"]');

  try {
    await configureProviders(adminPage);
    await expect.poll(async () => {
      await page.goto("/en/login");
      return await entries(page, english).wechat.isVisible() && await entries(page, english).wechatPhone.isVisible();
    }, { timeout: 45_000, intervals: [1_000, 3_000] }).toBe(true);
    for (const entry of Object.values(entries(page, english))) await expect(entry).toBeVisible();

    await adminPage.goto("/en/sign-in-providers");
    await expect(showSso).toBeChecked();
    await showSso.uncheck();
    await saveSettings(adminPage, "Show SSO sign-in link");
    await page.reload();
    await expect(entries(page, english).sso).toHaveCount(0);
    await expect(entries(page, english).wechatPhone).toBeVisible();
    await page.goto("/en/sso");
    await expect(page.getByRole("heading", { name: english.sso })).toBeVisible();
    await expect(page.locator("#sso-email")).toBeVisible();

    await showSso.check();
    for (const key of Object.keys(english) as (keyof typeof english)[]) {
      await adminPage.getByLabel(english[key], { exact: true }).fill(` ${custom[key]} `);
    }
    await saveSettings(adminPage, "Show SSO sign-in link");
    for (const locale of ["en", "cn"]) {
      await page.goto(`/${locale}/login`);
      for (const entry of Object.values(entries(page, custom))) await expect(entry).toBeVisible();
      await expect(entries(page, custom).wechatPhone).toHaveAttribute("href", /^\/api\/auth\/wechat-phone\/start\?/);
      await expect(entries(page, custom).sso).toHaveAttribute("href", new RegExp(`/${locale}/sso$`));
    }

    await page.goto(appSignIn());
    await expect(page).toHaveURL(/\/login\?.*sig=/);
    for (const entry of Object.values(entries(page, custom))) await expect(entry).toBeVisible();
    await entries(page, custom).sms.click();
    await expect(cardTitle).toHaveText(custom.sms);
    await adminPage.goto("/en/applications");
    await adminPage.getByRole("button", { name: `Actions for ${app.client_name}`, exact: true }).click();
    await adminPage.getByRole("menuitem", { name: "Sign-in branding", exact: true }).click();
    const branding = adminPage.getByRole("dialog");
    await branding.getByRole("checkbox", { name: english.sms, exact: true }).uncheck();
    await branding.getByRole("checkbox", { name: english.wechatPhone, exact: true }).uncheck();
    await branding.getByRole("radio", { name: "Only these", exact: true }).check();
    await branding.getByRole("checkbox", { name: "WeChat", exact: true }).uncheck();
    await branding.getByRole("button", { name: "Save branding", exact: true }).click();
    await expect(branding).toBeHidden();
    await page.goto(appSignIn());
    const appEntries = entries(page, custom);
    await expect(appEntries.sms).toHaveCount(0);
    await expect(appEntries.wechatPhone).toHaveCount(0);
    await expect(appEntries.wechat).toHaveCount(0);
    await expect(appEntries.sso).toBeVisible();

    await adminPage.goto("/en/sign-in-providers");
    for (const key of Object.keys(english) as (keyof typeof english)[]) {
      const input = adminPage.getByLabel(english[key], { exact: true });
      await expect(input).toHaveValue(custom[key]);
      await input.fill(key === "sms" ? "  " : "");
    }
    await saveSettings(adminPage, "Show SSO sign-in link");
    for (const [locale, names] of [["cn", chinese], ["en", english]] as const) {
      await page.goto(`/${locale}/login`);
      for (const entry of Object.values(entries(page, names))) await expect(entry).toBeVisible();
      await entries(page, names).sms.click();
      await expect(cardTitle).toHaveText(names.sms);
    }

    await page.context().addCookies([{ name: "better-auth.last_used_login_method", value: "email", url: AUTH_URL }]);
    await page.reload();
    await expect(page.getByText(lastPasswordHint, { exact: true })).toBeVisible();
    await expect(page.getByText(passwordDescription, { exact: true })).toBeVisible();
    await showSso.uncheck();
    await adminPage.getByLabel(english.sms, { exact: true }).fill(custom.sms);
    await saveSettings(adminPage, "Show SSO sign-in link");
    await adminPage.getByRole("switch", { name: passwordSwitch, exact: true }).uncheck();
    await adminPage.getByRole("switch", { name: "Sign in with passkey", exact: true }).uncheck();
    await saveSettings(adminPage, passwordSwitch);
    const otherMethods = page.getByRole("button", { name: "Other sign-in methods", exact: true });
    await expect.poll(async () => {
      await page.goto("/en/login");
      return otherMethods.isVisible();
    }, { timeout: 45_000, intervals: [1_000, 3_000] }).toBe(true);
    await expect(cardTitle).toHaveText(custom.sms);
    const secondApp = await createClient(adminApi, { scope: "openid profile email" });
    try {
      await page.goto(authorizeUrl(secondApp, { scope: "openid profile email", challenge: pkce().challenge }));
      await expect(page).toHaveURL(/\/login\?.*sig=/);
      await expect(cardTitle).toHaveText(custom.sms);
    } finally {
      await adminApi.delete(`/api/admin/oauth-clients/${encodeURIComponent(secondApp.client_id)}`);
    }
    await adminPage.getByLabel(english.sms, { exact: true }).fill(" ");
    await saveSettings(adminPage, "Show SSO sign-in link");
    await page.goto("/cn/login");
    await expect(cardTitle).toHaveText(chinese.sms);
    await page.goto("/en/login");
    await expect(cardTitle).toHaveText(english.sms);
    await otherMethods.click();
    await expect(identifier).toHaveCount(0);
    await expect(page.getByText(lastPasswordHint, { exact: true })).toHaveCount(0);
    await expect(page.getByText(passwordDescription, { exact: true })).toHaveCount(0);
    await expect(entries(page, english).sso).toHaveCount(0);

    await page.goto(`${ADMIN_URL}/en`);
    await expect(page).toHaveURL(/\/en\/login\?callbackURL=/);
    await expect(identifier).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with passkey", exact: true })).toBeVisible();
    await expect(entries(page, english).sso).toBeVisible();
    await expect(entries(page, english).sms).toHaveCount(0);
    await expect(entries(page, english).wechatPhone).toHaveCount(0);
  } finally {
    await query("delete from app_setting where key in ('login_display', 'sign_in_methods', 'sms_provider', 'wechat_phone_provider')");
    await query("delete from social_provider where id = 'wechat'");
    await adminApi.delete(`/api/admin/oauth-clients/${encodeURIComponent(app.client_id)}`);
  }
});
