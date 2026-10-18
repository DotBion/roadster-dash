import { cleanName, cleanScore, type Entry } from '../api/leaderboard';

export type { Entry };
export type BoardMode = 'global' | 'local';

export interface BoardState {
  mode: BoardMode;
  entries: Entry[];
  rank: number | null;
  best: number | null;
}

const ENDPOINT = `${import.meta.env.BASE_URL}api/leaderboard`;
const LOCAL_KEY = 'roadster-ramp-leaderboard';
const NAME_KEY = 'roadster-ramp-driver';
const TOP = 20;

function readLocal(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function localBoard(name?: string): BoardState {
  const entries = Object.entries(readLocal())
    .map(([n, score]) => ({ name: n, score }))
    .sort((a, b) => b.score - a.score);
  const i = name ? entries.findIndex((e) => e.name === name) : -1;
  return { mode: 'local', entries: entries.slice(0, TOP), rank: i >= 0 ? i + 1 : null, best: i >= 0 ? entries[i].score : null };
}

export const sanitizeName = cleanName;

export function savedName() {
  return localStorage.getItem(NAME_KEY) ?? '';
}

export function saveName(name: string) {
  localStorage.setItem(NAME_KEY, name);
}

export class Leaderboard {
  mode: BoardMode = 'global';

  async load(): Promise<BoardState> {
    try {
      const res = await fetch(ENDPOINT, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { entries: Entry[] };
      this.mode = 'global';
      return { mode: 'global', entries: data.entries, rank: null, best: null };
    } catch {
      this.mode = 'local';
      return localBoard();
    }
  }

  async submit(rawName: string, rawScore: number): Promise<BoardState | null> {
    const name = cleanName(rawName);
    const score = cleanScore(rawScore);
    if (!name || !score) return null;

    const local = readLocal();
    if (!(name in local) || score > local[name]) {
      local[name] = score;
      localStorage.setItem(LOCAL_KEY, JSON.stringify(local));
    }

    if (this.mode === 'global') {
      try {
        const res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, score }),
        });
        if (res.ok) {
          const data = (await res.json()) as { entries: Entry[]; rank: number | null; best: number | null };
          return { mode: 'global', ...data };
        }
        if (res.status === 503 || res.status === 404) this.mode = 'local';
      } catch {
        this.mode = 'local';
      }
    }
    return localBoard(name);
  }

  /** Fire-and-forget submit that survives the tab closing. */
  beacon(rawName: string, rawScore: number) {
    const name = cleanName(rawName);
    const score = cleanScore(rawScore);
    if (!name || !score) return;
    const local = readLocal();
    if (!(name in local) || score > local[name]) {
      local[name] = score;
      localStorage.setItem(LOCAL_KEY, JSON.stringify(local));
    }
    if (this.mode === 'global') navigator.sendBeacon?.(ENDPOINT, JSON.stringify({ name, score }));
  }
}
