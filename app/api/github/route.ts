import { requireSession } from "@/lib/session";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Reads a public GitHub profile and its repositories.
 *
 * Uses GitHub's public REST API — recruiters see exactly this view, which is the
 * point of the audit. No token is needed, but unauthenticated calls are limited to
 * 60/hour per IP, and on Vercel that IP is shared with other people's functions.
 * An optional GITHUB_TOKEN with no scopes raises it to 5,000 without changing what
 * is visible, since a token with no scopes reads public data only.
 */

const GH = "https://api.github.com";
const GH_TIMEOUT_MS = 12_000;
/** Each is a request against the 60 an hour, and prompt tokens. */
const README_LIMIT = 6;
const README_CHARS = 600;

function usernameFrom(input: string): string {
  const raw = (input || "").trim();
  const match = raw.match(/github\.com\/([^/?#]+)/i);
  return (match ? match[1] : raw).replace(/^@/, "").trim();
}

export async function POST(req: Request) {
  const denied = await requireSession();
  if (denied) return denied;
  const { username: raw } = await req.json().catch(() => ({ username: "" }));
  const username = usernameFrom(raw);

  if (!username || !/^[A-Za-z0-9-]{1,39}$/.test(username)) {
    return Response.json(
      { error: "Enter a GitHub username or profile URL." },
      { status: 400 }
    );
  }

  const token = process.env.GITHUB_TOKEN?.trim();
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "CareerPilot-AI",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  try {
    const get = (path: string, accept?: string) =>
      fetch(`${GH}${path}`, {
        headers: accept ? { ...headers, Accept: accept } : headers,
        cache: "no-store",
        signal: AbortSignal.timeout(GH_TIMEOUT_MS),
      });
    const [profileRes, reposRes] = await Promise.all([
      get(`/users/${username}`),
      get(`/users/${username}/repos?sort=updated&per_page=30&type=owner`),
    ]);

    if (profileRes.status === 404) {
      return Response.json({ error: `No public GitHub user "${username}".` }, { status: 404 });
    }
    // GitHub answers a rate limit with either status.
    if (profileRes.status === 403 || profileRes.status === 429) {
      return Response.json(
        { error: "GitHub's rate limit was reached. Try again in a little while." },
        { status: 429 }
      );
    }
    if (!profileRes.ok) {
      return Response.json(
        { error: `GitHub returned ${profileRes.status}.` },
        { status: 502 }
      );
    }

    // Not an empty list: that was audited as a profile with no work on it.
    if (!reposRes.ok) {
      return Response.json(
        { error: "GitHub did not return the repositories. Try again in a little while." },
        { status: 502 }
      );
    }

    const p = await profileRes.json();
    const rawRepos: any[] = await reposRes.json();

    /*
     * The audit judges READMEs, and used to do it without ever having seen one.
     * The repos a visitor is likeliest to open: most starred, then most recent.
     * null means it could not be read, which is not the same as not having one.
     */
    const looked = rawRepos
      .filter((r) => !r.fork)
      .sort((a, b) => b.stargazers_count - a.stargazers_count)
      .slice(0, README_LIMIT);
    const readmes = new Map<string, string | null>();
    await Promise.all(
      looked.map(async (r) => {
        try {
          const res = await get(`/repos/${username}/${encodeURIComponent(r.name)}/readme`, "application/vnd.github.raw+json");
          readmes.set(r.name, res.ok ? (await res.text()).slice(0, README_CHARS) : res.status === 404 ? "" : null);
        } catch {
          readmes.set(r.name, null);
        }
      })
    );

    const repos = rawRepos
      .filter((r) => !r.fork)
      .map((r) => ({
        name: r.name,
        description: r.description || "",
        language: r.language || "",
        stars: r.stargazers_count,
        topics: r.topics || [],
        homepage: r.homepage || "",
        hasDescription: !!r.description,
        hasHomepage: !!r.homepage,
        // Absent when it was not looked at, so the audit does not guess.
        ...(typeof readmes.get(r.name) === "string"
          ? { hasReadme: !!readmes.get(r.name), readmeStart: readmes.get(r.name) }
          : {}),
        updatedAt: r.updated_at,
        url: r.html_url,
        size: r.size,
      }));

    return Response.json({
      profile: {
        login: p.login,
        name: p.name || "",
        bio: p.bio || "",
        company: p.company || "",
        location: p.location || "",
        blog: p.blog || "",
        publicRepos: p.public_repos,
        followers: p.followers,
        createdAt: p.created_at,
        avatar: p.avatar_url,
        url: p.html_url,
        hasBio: !!p.bio,
        hasBlog: !!p.blog,
      },
      repos,
      forkCount: rawRepos.filter((r) => r.fork).length,
    });
  } catch (err: any) {
    console.error("[github] fetch failed", err?.message);
    return Response.json({ error: "Couldn't reach GitHub. Try again in a moment." }, { status: 502 });
  }
}
