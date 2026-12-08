import { sql } from "drizzle-orm";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/admin/common/page-header";
import { AdminSignInProvidersPanel } from "@/components/admin/sign-in-providers/admin-sign-in-providers-panel";
import { BuiltInSignInCard, DefaultLocaleCard, LoginDisplayCard } from "@/components/admin/sign-in-providers/sign-in-settings-cards";
import { loadDefaultLocale } from "@ostiary/core/lib/default-locale";
import { loadLoginDisplaySettings } from "@ostiary/core/lib/login-display";
import { loadSignInMethods } from "@ostiary/core/lib/sign-in-methods";
import { loadSmsProvider, loadSmsProviderAdminView } from "@ostiary/core/lib/sms-provider";
import { loadWechatPhoneProviderAdminView } from "@ostiary/core/lib/wechat-phone-provider";
import { wechatPhoneCallbackURL } from "@ostiary/core/lib/wechat-phone-auth";
import { db } from "@ostiary/core/db/index";
import { account } from "@ostiary/core/db/schema";
import { brand } from "@ostiary/core/lib/brand";
import { env } from "@ostiary/core/lib/env";
import { listSocialProviderSettings } from "@ostiary/core/lib/social-providers";
import { requireAdminSession } from "@/lib/require-admin-session";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "admin.pages.signInProviders" });
  return { title: t("title"), description: t("description", { name: brand.name }) };
}

export default async function AdminSignInProvidersPage({ params }: { params: Promise<{ locale: string }> }) {
  await requireAdminSession();
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "admin.pages.signInProviders" });
  const [methods, loginDisplay, defaultLocale, sms, smsRuntime, wechatPhone, providers, linked] = await Promise.all([
    loadSignInMethods(),
    loadLoginDisplaySettings(),
    loadDefaultLocale(),
    loadSmsProviderAdminView(),
    loadSmsProvider(),
    loadWechatPhoneProviderAdminView(),
    listSocialProviderSettings(),
    db
      .select({ providerId: account.providerId, count: sql<number>`count(*)::int` })
      .from(account)
      .groupBy(account.providerId),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} description={t("description", { name: brand.name })} />
      <BuiltInSignInCard initial={methods} />
      <LoginDisplayCard initial={loginDisplay} />
      <DefaultLocaleCard initial={defaultLocale} />
      <AdminSignInProvidersPanel
        sms={sms}
        smsAvailable={Boolean(smsRuntime)}
        wechatPhone={wechatPhone}
        wechatPhoneCallbackURL={env.AUTH_APP_URL ? wechatPhoneCallbackURL(env.AUTH_APP_URL) : ""}
        authAppUrl={env.AUTH_APP_URL ?? ""}
        providers={providers.map((p) => ({
          ...p,
          updatedAt: p.updatedAt?.toISOString() ?? null,
          linkedAccounts: linked.find((l) => l.providerId === p.id)?.count ?? 0,
        }))}
      />
    </div>
  );
}
