import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FeedbackNote, FeedbackStore } from '../api/feedback';

const CAP = 500;
const COOL_MS = 180_000;

type FileData = { notes: FeedbackNote[]; cool: Record<string, number> };

/** Dev-only stand-in so `npm run dev` can take notes without Redis. */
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
      data.cool[note.id] = now + COOL_MS;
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
