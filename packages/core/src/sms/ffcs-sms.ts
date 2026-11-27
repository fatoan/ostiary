import { createHash } from "node:crypto";

import { normalizeChinaPhone } from "@ostiary/core/lib/phone";

export type FfcsConfig = {
  url: string;
  custCode: string;
  spCode: string;
  addSerial?: string;
  signatureId?: string;
  template: string;
};

export function formatFfcsTimestamp(date = new Date()): string {
  const shanghai = new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString();
  return shanghai.slice(0, 10) + shanghai.slice(11, 19);
}

export function buildFfcsForm(config: FfcsConfig & { password: string }, phone: string, content: string, timestamp = formatFfcsTimestamp()) {
  const number = normalizeChinaPhone(phone);
  if (!number) throw new Error("Invalid mainland China mobile number.");
  const fields = {
    cust_code: config.custCode,
    sp_code: config.spCode,
    destMobiles: number.slice(3),
    content,
    timestamp,
    ...(config.addSerial ? { addSerial: config.addSerial } : {}),
    ...(config.signatureId ? { signature_id: config.signatureId } : {}),
  };
  // Java TreeMap orders the ASCII field names by code point. Only nonempty values are signed.
  const signingFields: Record<string, string> = { ...fields, password: config.password };
  const payload = Object.keys(signingFields).sort().filter((key) => signingFields[key]).map((key) => key + signingFields[key]).join("");
  const sign = createHash("md5").update(payload, "utf8").digest("hex").toUpperCase();
  return new URLSearchParams({ ...fields, sign });
}

export function ffcsAccepted(body: string): boolean {
  try {
    const code: unknown = JSON.parse(body)?.respCode;
    return code === "0" || code === 0;
  } catch {
    return false;
  }
}

export async function sendFfcsSms(config: FfcsConfig & { password: string }, phone: string, content: string): Promise<void> {
  const form = buildFfcsForm(config, phone, content);
  let status: number | undefined;
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    status = response.status;
    if (response.ok && ffcsAccepted(await response.text())) return;
  } catch {
    // The transport error can include the URL and the gateway can echo submitted fields.
  }
  console.warn("FFCS SMS delivery failed", { status });
  throw new Error(status === undefined ? "Could not reach the FFCS SMS gateway." : `The FFCS SMS gateway did not accept the message (HTTP ${status}).`);
}

export function formatOtpSmsContent(template: string, code: string, minutes: number): string {
  return template.replaceAll("{code}", code).replaceAll("{minutes}", String(minutes));
}
