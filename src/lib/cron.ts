import type { NextRequest } from "next/server";

/**
 * Protects scheduled jobs. Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`
 * when CRON_SECRET is configured. Manually triggered jobs can use the same
 * header or the `x-cron-secret` header.
 */
export function isAuthorizedCron(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const authorization = request.headers.get("authorization") ?? "";
  const alt = request.headers.get("x-cron-secret") ?? "";
  return authorization === `Bearer ${secret}` || alt === secret;
}
