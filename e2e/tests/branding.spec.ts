import { query } from "../support/db";
import { ADMIN_URL } from "../support/env";
import { expect, test } from "../support/fixtures";
import { authorizeUrl, createClient, pkce } from "../support/oauth";

/*
 * Per-app branding: the login page names the app only for a genuine authorization (the query
 * Better Auth signs when it redirects to /login), never for a bare ?client_id= anyone can type.
 */
test("the login page names the app for a signed authorization only", async ({ adminApi, page }) => {
  const client = await createClient(adminApi, { scope: "openid profile email" });

  await page.goto(authorizeUrl(client, { scope: "openid profile email", challenge: pkce().challenge }));
  await page.waitForURL(/\/login\?.*sig=/);
  await expect(page.getByText(`Sign in to continue to ${client.client_name}`)).toBeVisible();

  await page.goto(`/en/login?client_id=${encodeURIComponent(client.client_id)}`);
  await expect(page.getByText("Login to your account")).toBeVisible();
  await expect(page.getByText(/Sign in to continue to/)).toHaveCount(0);
  await expect(page.getByText(client.client_name!)).toHaveCount(0);
});

const mark = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="tomato"/></svg>');
const icon = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="teal"/></svg>');

test("brand overrides round-trip independently and only appear in this application's auth layout", async ({ adminApi, adminPage, page }, testInfo) => {
  const scope = "openid profile email";
  const iconUrl = `https://example.com/${crypto.randomUUID()}.svg`;
  // Seed the normal app-icon cache so this test never depends on an external image host.
  await query("insert into app_icon (source, content_type, data) values ($1, $2, $3)", [iconUrl, "image/svg+xml", icon]);
  const client = await createClient(adminApi, { scope, logo_uri: iconUrl });
  const other = await createClient(adminApi, { scope });
  const loginUrl = authorizeUrl(client, { scope, challenge: pkce().challenge });
  const dialog = adminPage.getByRole("dialog");
  const preview = dialog.getByLabel("Sign-in page preview");
  const nameField = dialog.getByLabel("Brand name", { exact: true });
  const footerField = dialog.getByLabel("Brand footer");
  const upload = () => dialog.getByLabel("Brand mark").setInputFiles({ name: "mark.svg", mimeType: "image/svg+xml", buffer: mark });
  async function open() {
    await adminPage.goto(`/en/applications?q=${encodeURIComponent(client.client_id)}`);
    await adminPage.getByRole("button", { name: `Actions for ${client.client_name}` }).click();
    await adminPage.getByRole("menuitem", { name: "Sign-in branding" }).click();
    await expect(nameField).toBeVisible();
  }
  async function save() {
    await dialog.getByRole("button", { name: "Save branding" }).click();
    await expect(dialog).toBeHidden();
  }
  const side = page.getByRole("complementary");
  async function assertSide(name: string, footer: string, hasMark: boolean) {
    await expect(side.getByText(name, { exact: true })).toBeVisible();
    await expect(side.getByText(footer, { exact: true })).toBeVisible();
    const subhead = new URL(page.url()).pathname.startsWith("/cn/")
      ? `登录一次，即可访问与 ${name} 关联的所有应用。`
      : `Sign in once and reach every app connected to ${name}.`;
    await expect(side.getByText(subhead)).toBeVisible();
    await expect(side.locator('img[src*="/mark?"]')).toHaveCount(hasMark ? 1 : 0);
  }
  const defaultFooter = "Secured by Ostiary.";
  await page.goto(loginUrl);
  await assertSide("Ostiary", defaultFooter, false);
  const signedLogin = new URL(page.url());
  await open();
  await upload();
  await save();
  await page.reload();
  await assertSide("Ostiary", defaultFooter, true);
  const markUrl = await side.locator("img").getAttribute("src");
  const response = await page.request.get(markUrl!);
  expect(await response.body()).toEqual(mark);
  expect(response.headers()["content-security-policy"]).toContain("sandbox");
  await open();
  await expect(preview.locator('img[src*="/mark?"]')).toBeVisible();
  await dialog.getByRole("button", { name: "Remove image" }).click();
  await nameField.fill("Library ID");
  await save();
  await page.reload();
  await assertSide("Library ID", defaultFooter, false);
  await open();
  await expect(nameField).toHaveValue("Library ID");
  await nameField.fill("");
  await expect(preview.getByText("Sign in once and reach every app connected to Ostiary.")).toBeVisible();
  await footerField.fill("Library account services");
  await save();
  await page.reload();
  await assertSide("Ostiary", "Library account services", false);
  await open();
  await expect(footerField).toHaveValue("Library account services");
  await footerField.fill("");
  await save();
  await page.reload();
  await assertSide("Ostiary", defaultFooter, false);

  await adminPage.emulateMedia({ colorScheme: "dark" });
  await open();
  await upload();
  await nameField.fill("Library ID");
  await footerField.fill("Library account services");
  for (const scheme of ["Light", "Dark"]) {
    await dialog.getByRole("button", { name: scheme, exact: true }).click();
    await expect(preview.getByText("Library ID", { exact: true })).toBeVisible();
    await expect(preview.getByText("Sign in once and reach every app connected to Library ID.")).toBeVisible();
    await expect(preview.getByText("Library account services")).toBeVisible();
    await expect(preview.locator('img[src^="blob:"]')).toBeVisible();
    await expect(preview.locator(".bg-card")).toHaveCSS("background-color", scheme === "Light" ? "rgb(255, 255, 255)" : "rgb(20, 19, 17)");
    await preview.screenshot({ path: testInfo.outputPath(`preview-${scheme}.png`) });
  }
  await save();
  for (const route of ["login", "signup", "two-factor", "forgot-password", "reset-password", "consent", "select-account"]) {
    await page.goto(`/en/${route}${signedLogin.search}`);
    await assertSide("Library ID", "Library account services", true);
  }
  await page.goto(signedLogin.href);
  const appIcon = page.getByTestId("app-brand-header").locator("img");
  await expect(appIcon).toBeVisible();
  expect(await (await page.request.get((await appIcon.getAttribute("src"))!)).body()).toEqual(icon);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("main").getByText("Library ID", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("Library account services")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("mobile-login.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(authorizeUrl(other, { scope, challenge: pkce().challenge }));
  await assertSide("Ostiary", defaultFooter, false);
  for (const url of ["/en/login", `/en/login?callbackURL=${encodeURIComponent(ADMIN_URL + "/en/applications")}`, `/en/bind-phone${signedLogin.search}`]) {
    await page.goto(url);
    await assertSide("Ostiary", defaultFooter, false);
  }
  await open();
  await dialog.getByRole("button", { name: "Reset to default" }).click();
  await expect(dialog).toBeHidden();
  await page.goto(`/cn/login${signedLogin.search}`);
  await assertSide("Ostiary", "由 Ostiary 保护。", false);
  await open();
  await expect(nameField).toHaveValue("");
  await expect(footerField).toHaveValue("");
  await expect(dialog.getByRole("button", { name: "Remove image" })).toHaveCount(0);
});
