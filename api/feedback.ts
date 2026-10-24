/**
 * Private feedback notes.
 * POST { id, kind?, text?, device, screen, where, score?, name? } stores one note.
 * GET requires the same STATS_KEY as /api/stats and returns the newest notes.
 * Notes live in the same Upstash Redis database as the leaderboard, capped at 500.
 * One note per browser every 3 minutes. No IP addresses are stored.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cleanName, MAX_SCORE } from './leaderboard';
import { redisPipeline, type Pipeline } from './stats';

const KEY = 'roadster:feedback';
const CAP = 500;
const COOL_SEC = 180;
const KINDS = ['bug', 'idea', 'good'] as const;
const WHERES = ['start', 'paused', 'wrecked'] as const;
const DEVICES = ['phone', 'desktop'] as const;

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
  let name: string | null = null;
  if (typeof b.name === 'string' && b.name.trim()) {
    name = cleanName(b.name);
    if (!name) return null;
  }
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
      const cool = await redis([['SET', coolKey, '1', 'NX', 'EX', COOL_SEC]]);
      if (cool[0] !== 'OK') return 'rate';
      const stored: FeedbackNote = { ...note, at: new Date().toISOString() };
      if (!stored.name) delete stored.name;
      try {
        await redis([
          ['LPUSH', KEY, JSON.stringify(stored)],
          ['LTRIM', KEY, 0, CAP - 1],
        ]);
      } catch (err) {
        await redis([['DEL', coolKey]]).catch(() => {});
        throw err;
      }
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

type FileData = { notes: FeedbackNote[]; cool: Record<string, number> };

export function fileFeedbackStore(file: string): FeedbackStore {
  const load = async (): Promise<FileData> => {
    try {
      const data = JSON.parse(await readFile(file, 'utf8')) as Partial<FileData>;
      return { notes: Array.isArray(data.notes) ? data.notes : [], cool: data.cool ?? {} };
    } catch {
      return { notes: [], cool: {} };
    }
  };
  return {
    async submit(note) {
      const data = await load();
      const now = Date.now();
      if ((data.cool[note.id] ?? 0) > now) return 'rate';
      const stored: FeedbackNote = { ...note, at: new Date(now).toISOString() };
      if (!stored.name) delete stored.name;
      data.notes.unshift(stored);
      data.notes = data.notes.slice(0, CAP);
      data.cool[note.id] = now + COOL_SEC * 1000;
      for (const [id, until] of Object.entries(data.cool)) if (until <= now) delete data.cool[id];
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(data, null, 2));
      return 'ok';
    },
    async list(limit) {
      return (await load()).notes.slice(0, limit);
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
