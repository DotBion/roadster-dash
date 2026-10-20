/**
 * Private usage counters. POST { event: 'visit' | 'start' | 'share', id, ref? } records
 * anonymous events (the id is a random per-browser token; unique counts use Redis HyperLogLog,
 * so they are approximate to within about 1%). A visit with ref "share" also counts as a
 * visit that arrived from a shared link. GET requires `Authorization: Bearer <STATS_KEY>` or
 * `?key=<STATS_KEY>` and returns totals plus a daily breakdown.
 * Uses the same Upstash Redis credentials as the leaderboard.
 */

const PREFIX = 'roadster:stats';
const DAY_TTL = 60 * 60 * 24 * 120;
const EVENTS = ['visit', 'start', 'share'] as const;
type StatEvent = (typeof EVENTS)[number];

type Command = (string | number)[];
export type Pipeline = (commands: Command[]) => Promise<unknown[]>;

export function redisPipeline(): Pipeline | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return async (commands) => {
    const res = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`Redis responded ${res.status}`);
    const out = (await res.json()) as { result?: unknown; error?: string }[];
    return out.map((r) => {
      if (r.error) throw new Error(r.error);
      return r.result;
    });
  };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

function eventCommands(event: StatEvent, id: string, today: string, ref: string | null): Command[] {
  const cmds: Command[] = [
    ['INCR', `${PREFIX}:${event}s`],
    ['INCR', `${PREFIX}:${event}s:${today}`],
    ['EXPIRE', `${PREFIX}:${event}s:${today}`, DAY_TTL],
  ];
  if (event === 'visit') {
    cmds.push(
      ['PFADD', `${PREFIX}:visitors`, id],
      ['PFADD', `${PREFIX}:visitors:${today}`, id],
      ['EXPIRE', `${PREFIX}:visitors:${today}`, DAY_TTL],
    );
    if (ref === 'share') {
      cmds.push(
        ['INCR', `${PREFIX}:referrals`],
        ['INCR', `${PREFIX}:referrals:${today}`],
        ['EXPIRE', `${PREFIX}:referrals:${today}`, DAY_TTL],
      );
    }
  }
  return cmds;
}

export async function handleStats(request: Request, redis: Pipeline | null, statsKey: string | undefined): Promise<Response> {
  if (request.method === 'POST') {
    if (!redis) return new Response(null, { status: 204 });
    let body: { event?: unknown; id?: unknown; ref?: unknown };
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: 'Body must be JSON.' }, 400);
    }
    const event = EVENTS.find((e) => e === body.event);
    const id = typeof body.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(body.id) ? body.id : null;
    if (!event || !id) return json({ error: 'Expected { event: "visit" | "start" | "share", id }.' }, 400);
    const ref = body.ref === 'share' ? 'share' : null;
    try {
      await redis(eventCommands(event, id, day(new Date()), ref));
    } catch (err) {
      console.error('stats error', err);
    }
    return new Response(null, { status: 204 });
  }

  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const url = new URL(request.url);
  const provided = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('key');
  if (!statsKey) return json({ error: 'Set the STATS_KEY environment variable to enable this endpoint.' }, 404);
  if (provided !== statsKey) return json({ error: 'Unauthorized.' }, 401);
  if (!redis) return json({ error: 'Stats storage is not configured.' }, 503);

  const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 14));
  const dates = Array.from({ length: days }, (_, i) => day(new Date(Date.now() - i * 86_400_000)));
  const totals: Command[] = [
    ['GET', `${PREFIX}:visits`],
    ['PFCOUNT', `${PREFIX}:visitors`],
    ['GET', `${PREFIX}:starts`],
    ['GET', `${PREFIX}:shares`],
    ['GET', `${PREFIX}:referrals`],
    ['GET', 'roadster:runs'],
    ['ZCARD', 'roadster:leaderboard'],
  ];
  const perDay: Command[] = dates.flatMap((d) => [
    ['GET', `${PREFIX}:visits:${d}`],
    ['PFCOUNT', `${PREFIX}:visitors:${d}`],
    ['GET', `${PREFIX}:starts:${d}`],
    ['GET', `${PREFIX}:shares:${d}`],
    ['GET', `${PREFIX}:referrals:${d}`],
  ]);
  try {
    const out = (await redis([...totals, ...perDay])).map((v) => Number(v ?? 0));
    const base = totals.length;
    return json({
      totals: {
        visits: out[0],
        uniqueVisitors: out[1],
        gamesStarted: out[2],
        shares: out[3],
        visitsFromShares: out[4],
        runsPosted: out[5],
        leaderboardDrivers: out[6],
      },
      days: dates.map((date, i) => ({
        date,
        visits: out[base + i * 5],
        uniqueVisitors: out[base + i * 5 + 1],
        gamesStarted: out[base + i * 5 + 2],
        shares: out[base + i * 5 + 3],
        visitsFromShares: out[base + i * 5 + 4],
      })),
    });
  } catch (err) {
    console.error('stats error', err);
    return json({ error: 'Stats are temporarily unavailable.' }, 502);
  }
}

export function GET(request: Request) {
  return handleStats(request, redisPipeline(), process.env.STATS_KEY);
}

export function POST(request: Request) {
  return handleStats(request, redisPipeline(), process.env.STATS_KEY);
}
