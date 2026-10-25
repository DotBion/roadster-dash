/**
 * Private feedback notes.
 * POST { id, kind?, text?, device, screen, where, score?, name? } stores one note.
 * GET requires the same STATS_KEY as /api/stats and returns the newest notes.
 * Notes live in the same Upstash Redis database as the leaderboard, capped at 500.
 * One note per browser every 3 minutes. No IP addresses are stored.
 *
 * This file is a Vercel function. It stays self-contained, like api/stats.ts:
 * importing another file in api/ made the function crash on start.
 */

const KEY = 'roadster:feedback';
const CAP = 500;
const COOL_SEC = 180;
const MAX_SCORE = 250_000;
const KINDS = ['bug', 'idea', 'good'] as const;
const WHERES = ['start', 'paused', 'wrecked'] as const;
const DEVICES = ['phone', 'desktop'] as const;

type Command = (string | number)[];
type Pipeline = (commands: Command[]) => Promise<unknown[]>;

export type FeedbackKind = (typeof KINDS)[number];
export type FeedbackWhere = (typeof WHERES)[number];
export type FeedbackDevice = (typeof DEVICES)[number];

export interface FeedbackInput {
  id: string;
  kind: FeedbackKind | null;
  text: string;
  device: FeedbackDevice;
  screen: string;
  where: FeedbackWhere;
  score: number | null;
  name?: string | null;
}

export interface FeedbackNote extends FeedbackInput {
  at: string;
}

export interface FeedbackStore {
  submit(note: FeedbackInput): Promise<'ok' | 'rate'>;
  list(limit: number): Promise<FeedbackNote[]>;
}

function redisPipeline(): Pipeline | null {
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

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return name.length > 0 ? name : null;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export function parseFeedback(body: unknown): FeedbackInput | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const id = typeof b.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.id) ? b.id : null;
  if (!id) return null;
  if (b.kind != null && b.kind !== '' && !KINDS.includes(b.kind as FeedbackKind)) return null;
  const kind = KINDS.find((k) => k === b.kind) ?? null;
  const text = typeof b.text === 'string' ? b.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 280) : '';
  if (!kind && !text) return null;
  if (!DEVICES.includes(b.device as FeedbackDevice)) return null;
  if (typeof b.screen !== 'string' || !/^\d{2,5}x\d{2,5}$/.test(b.screen)) return null;
  if (!WHERES.includes(b.where as FeedbackWhere)) return null;
  let score: number | null = null;
  if (b.score != null) {
    if (typeof b.score !== 'number' || !Number.isInteger(b.score) || b.score < 0 || b.score > MAX_SCORE) return null;
    score = b.score;
  }
  const name = typeof b.name === 'string' && b.name.trim() ? cleanName(b.name) : null;
  return {
    id,
    kind,
    text,
    device: b.device as FeedbackDevice,
    screen: b.screen,
    where: b.where as FeedbackWhere,
    score,
    name,
  };
}

export function redisFeedbackStore(redis: Pipeline | null = redisPipeline()): FeedbackStore | null {
  if (!redis) return null;
  return {
    async submit(note) {
      const coolKey = `${KEY}:cool:${note.id}`;
      const [existing] = await redis([['GET', coolKey]]);
      if (existing) return 'rate';
      const stored: FeedbackNote = { ...note, at: new Date().toISOString() };
      if (!stored.name) delete stored.name;
      await redis([
        ['SET', coolKey, '1'],
        ['EXPIRE', coolKey, COOL_SEC],
        ['LPUSH', KEY, JSON.stringify(stored)],
        ['LTRIM', KEY, 0, CAP - 1],
      ]);
      return 'ok';
    },
    async list(limit) {
      const out = await redis([['LRANGE', KEY, 0, limit - 1]]);
      const rows = Array.isArray(out[0]) ? out[0] : [];
      return rows.flatMap((row) => {
        if (typeof row !== 'string') return [];
        try {
          const note = JSON.parse(row) as FeedbackNote;
          return note && typeof note.at === 'string' ? [note] : [];
        } catch {
          return [];
        }
      });
    },
  };
}

export async function handleFeedback(request: Request, store: FeedbackStore | null, statsKey: string | undefined): Promise<Response> {
  if (request.method === 'POST') {
    if (!store) return json({ error: "Couldn't send. Try again." }, 503);
    let body: unknown;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json({ error: 'Body must be JSON.' }, 400);
    }
    const note = parseFeedback(body);
    if (!note) return json({ error: 'That note could not be sent.' }, 400);
    try {
      const result = await store.submit(note);
      if (result === 'rate') return json({ error: 'Got one a moment ago. Give it a few minutes.' }, 429);
      return new Response(null, { status: 204 });
    } catch (err) {
      console.error('feedback error', err);
      return json({ error: "Couldn't send. Try again." }, 502);
    }
  }

  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const url = new URL(request.url);
  const provided = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('key');
  if (!statsKey) return json({ error: 'Set the STATS_KEY environment variable to enable this endpoint.' }, 404);
  if (provided !== statsKey) return json({ error: 'Unauthorized.' }, 401);
  if (!store) return json({ error: 'Feedback storage is not configured.' }, 503);
  const limit = Math.min(CAP, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  try {
    return json({ notes: await store.list(limit) });
  } catch (err) {
    console.error('feedback error', err);
    return json({ error: 'Feedback is temporarily unavailable.' }, 502);
  }
}

export function GET(request: Request) {
  return handleFeedback(request, redisFeedbackStore(), process.env.STATS_KEY);
}

export function POST(request: Request) {
  return handleFeedback(request, redisFeedbackStore(), process.env.STATS_KEY);
}
