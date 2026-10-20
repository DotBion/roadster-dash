const meta = import.meta as ImportMeta & { env?: { VITE_SITE_URL?: string } };
const SITE = (meta.env?.VITE_SITE_URL || 'https://roadster-dash.vercel.app').replace(/\/$/, '');

/** Link shared with players. The ref lets the private stats page count visits that came from a share. */
export const SHARE_URL = `${SITE}/?ref=share`;

const ORDER = ['wall', 'inverted', 'loopExit', 'kickflip', 'zero60'] as const;

const PHRASE: Record<(typeof ORDER)[number], string> = {
  wall: 'climbed the wall',
  inverted: 'hung upside down',
  loopExit: 'drove off the lip',
  kickflip: 'kickflipped the lineup',
  zero60: 'hit 0–60 in under a second',
};

export interface ShareInput {
  /** A finished run, or the driver's saved best. */
  kind: 'run' | 'best';
  score: number;
  /** Rank of this exact score. Null when the rank belongs to a different score. */
  rank: number | null;
  stunts: readonly string[];
}

function num(n: number) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function join(items: string[]) {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function shareText(input: ShareInput, url = SHARE_URL): string {
  if (input.score <= 0) return `I wrecked on Roadster: The Ramp before scoring a point. Beat me: ${url}`;
  const tricks = ORDER.filter((id) => input.stunts.includes(id)).map((id) => PHRASE[id]);
  const trick = tricks.length ? `${join(tricks).replace(/^./, (c) => c.toUpperCase())}. ` : '';
  const rank = input.rank && input.rank > 0 ? `#${input.rank} on the leaderboard. ` : '';
  const lead =
    input.kind === 'best'
      ? `My best on Roadster: The Ramp is ${num(input.score)}. `
      : `I scored ${num(input.score)} on Roadster: The Ramp. `;
  return `${lead}${trick}${rank}Beat me: ${url}`;
}
