const MINUTE = 60_000;

export const limits = {
  // per (IP, identifier): guessing passwords against one account
  login: { default: { limit: 10, ttl: 15 * MINUTE } },
  // per IP: stops mass sign-up spam
  register: { default: { limit: 5, ttl: 60 * MINUTE } },
  // per (IP, email): OTP flooding (the OTP itself also has an attempt limit and a cooldown)
  verifyOtp: { default: { limit: 10, ttl: 15 * MINUTE } },
  resendOtp: { default: { limit: 3, ttl: 10 * MINUTE } },
  forgotPassword: { default: { limit: 3, ttl: 10 * MINUTE } },
  // per IP: links carry 256-bit tokens, but each call costs an argon2 hash
  linkPassword: { default: { limit: 10, ttl: 15 * MINUTE } },
  changePassword: { default: { limit: 10, ttl: 15 * MINUTE } },
  refresh: { default: { limit: 30, ttl: MINUTE } },
};