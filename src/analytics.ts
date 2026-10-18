import { inject } from '@vercel/analytics';

const ENDPOINT = `${import.meta.env.BASE_URL}api/stats`;
const ID_KEY = 'roadster-ramp-visitor';

function visitorId() {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

function send(event: 'visit' | 'start') {
  const body = JSON.stringify({ event, id: visitorId() });
  if (navigator.sendBeacon?.(ENDPOINT, body)) return;
  void fetch(ENDPOINT, { method: 'POST', body, keepalive: true }).catch(() => {});
}

export function startAnalytics() {
  inject({ mode: import.meta.env.DEV ? 'development' : 'production' });
  send('visit');
}

export function trackGameStart() {
  send('start');
}
