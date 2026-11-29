"use client"

import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { Button } from "@ostiary/core/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@ostiary/core/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@ostiary/core/components/ui/field"
import { Input } from "@ostiary/core/components/ui/input"
import type { CaptchaConfig } from "@ostiary/core/lib/captcha-providers"
import { normalizeChinaPhone } from "@ostiary/core/lib/phone"
import { ADMIN_CALLBACK_HEADER, SMS_APP_CONTEXT_HEADER } from "@ostiary/core/lib/sign-in-method-options"
import { SIGN_IN_CODE_LENGTH } from "@ostiary/core/lib/sign-in-code"
import { useCaptcha } from "@/components/auth/captcha"
import { authClient } from "@/lib/auth-client"
import { useAuthErrorMessage, type AuthClientError } from "@/lib/auth-error-message"

type Binding = { ticket: string; nickname?: string; avatar?: string; retry: string }
type SignInProps = { title: string; callbackURL: string; onTwoFactor: () => void; appContext?: string; binding?: never }
type BindingProps = { title?: never; binding: Binding; callbackURL?: never; onTwoFactor?: never; appContext?: never }

async function bindingRequest(endpoint: "send-code" | "complete", body: Record<string, string>, headers?: HeadersInit) {
  const requestHeaders = new Headers(headers)
  requestHeaders.set("Content-Type", "application/json")
  const response = await fetch(`/api/auth/wechat-phone/${endpoint}`, { method: "POST", headers: requestHeaders, body: JSON.stringify(body) })
  const data = await response.json()
  const error: AuthClientError = response.ok ? null : { ...data, status: response.status }
  return { response, data, error }
}

