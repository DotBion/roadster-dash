/**
 * Global leaderboard: GET returns the top drivers, POST { name, score } records a run.
 * Each name keeps only its best score. Backed by Upstash Redis over its REST API, configured
 * with KV_REST_API_URL / KV_REST_API_TOKEN (Vercel Marketplace) or UPSTASH_REDIS_REST_URL / _TOKEN.
 */

export interface Entry {
  name: string;
  score: number;
}

export interface Store {
  submit(name: string, score: number): Promise<void>;
  top(limit: number): Promise<Entry[]>;
  standing(name: string): Promise<{ rank: number | null; best: number | null }>;
}

export const MAX_SCORE = 250_000;
const KEY = 'roadster:leaderboard';
const TOP = 20;

export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return name.length > 0 ? name : null;
}

export function cleanScore(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const score = Math.round(raw);
  return score > 0 && score <= MAX_SCORE ? score : null;
}

export function redisStore(): Store | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  const pipeline = async (commands: (string | number)[][]) => {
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

  return {
    async submit(name, score) {
      await pipeline([
        ['ZADD', KEY, 'GT', score, name],
        ['INCR', 'roadster:runs'],
      ]);
    },
    async top(limit) {
      const [flat] = (await pipeline([['ZREVRANGE', KEY, 0, limit - 1, 'WITHSCORES']])) as string[][];
      const entries: Entry[] = [];
      for (let i = 0; i < flat.length; i += 2) entries.push({ name: flat[i], score: Number(flat[i + 1]) });
      return entries;
    },
    async standing(name) {
      const [rank, best] = await pipeline([
        ['ZREVRANK', KEY, name],
        ['ZSCORE', KEY, name],
      ]);
      return { rank: rank === null ? null : Number(rank) + 1, best: best === null ? null : Number(best) };
    },
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export async function handle(request: Request, store: Store | null): Promise<Response> {
  if (!store) return json({ error: 'Leaderboard storage is not configured.' }, 503);
  try {
    if (request.method === 'GET') return json({ entries: await store.top(TOP) });
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

    let body: { name?: unknown; score?: unknown };
    try {
      // sendBeacon posts text/plain, so parse the raw text rather than trusting the content type.
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: 'Body must be JSON.' }, 400);
    }
    const name = cleanName(body.name);
    const score = cleanScore(body.score);
    if (!name) return json({ error: 'Name must be 1–16 letters, numbers, spaces, dots, dashes or underscores.' }, 400);
    if (!score) return json({ error: `Score must be between 1 and ${MAX_SCORE.toLocaleString()}.` }, 400);

    await store.submit(name, score);
    const [entries, standing] = await Promise.all([store.top(TOP), store.standing(name)]);
    return json({ entries, ...standing });
  } catch (err) {
    console.error('leaderboard error', err);
    return json({ error: 'Leaderboard is temporarily unavailable.' }, 502);
  }
}

export function GET(request: Request) {
  return handle(request, redisStore());
}

export function POST(request: Request) {
  return handle(request, redisStore());
}
