import { inject } from '@vercel/analytics';

const ENDPOINT = `${import.meta.env.BASE_URL}api/stats`;
const ID_KEY = 'roadster-ramp-visitor';

export function visitorId() {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

function send(event: 'visit' | 'start' | 'share', fromShare = false) {
  const body = JSON.stringify({ event, id: visitorId(), ...(fromShare ? { ref: 'share' } : {}) });
  if (navigator.sendBeacon?.(ENDPOINT, body)) return;
  void fetch(ENDPOINT, { method: 'POST', body, keepalive: true }).catch(() => {});
}

export function startAnalytics() {
  const params = new URLSearchParams(location.search);
  const fromShare = params.get('ref') === 'share';
  inject({ mode: import.meta.env.DEV ? 'development' : 'production' });
  send('visit', fromShare);
  if (fromShare) {
    params.delete('ref');
    const query = params.toString();
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  }
}

export function trackGameStart() {
  send('start');
}

export function trackShare() {
  send('share');
}
