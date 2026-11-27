import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { generateRandomString } from "better-auth/crypto";
import { and, asc, eq, gt, like, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@ostiary/core/db/index";
import { account, oauthClient, oauthClientBranding, user, verification } from "@ostiary/core/db/schema";
import { env } from "@ostiary/core/lib/env";
import { phoneDisplayName } from "@ostiary/core/lib/phone";
import { joinPublicOrganization } from "@ostiary/core/lib/public-organization-membership";
import { resolveSafeRedirect } from "@ostiary/core/lib/safe-redirect";
import { SIGN_IN_CODE_LENGTH, SIGN_IN_CODE_MINUTES } from "@ostiary/core/lib/sign-in-code";
import { sendSmsOtp } from "@ostiary/core/lib/sms-provider";
import type { SettingsTransaction } from "@ostiary/core/lib/app-settings";
import type { currentWechatPhoneProvider } from "@ostiary/core/lib/wechat-phone-provider";
import { makeEvent, userSnapshot } from "@ostiary/core/lib/webhooks/events";
import { enqueueWebhookEvents } from "@ostiary/core/lib/webhooks/outbox";

export const WECHAT_PHONE_PROVIDER = "wechat-phone";
export const WECHAT_PHONE_PATH = `/api/auth/${WECHAT_PHONE_PROVIDER}`;
const LIFETIME_MS = 10 * 60_000;
const RESEND_MS = 60_000;
const PREFIX = "ostiary:wechat-phone:";
const ATTEMPTS = 3;

export const wechatPhoneToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const newWechatPhoneToken = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const rowId = (type: "state" | "ticket" | "otp", token: string) => `${PREFIX}${type}:${digest(token)}`;

const stateSchema = z.object({
  browser: z.string(),
  appId: z.string(),
  locale: z.string(),
  callback: z.string(),
  retry: z.string(),
  clientId: z.string().nullable(),
});
const identitySchema = z.object({
  openid: z.string().min(1).max(256),
  unionid: z.string().min(1).max(256).optional(),
  nickname: z.string().max(640).optional(),
  avatar: z.string().max(2048).optional(),
});
const ticketSchema = stateSchema.extend({ identity: identitySchema, previousBinding: z.string().nullable() });
const otpSchema = z.object({ phone: z.string(), hash: z.string().regex(/^[a-f0-9]{64}$/), attempts: z.number().int(), sent: z.boolean() });
type FlowState = z.infer<typeof stateSchema>;
type Ticket = z.infer<typeof ticketSchema>;
type Provider = NonNullable<Awaited<ReturnType<typeof currentWechatPhoneProvider>>>;
type AccountUser = typeof user.$inferSelect;

function readValue<T>(schema: z.ZodType<T>, value: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The browser can resume the OP's authorization endpoint, which revalidates the RP redirect. */
export function wechatPhoneCallbackTarget(raw: string, baseURL: string): string | null {
  const url = resolveSafeRedirect(raw, { origin: baseURL });
  if (!url || url.pathname.startsWith("//")) return null;
  if (/^\/api(?:\/|$)/i.test(url.pathname) && url.pathname !== "/api/auth/oauth2/authorize") return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

export async function appAllowsWechatPhone(clientId: string | null, connection: Pick<typeof db, "select"> = db) {
  if (!clientId) return true;
  const [row] = await connection.select({ disabled: oauthClient.disabled, allowed: oauthClientBranding.wechatPhoneSignIn })
    .from(oauthClient).leftJoin(oauthClientBranding, eq(oauthClientBranding.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId)).limit(1);
  return Boolean(row && !row.disabled && row.allowed !== false);
}

export function wechatPhoneBrowserCookie(baseURL: string) {
  const secure = new URL(baseURL).protocol === "https:";
  return { name: `${secure ? "__Host-" : ""}ostiary.wechat_phone_browser`, secure };
}

export function wechatPhoneCallbackURL(baseURL: string): string {
  return new URL(`${WECHAT_PHONE_PATH}/callback`, baseURL).href;
}

export async function startWechatPhone(state: Omit<FlowState, "browser">, browser: string, baseURL: string) {
  const token = newWechatPhoneToken();
  const now = new Date();
  await db.delete(verification).where(and(like(verification.id, `${PREFIX}%`), lt(verification.expiresAt, now)));
  const id = rowId("state", token);
  await db.insert(verification).values({ id, identifier: id, value: JSON.stringify({ ...state, browser: digest(browser) }), expiresAt: new Date(now.getTime() + LIFETIME_MS) });
  const url = new URL("https://open.weixin.qq.com/connect/qrconnect");
  url.search = new URLSearchParams({ appid: state.appId, redirect_uri: wechatPhoneCallbackURL(baseURL), response_type: "code", scope: "snsapi_login", state: token }).toString();
  url.hash = "wechat_redirect";
  return url.href;
}

export function matchesWechatBrowser(value: unknown): value is string {
  return wechatPhoneToken.safeParse(value).success;
}

export async function consumeWechatPhoneState(token: string, browser: string) {
  const [row] = await db.delete(verification).where(and(eq(verification.id, rowId("state", token)),
    gt(verification.expiresAt, new Date()), sql`${verification.value}::jsonb ->> 'browser' = ${digest(browser)}`,
  )).returning({ value: verification.value });
  return row ? readValue(stateSchema, row.value) : null;
}

function avatarURL(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.port || url.username || url.password || !url.hostname.endsWith(".qlogo.cn")) return;
    url.protocol = "https:";
    url.hash = "";
    return url.href;
  } catch {
    return;
  }
}

async function wechatRequest(path: string, params: Record<string, string>) {
  const url = new URL(path, "https://api.weixin.qq.com");
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error("WeChat request failed");
  return response.json() as Promise<unknown>;
}

const accessTokenSchema = z.object({ access_token: z.string().min(1).max(2048), openid: identitySchema.shape.openid, unionid: identitySchema.shape.unionid });
const profileSchema = identitySchema.pick({ openid: true, unionid: true }).extend({ nickname: z.string().optional(), headimgurl: z.string().max(2048).optional() });

export async function fetchWechatPhoneIdentity(code: string, provider: Pick<Provider, "appId" | "appSecret">) {
  try {
    const token = accessTokenSchema.parse(await wechatRequest("/sns/oauth2/access_token", {
      appid: provider.appId, secret: provider.appSecret, code, grant_type: "authorization_code",
    }));
    const profile = profileSchema.parse(await wechatRequest("/sns/userinfo", { access_token: token.access_token, openid: token.openid }));
    if (profile.openid !== token.openid || (token.unionid && profile.unionid && token.unionid !== profile.unionid)) return null;
    const nickname = profile.nickname?.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
    return { openid: token.openid, unionid: profile.unionid ?? token.unionid, nickname: nickname ? [...nickname].slice(0, 160).join("") : undefined, avatar: avatarURL(profile.headimgurl) };
  } catch {
    // Fetch and parse errors can contain the token, code or secret.
    return null;
  }
}

async function findBinding(openid: string, connection: Pick<typeof db, "select"> = db) {
  const [row] = await connection.select({ bindingId: account.id, owner: user }).from(account)
    .innerJoin(user, eq(account.userId, user.id))
    .where(and(eq(account.providerId, WECHAT_PHONE_PROVIDER), eq(account.accountId, openid))).limit(1);
  return row;
}

export async function resolveWechatPhoneIdentity(state: FlowState, identity: z.infer<typeof identitySchema>) {
  const existing = await findBinding(identity.openid);
  if (existing?.owner.phoneNumberVerified && existing.owner.phoneNumber) return { owner: existing.owner };
  const ticket = newWechatPhoneToken();
  const id = rowId("ticket", ticket);
  const value: Ticket = { ...state, identity, previousBinding: existing?.bindingId ?? null };
  await db.insert(verification).values({ id, identifier: id, value: JSON.stringify(value), expiresAt: new Date(Date.now() + LIFETIME_MS) });
  return { ticket };
}

function activeRow(id: string) {
  return and(eq(verification.id, id), gt(verification.expiresAt, new Date()));
}

async function readTicket(token: string, browser: string, provider: Provider, tx?: SettingsTransaction) {
  const query = (tx ?? db).select().from(verification).where(activeRow(rowId("ticket", token))).limit(1);
  const [row] = tx ? await query.for("update") : await query;
  const ticket = row && readValue(ticketSchema, row.value);
  if (!ticket || ticket.browser !== digest(browser) || ticket.appId !== provider.appId) return null;
  if (!(await appAllowsWechatPhone(ticket.clientId, tx))) return null;
  return { ticket, row };
}

export async function wechatPhoneTicketDetails(token: string, browser: string, provider: Provider) {
  const found = await readTicket(token, browser, provider);
  if (!found) return null;
  const { nickname, avatar } = found.ticket.identity;
  return { nickname, avatar, retry: found.ticket.retry };
}

function otpHash(token: string, phone: string, code: string) {
  return createHmac("sha256", env.BETTER_AUTH_SECRET).update(`${PREFIX}${token}:${phone}:${code}`).digest("hex");
}

export async function sendWechatPhoneCode(token: string, browser: string, phone: string, provider: Provider) {
  const id = rowId("otp", token);
  const code = generateRandomString(SIGN_IN_CODE_LENGTH, "0-9");
  const otp = { phone, hash: otpHash(token, phone, code), attempts: 0, sent: false };
  const pending = JSON.stringify(otp);
  const reserved = await db.transaction(async (tx) => {
    const found = await readTicket(token, browser, provider, tx);
    if (!found) return "invalidTicket" as const;
    const [existing] = await tx.select({ createdAt: verification.createdAt }).from(verification).where(eq(verification.id, id));
    const now = new Date();
    if (existing && now.getTime() - existing.createdAt.getTime() < RESEND_MS) return "resendTooSoon" as const;
    const expiresAt = new Date(Math.min(now.getTime() + SIGN_IN_CODE_MINUTES * 60_000, found.row.expiresAt.getTime()));
    const fields = { value: pending, createdAt: now, expiresAt };
    await tx.insert(verification).values({ id, identifier: id, ...fields }).onConflictDoUpdate({ target: verification.id, set: fields });
    return null;
  });
  if (reserved) return reserved;
  const pendingRow = and(eq(verification.id, id), eq(verification.value, pending));
  try {
    await sendSmsOtp(provider.sms, phone, code);
  } catch {
    await db.delete(verification).where(pendingRow);
    return "deliveryFailed" as const;
  }
  const [sent] = await db.update(verification).set({ value: JSON.stringify({ ...otp, sent: true }) })
    .where(and(pendingRow, activeRow(id))).returning({ id: verification.id });
  return sent ? null : "invalidTicket" as const;
}

function banned(owner: AccountUser) {
  return owner.banned && (!owner.banExpires || owner.banExpires > new Date());
}

export async function completeWechatPhoneBinding(token: string, browser: string, phone: string, code: string, provider: Provider) {
  return db.transaction(async (tx) => {
    const found = await readTicket(token, browser, provider, tx);
    if (!found) return { error: "invalidTicket" } as const;
    const id = rowId("otp", token);
    const [row] = await tx.select().from(verification).where(activeRow(id)).for("update");
    const otp = row && readValue(otpSchema, row.value);
    if (!otp?.sent || otp.attempts >= ATTEMPTS) return { error: "invalidCode" } as const;
    const valid = otp.phone === phone && timingSafeEqual(Buffer.from(otp.hash, "hex"), Buffer.from(otpHash(token, phone, code), "hex"));
    if (!valid) {
      await tx.update(verification).set({ value: JSON.stringify({ ...otp, attempts: otp.attempts + 1 }) }).where(eq(verification.id, id));
      return { error: "invalidCode" } as const;
    }
    await tx.delete(verification).where(eq(verification.id, id));

    const { ticket } = found;
    const { openid, nickname, avatar } = ticket.identity;
    // Different tickets for one WeChat identity cannot race to claim it. The user row also
    // serializes replacements from different identities for a single verified number.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${PREFIX}openid:${openid}`}, 0))`);
    const existing = await findBinding(openid, tx);
    const phoneOwner = eq(user.phoneNumber, phone);
    const owners = await tx.select().from(user).where(existing ? or(phoneOwner, eq(user.id, existing.owner.id)) : phoneOwner)
      .orderBy(asc(user.id)).for("update");
    let owner = owners.find((candidate) => candidate.phoneNumber === phone);
    if (existing && existing.owner.id !== owner?.id) {
      const previousOwner = owners.find((candidate) => candidate.id === existing.owner.id);
      if (existing.bindingId !== ticket.previousBinding || previousOwner?.phoneNumberVerified) return { error: "bindingConflict" } as const;
    }
    if (!owner && !provider.allowSignUp) return { error: "signUpDisabled" } as const;
    let created = false;
    if (!owner) {
      [owner] = await tx.insert(user).values({
        id: randomUUID(), phoneNumber: phone, phoneNumberVerified: true, email: `${phone.slice(1)}@phone.invalid`,
        emailVerified: false, name: nickname || phoneDisplayName(phone), image: avatar, role: "user",
      }).onConflictDoNothing().returning();
      created = Boolean(owner);
      if (!owner) [owner] = await tx.select().from(user).where(eq(user.phoneNumber, phone)).for("update");
      if (!owner) return { error: "bindingConflict" } as const;
    }
    if (banned(owner)) return { error: "accountUnavailable" } as const;
    if (!owner.phoneNumberVerified) {
      await tx.update(user).set({ phoneNumberVerified: true }).where(eq(user.id, owner.id));
      owner.phoneNumberVerified = true;
    }
    if (existing?.owner.id !== owner.id) {
      if (existing) await tx.delete(account).where(eq(account.id, existing.bindingId));
      await tx.delete(account).where(and(eq(account.userId, owner.id), eq(account.providerId, WECHAT_PHONE_PROVIDER)));
      await tx.insert(account).values({ id: randomUUID(), userId: owner.id, accountId: openid, providerId: WECHAT_PHONE_PROVIDER, updatedAt: new Date() });
    }
    if (created) {
      await joinPublicOrganization(tx, [owner.id]);
      await enqueueWebhookEvents(tx, [makeEvent("user.created", { user: userSnapshot(owner) })]);
    }
    await tx.delete(verification).where(eq(verification.id, found.row.id));
    return { owner, created, callback: ticket.callback } as const;
  });
}
