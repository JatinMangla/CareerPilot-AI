import { appUrlFor, runDigest } from "@/lib/runDigest";
import { requireSession } from "@/lib/session";

export const runtime = "nodejs";
export const maxDuration = 60;

/** "Send it now" on the Profile page: the daily email, on request. Says whether the schedule is set up. */
export async function POST(req: Request) {
  const denied = await requireSession();
  if (denied) return denied;
  const result = await runDigest({ appUrl: appUrlFor(req), manual: true });
  return Response.json(
    { ...result, scheduled: !!process.env.CRON_SECRET },
    { status: result.status === "failed" ? 502 : 200 }
  );
}
