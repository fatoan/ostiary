const MAINLAND_E164 = /^\+861[3-9]\d{9}$/;

export function normalizeChinaPhone(input: string): string | null {
  const number = input.replace(/[\s-]/g, "");
  const e164 = number.startsWith("+") ? number : number.startsWith("86") ? `+${number}` : `+86${number}`;
  return MAINLAND_E164.test(e164) ? e164 : null;
}

export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return email?.trim().toLowerCase().endsWith("@phone.invalid") ?? false;
}

export function phoneDisplayName(e164: string): string {
  return `${e164.slice(3, 6)}****${e164.slice(-4)}`;
}

export function displayEmail(email: string): string {
  return isPlaceholderEmail(email) ? "" : email;
}