export function SmsCodeSignIn({ title, callbackURL, captcha: config, onTwoFactor, appContext, binding }:
  { captcha: CaptchaConfig | null } & (SignInProps | BindingProps)
) {
  const t = useTranslations("auth.smsCode")
  const tw = useTranslations("auth.wechatPhone")
  const locale = useLocale()
  const errorMessage = useAuthErrorMessage()
  const captcha = useCaptcha(config)
  const [phone, setPhone] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState<"send" | "verify" | null>(null)
  const [resendAt, setResendAt] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const [expired, setExpired] = useState(false)
  const contextHeaders = {
    ...(callbackURL ? { [ADMIN_CALLBACK_HEADER]: callbackURL } : {}),
    ...(appContext ? { [SMS_APP_CONTEXT_HEADER]: appContext } : {}),
  }

  useEffect(() => {
    if (!resendAt) return
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000))
      setRemaining(seconds)
      if (seconds === 0) window.clearInterval(timer)
    }, 250)
    return () => window.clearInterval(timer)
  }, [resendAt])

  function bindingError(error: AuthClientError, fallback: string) {
    if (error?.code === "WECHAT_PHONE_INVALID_TICKET" || error?.code === "WECHAT_PHONE_UNAVAILABLE") setExpired(true)
    toast.error(captcha.errorMessage(error?.code) ?? errorMessage(error, fallback, {
      WECHAT_PHONE_INVALID_TICKET: tw("expired"),
      WECHAT_PHONE_INVALID_CODE: t("verifyFailed"),
      WECHAT_PHONE_SIGN_UP_DISABLED: tw("signUpDisabled"),
      WECHAT_PHONE_BINDING_CONFLICT: tw("bindingChanged"),
      WECHAT_PHONE_RESEND_TOO_SOON: tw("resendTooSoon"),
    }))
  }

  async function send() {
    if (busy || remaining > 0) return
    const phoneNumber = normalizeChinaPhone(phone)
    if (!phoneNumber) return toast.error(t("invalidPhone"))
    const headers = captcha.headers()
    if (!headers) return
    setBusy("send")
    try {
      const { error } = binding
        ? await bindingRequest("send-code", { ticket: binding.ticket, phoneNumber }, headers)
        : await authClient.phoneNumber.sendOtp({ phoneNumber }, { headers: { ...headers, ...contextHeaders } })
      if (error) {
        if (binding) bindingError(error, t("sendFailed"))
        else toast.error(captcha.errorMessage(error.code) ?? errorMessage(error, t("sendFailed")))
        return
      }
      setSentTo(phoneNumber)
      setCode("")
      setRemaining(60)
      setResendAt(Date.now() + 60_000)
    } catch {
      toast.error(t("sendFailed"))
    } finally {
      setBusy(null)
      captcha.reset()
    }
  }

  async function verify() {
    if (!sentTo || code.length !== SIGN_IN_CODE_LENGTH) return
    setBusy("verify")
    let leaving = false
    try {
      if (binding) {
        const { data, error, response } = await bindingRequest("complete", { ticket: binding.ticket, phoneNumber: sentTo, code })
        if (error) return bindingError(error, t("verifyFailed"))
        if (data.twoFactorRedirect) {
          const twoFactor = new URL(`/${locale}/two-factor`, window.location.origin)
          const resume = response.headers.get("x-ostiary-wechat-resume")
          if (resume) twoFactor.searchParams.set("callbackURL", resume)
          window.location.assign(twoFactor.href)
        } else if (typeof data.redirectTo === "string") {
          window.location.assign(data.redirectTo)
        } else {
          return bindingError(null, t("verifyFailed"))
        }
        leaving = true
        return
      }
      const { data, error } = await authClient.phoneNumber.verify({ phoneNumber: sentTo, code }, { headers: contextHeaders })
      if (error || !data) {
        toast.error(errorMessage(error, t("verifyFailed")))
        return
      }
      leaving = true
      if ("twoFactorRedirect" in data) onTwoFactor?.()
      else if (callbackURL && !("redirect" in data && data.redirect)) window.location.assign(callbackURL)
    } catch {
      toast.error(t("verifyFailed"))
    } finally {
      if (!leaving) setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{binding ? tw("title") : title}</CardTitle>
        <CardDescription>{binding ? tw("description") : t("description")}</CardDescription>
        {binding && (binding.avatar || binding.nickname) && (
          <div className="flex items-center gap-3 pt-2 text-sm font-medium">
            {/* eslint-disable-next-line @next/next/no-img-element -- WeChat hosts verified avatar URLs. */}
            {binding.avatar && <img src={binding.avatar} alt="" className="size-10 rounded-full" referrerPolicy="no-referrer" />}
            {binding.nickname && <bdi>{binding.nickname}</bdi>}
          </div>
        )}
      </CardHeader>
      <CardContent>
        {expired && <p role="alert" className="text-sm text-destructive">{tw("expired")}</p>}
        {!expired && <form onSubmit={(event) => {
          event.preventDefault()
          void (sentTo ? verify() : send())
        }}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="sms-phone">{t("phone")}</FieldLabel>
              <Input id="sms-phone" type="tel" autoComplete="tel" placeholder="+86 138 0013 8000"
                value={phone} onChange={(event) => { setPhone(event.target.value); setSentTo(null); setCode("") }}
                required disabled={busy !== null} />
            </Field>
            {sentTo && (
              <Field>
                <FieldLabel htmlFor="sms-code">{t("code")}</FieldLabel>
                <Input id="sms-code" inputMode="numeric" autoComplete="one-time-code" required
                  value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, SIGN_IN_CODE_LENGTH))}
                  disabled={busy !== null} />
              </Field>
            )}
            {remaining === 0 ? captcha.widget : null}
            <Field>
              <Button type={sentTo ? "button" : "submit"} variant={sentTo ? "outline" : "default"}
                disabled={busy !== null || remaining > 0} loading={busy === "send"}
                onClick={sentTo ? () => void send() : undefined}>
                {remaining > 0 ? t("resendIn", { seconds: remaining }) : t(sentTo ? "resend" : "send")}
              </Button>
              {sentTo && <Button type="submit" disabled={busy !== null || code.length !== SIGN_IN_CODE_LENGTH} loading={busy === "verify"}>{binding ? tw("complete") : t("verify")}</Button>}
            </Field>
          </FieldGroup>
        </form>}
        {binding && <Button asChild variant="ghost" className="mt-3"><a href={binding.retry}>{tw("retry")}</a></Button>}
      </CardContent>
    </Card>
  )
}
