import { defineConfig, type Plugin } from 'vite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { handle, redisStore, type Entry, type Store } from './api/leaderboard';

/** Dev-only stand-in for Redis so the leaderboard works with plain `npm run dev`. */
function fileStore(file: string): Store {
  const load = async (): Promise<Record<string, number>> => {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch {
      return {};
    }
  };
  const sorted = (data: Record<string, number>): Entry[] =>
    Object.entries(data)
      .map(([name, score]) => ({ name, score }))
      .sort((a, b) => b.score - a.score);
  return {
    async submit(name, score) {
      const data = await load();
      if (!(name in data) || score > data[name]) data[name] = score;
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(data, null, 2));
    },
    async top(limit) {
      return sorted(await load()).slice(0, limit);
    },
    async standing(name) {
      const list = sorted(await load());
      const i = list.findIndex((e) => e.name === name);
      return i < 0 ? { rank: null, best: null } : { rank: i + 1, best: list[i].score };
    },
  };
}

function leaderboardApi(): Plugin {
  return {
    name: 'leaderboard-api',
    configureServer(server) {
      const store = redisStore() ?? fileStore(path.resolve('.data/leaderboard.json'));
      server.middlewares.use('/api/leaderboard', async (req, res, next) => {
        // The prefix also matches /api/leaderboard.ts, which Vite must keep serving as a module.
        const rest = req.url ?? '/';
        if (rest !== '/' && !rest.startsWith('/?')) return next();
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const request = new Request(`http://localhost${req.originalUrl ?? req.url ?? ''}`, {
          method: req.method,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
        });
        const response = await handle(request, store);
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig({
  plugins: [leaderboardApi()],
});
