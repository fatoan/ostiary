export const ADMIN_CALLBACK_HEADER = "x-ostiary-admin-callback";
export const SMS_APP_CONTEXT_HEADER = "x-ostiary-app-context";

export const DEFAULT_SIGN_IN_METHODS = { password: true, passkey: true, emailOtp: true };
export type SignInMethods = typeof DEFAULT_SIGN_IN_METHODS;

const ENDPOINT_METHOD: Readonly<Record<string, keyof SignInMethods>> = {
  "/sign-in/email": "password",
  "/sign-in/username": "password",
  "/sign-up/email": "password",
  "/passkey/verify-authentication": "passkey",
  "/email-otp/send-verification-otp": "emailOtp",
  "/sign-in/email-otp": "emailOtp",
};

export function signInMethod(path: string): keyof SignInMethods | undefined {
  return Object.hasOwn(ENDPOINT_METHOD, path) ? ENDPOINT_METHOD[path] : undefined;
}

export function isAdminCallback(value: unknown, adminUrl: string | undefined): boolean {
  if (typeof value !== "string" || !adminUrl) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && url.origin === new URL(adminUrl).origin;
  } catch {
    return false;
  }
}

export function allowsAdminSignInFallback(path: string, input: {
  adminCallback: boolean;
  hasAppContext: boolean;
}): boolean {
  return input.adminCallback && !input.hasAppContext &&
    (path === "/sign-in/email" || path === "/sign-in/username" || path === "/passkey/verify-authentication");
}
