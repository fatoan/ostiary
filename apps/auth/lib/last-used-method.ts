"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";

import type { SocialProviderOption } from "@ostiary/core/lib/social-provider-meta";
import type { SignInMethods } from "@ostiary/core/lib/sign-in-method-options";
import { authClient } from "@/lib/auth-client";

/** The hint and the setting that makes each built-in method available. */
const builtInHints = {
  email: { setting: "password", key: "lastUsedHintEmail" },
  username: { setting: "password", key: "lastUsedHintUsername" },
  passkey: { setting: "passkey", key: "lastUsedHintPasskey" },
  "email-otp": { setting: "emailOtp", key: "lastUsedHintEmailCode" },
} as const;

function builtInHint(method: string) {
  return Object.hasOwn(builtInHints, method) ? builtInHints[method as keyof typeof builtInHints] : null;
}

/** The cookie does not change while the login page is open. */
function subscribeNever() {
  return () => {};
}

function readLastUsedMethod(): string | null {
  return authClient.getLastUsedLoginMethod() ?? null;
}

function decodeMethod(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * The sign-in method this browser used last (Better Auth's last-login-method cookie),
 * with a hint when that method is available and has wording on this page.
 */
export function useLastUsedMethod(methods: SignInMethods, socialProviders: SocialProviderOption[]): {
  lastUsedMethod: string | null;
  lastUsedHint: string | null;
} {
  const t = useTranslations("auth.login");
  // A cookie: read in the browser only (none on the server render, so no hydration mismatch).
  const raw = useSyncExternalStore(subscribeNever, readLastUsedMethod, () => null);
  const lastUsedMethod = raw ? decodeMethod(raw) : null;

  if (!lastUsedMethod) return { lastUsedMethod, lastUsedHint: null };
  const hint = builtInHint(lastUsedMethod);
  if (hint) {
    return methods[hint.setting]
      ? { lastUsedMethod, lastUsedHint: t(hint.key) }
      : { lastUsedMethod: null, lastUsedHint: null };
  }
  const provider = socialProviders.find((p) => p.id === lastUsedMethod);
  return {
    lastUsedMethod: provider?.id ?? null,
    lastUsedHint: provider ? t("lastUsedHintOther", { method: provider.name }) : null,
  };
}
