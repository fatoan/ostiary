import { AuthScreen } from "@/components/auth/auth-screen";
import { captchaConfig } from "@ostiary/core/lib/captcha";
import { SignupForm } from "@/components/auth/signup-form";
import { authScreenApp } from "@/lib/app-context";
import { appLinkOf, appShowsProvider, appSocialProviders } from "@/lib/app-links";
import { enabledSocialProviders, googleOneTap } from "@ostiary/core/lib/social-providers";
import { env } from "@ostiary/core/lib/env";
import { isAdminCallback } from "@ostiary/core/lib/sign-in-method-options";
import { currentSignInMethods } from "@ostiary/core/lib/sign-in-methods";
import { currentSmsProvider } from "@ostiary/core/lib/sms-provider";
import { currentAuthPolicy } from "@ostiary/core/lib/auth-policy";

// Providers enabled from the admin console are read at request time.
export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  const [app, providers, policy, methods, sms] = await Promise.all([
    authScreenApp(query),
    enabledSocialProviders(),
    currentAuthPolicy(),
    currentSignInMethods(),
    currentSmsProvider(),
  ]);
  const admin = !app && isAdminCallback(query.callbackURL, env.ADMIN_APP_URL);
  const smsSignUp = !admin && Boolean(sms?.allowSignUp) && app?.smsSignIn !== false;
  // An app whose branding hides Google also gets no One Tap prompt.
  const oneTap = appShowsProvider(app, "google") ? await googleOneTap() : null;

  return (
    <AuthScreen locale={locale} app={app} appIntent="signUp">
      <SignupForm
        socialProviders={appSocialProviders(providers, app)}
        captcha={captchaConfig()}
        oneTap={oneTap}
        appLink={appLinkOf(app)}
        passwordSignUp={policy.passwordSignUp && methods.password}
        smsSignUp={smsSignUp}
        minPasswordLength={policy.minPasswordLength}
      />
    </AuthScreen>
  );
}
