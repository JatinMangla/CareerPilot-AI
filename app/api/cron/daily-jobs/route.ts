import { safeEqual } from "@/lib/auth";
import { appUrlFor, runDigest } from "@/lib/runDigest";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The daily job email, started by Vercel at 02:30 UTC, 8 AM in India (vercel.json).
 * On the Hobby plan it can start up to an hour late.
 *
 * There is no session here, so proxy.ts lets the path through and this checks the
 * secret Vercel sends with every scheduled request. With no CRON_SECRET set nothing
 * may run it.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.get("authorization") || "", `Bearer ${secret}`)) {
    return Response.json({ error: "Not authenticated" }, { status: 401 });
  }
  const result = await runDigest({ appUrl: appUrlFor(req) });
  return Response.json(result, { status: result.status === "failed" ? 502 : 200 });
}
