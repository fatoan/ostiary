import { isPlaceholderEmail, normalizeChinaPhone } from "@ostiary/core/lib/phone";

type ClaimUser = {
  email: string;
  emailVerified?: boolean | null;
  name: string;
  image?: string | null;
  username?: unknown;
  phoneNumber?: unknown;
  phoneNumberVerified?: unknown;
};

export const PHONE_CLAIMS = ["phone_number", "phone_number_verified", "preferred_username"];

export function phoneClaims(user: ClaimUser, scopes: readonly string[]) {
  if (!scopes.some((scope) => scope === "openid" || scope === "profile" || scope === "phone")) return {};
  const phone = user.phoneNumberVerified === true && typeof user.phoneNumber === "string" && normalizeChinaPhone(user.phoneNumber);
  if (!phone) return {};
  const username = typeof user.username === "string" && user.username.trim();
  return {
    phone_number: phone,
    phone_number_verified: true,
    ...(username || isPlaceholderEmail(user.email) ? { preferred_username: username || phone } : {}),
  };
}

export function idTokenIdentityClaims(user: ClaimUser, scopes: readonly string[]) {
  return {
    ...(scopes.includes("profile") ? { name: user.name, ...(user.image ? { picture: user.image } : {}) } : {}),
    ...(scopes.includes("email") && !isPlaceholderEmail(user.email) ? { email: user.email, email_verified: Boolean(user.emailVerified) } : {}),
    ...phoneClaims(user, scopes),
  };
}

/** Better Auth emits standard email claims on UserInfo before it merges custom claims. */
export function withoutPlaceholderEmail<T extends Record<string, unknown>>(claims: T): T {
  if (typeof claims.email !== "string" || !isPlaceholderEmail(claims.email)) return claims;
  const clean = { ...claims };
  delete clean.email;
  delete clean.email_verified;
  return clean;
}
