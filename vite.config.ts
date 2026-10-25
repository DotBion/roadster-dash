import { defineConfig, type Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { handle, redisStore, type Entry, type Store } from './api/leaderboard';
import { handleFeedback, redisFeedbackStore } from './api/feedback';
import { fileFeedbackStore } from './dev/feedbackFile';
import { handleStats, redisPipeline } from './api/stats';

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

async function toRequest(req: IncomingMessage & { originalUrl?: string }) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new Request(`http://localhost${req.originalUrl ?? req.url ?? ''}`, {
    method: req.method,
    headers: req.headers.authorization ? { authorization: req.headers.authorization } : undefined,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
  });
}

async function send(res: ServerResponse, response: Response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(await response.text());
}

// Prefix routes also match /api/leaderboard.ts etc., which Vite must keep serving as modules.
const exact = (url: string | undefined) => !url || url === '/' || url.startsWith('/?');

/** Serves the Vercel Functions in api/ during `npm run dev`. */
function localApi(): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      const store = redisStore() ?? fileStore(path.resolve('.data/leaderboard.json'));
      server.middlewares.use('/api/leaderboard', async (req, res, next) => {
        if (!exact(req.url)) return next();
        await send(res, await handle(await toRequest(req), store));
      });
      server.middlewares.use('/api/stats', async (req, res, next) => {
        if (!exact(req.url)) return next();
        await send(res, await handleStats(await toRequest(req), redisPipeline(), process.env.STATS_KEY));
      });
      const feedback = redisFeedbackStore() ?? fileFeedbackStore(path.resolve('.data/feedback.json'));
      server.middlewares.use('/api/feedback', async (req, res, next) => {
        if (!exact(req.url)) return next();
        await send(res, await handleFeedback(await toRequest(req), feedback, process.env.STATS_KEY));
      });
    },
  };
}

export default defineConfig({
  plugins: [localApi()],
});
