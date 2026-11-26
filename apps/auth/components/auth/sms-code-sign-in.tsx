"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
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
import { useAuthErrorMessage } from "@/lib/auth-error-message"

export function SmsCodeSignIn({ callbackURL, captcha: config, onTwoFactor, appContext }: {
  callbackURL: string
  captcha: CaptchaConfig | null
  onTwoFactor: () => void
  appContext?: string
}) {
  const t = useTranslations("auth.smsCode")
  const errorMessage = useAuthErrorMessage()
  const captcha = useCaptcha(config)
  const [phone, setPhone] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState<"send" | "verify" | null>(null)
  const [resendAt, setResendAt] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const contextHeaders = {
    [ADMIN_CALLBACK_HEADER]: callbackURL,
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

  async function send() {
    if (busy || remaining > 0) return
    const phoneNumber = normalizeChinaPhone(phone)
    if (!phoneNumber) return toast.error(t("invalidPhone"))
    const headers = captcha.headers()
    if (!headers) return
    setBusy("send")
    try {
      const { error } = await authClient.phoneNumber.sendOtp({ phoneNumber }, {
        headers: { ...headers, ...contextHeaders },
      })
      if (error) {
        toast.error(captcha.errorMessage(error.code) ?? errorMessage(error, t("sendFailed")))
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
      const { data, error } = await authClient.phoneNumber.verify({ phoneNumber: sentTo, code }, { headers: contextHeaders })
      if (error || !data) {
        toast.error(errorMessage(error, t("verifyFailed")))
        return
      }
      leaving = true
      if ("twoFactorRedirect" in data) onTwoFactor()
      else if (!("redirect" in data && data.redirect)) window.location.assign(callbackURL)
    } catch {
      toast.error(t("verifyFailed"))
    } finally {
      if (!leaving) setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => {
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
              {sentTo && <Button type="submit" disabled={busy !== null || code.length !== SIGN_IN_CODE_LENGTH} loading={busy === "verify"}>{t("verify")}</Button>}
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
