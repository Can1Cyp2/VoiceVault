// app/util/authEmail.ts
// Helpers for the emails Supabase Auth sends (signup confirmation, password reset).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase";

type AuthErrorLike = { message?: string; status?: number } | null | undefined;

// Supabase only allows one auth email per address per minute by default.
export const RESEND_COOLDOWN_SECONDS = 60;

// Common misspellings that would otherwise be accepted and then bounce.
const DOMAIN_TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmaill.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.om": "gmail.com",
  "hotmial.com": "hotmail.com",
  "hotmal.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "hotmail.con": "hotmail.com",
  "outlok.com": "outlook.com",
  "outloo.com": "outlook.com",
  "outlook.con": "outlook.com",
  "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "yahoo.con": "yahoo.com",
  "iclod.com": "icloud.com",
  "icoud.com": "icloud.com",
  "icloud.con": "icloud.com",
};

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const isValidEmail = (email: string): boolean =>
  /^[^\s@,;<>]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*[a-z0-9]$/i.test(email) &&
  !email.includes("..");

/** Returns the corrected address if the domain is a known misspelling, else null. */
export const suggestEmailCorrection = (email: string): string | null => {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1).toLowerCase();
  if (at < 1 || !Object.prototype.hasOwnProperty.call(DOMAIN_TYPOS, domain)) return null;
  return `${email.slice(0, at)}@${DOMAIN_TYPOS[domain]}`;
};

export const isEmailNotConfirmedError = (error: AuthErrorLike): boolean =>
  /email[ _]not[ _]confirmed/i.test(error?.message ?? "");

/** Turns the auth email errors users can hit into something they can act on. */
export const describeAuthError = (error: AuthErrorLike): string => {
  const message = error?.message ?? "";
  if (error?.status === 429 || /rate limit|only request this after/i.test(message)) {
    return "Too many requests right now. Please wait a while and try again.";
  }
  if (/not authorized/i.test(message)) {
    return "We couldn't send an email to that address. Please contact voicevaultcontact@gmail.com for help.";
  }
  return message || "Something went wrong. Please try again.";
};

/**
 * Sends the signup confirmation email again. supabase-js v1 has no
 * auth.resend(), so this calls the Auth endpoint directly.
 */
export const resendConfirmationEmail = async (
  email: string
): Promise<{ error: { message: string; status?: number } | null }> => {
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/resend`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({ type: "signup", email: normalizeEmail(email) }),
    });
    if (response.ok) return { error: null };

    const body = await response.json().catch(() => null);
    return {
      error: {
        message: body?.msg || body?.message || body?.error_description || "",
        status: response.status,
      },
    };
  } catch {
    return { error: { message: "Couldn't connect. Check your internet and try again." } };
  }
};
