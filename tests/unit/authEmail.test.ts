// Tests for auth email helpers: catching bad addresses before Supabase emails
// them, and the direct call to the resend endpoint missing from supabase-js v1.

jest.mock("../../app/util/supabase", () => ({
  SUPABASE_URL: "https://project.test",
  SUPABASE_ANON_KEY: "anon",
}));

import {
  describeAuthError,
  isEmailNotConfirmedError,
  isValidEmail,
  normalizeEmail,
  resendConfirmationEmail,
  suggestEmailCorrection,
} from "../../app/util/authEmail";

describe("email checks", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Singer@Example.com ")).toBe("singer@example.com");
  });

  it.each(["a@example.com", "first.last+tag@mail.example.co.uk", "o'neil@example.org"])(
    "accepts %s",
    (email) => expect(isValidEmail(email)).toBe(true)
  );

  it.each(["", "singer", "singer@", "@example.com", "singer@example", "a b@example.com",
    "a@b@example.com", "a@example..com", "a@example.com.", "a@example.c"])(
    "rejects '%s'",
    (email) => expect(isValidEmail(email)).toBe(false)
  );

  it("suggests a fix only for known misspelled domains", () => {
    expect(suggestEmailCorrection("singer@gmial.com")).toBe("singer@gmail.com");
    expect(suggestEmailCorrection("singer@gmail.com")).toBeNull();
    expect(suggestEmailCorrection("singer@mycompany.com")).toBeNull();
  });
});

describe("auth errors", () => {
  it("recognises an unconfirmed email", () => {
    expect(isEmailNotConfirmedError({ message: "Email not confirmed" })).toBe(true);
    expect(isEmailNotConfirmedError({ message: "Invalid login credentials" })).toBe(false);
    expect(isEmailNotConfirmedError(null)).toBe(false);
  });

  it("explains rate limits and passes other messages through", () => {
    expect(describeAuthError({ message: "x", status: 429 })).toMatch(/wait/);
    expect(describeAuthError({ message: "Password too short" })).toBe("Password too short");
  });
});

describe("resendConfirmationEmail", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("posts a signup resend for the normalized address", async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as any;
    expect(await resendConfirmationEmail(" A@Example.com ")).toEqual({ error: null });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://project.test/auth/v1/resend");
    expect(init.headers.apikey).toBe("anon");
    expect(JSON.parse(init.body)).toEqual({ type: "signup", email: "a@example.com" });
  });

  it("returns the server's error", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false, status: 429, json: async () => ({ msg: "email rate limit exceeded" }),
    }) as any;
    expect((await resendConfirmationEmail("a@example.com")).error).toEqual({
      message: "email rate limit exceeded", status: 429,
    });
  });

  it("returns an error instead of throwing when offline", async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error("offline")) as any;
    expect((await resendConfirmationEmail("a@example.com")).error?.message).toMatch(/internet/);
  });
});
