/**
 * Rebuild public/og.png (1200×630) and public/apple-touch-icon.png.
 * Requires `npm run dev` on port 47321 and Google Chrome.
 */
import { mkdir } from 'node:fs/promises';
import puppeteer from 'puppeteer-core';

const BASE = process.env.OG_URL ?? 'http://127.0.0.1:47321/';
const CHROME = process.env.CHROME_PATH ?? '/usr/local/bin/google-chrome';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
});

async function pose(page) {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.__game);
  await page.type('#driver-name', 'Poster');
  await page.click('#start-btn');
  await page.waitForFunction(() => window.__game.state.started);
  await page.evaluate(() => {
    const { vehicle, world, state } = window.__game;
    const ramp = world.bigRamp;
    vehicle.mode = 'ramp';
    vehicle.ramp = ramp;
    vehicle.s = 68;
    vehicle.u = 0;
    vehicle.psi = 0;
    vehicle.speed = 0;
    vehicle.fans = true;
    state.cam = 'chase';
    state.paused = false;
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('popups').style.display = 'none';
  });
  await new Promise((r) => setTimeout(r, 1400));
  await page.evaluate(() => {
    for (const code of ['ShiftLeft', 'KeyW']) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    }
  });
  await new Promise((r) => setTimeout(r, 280));
}

function caption() {
  const bar = document.createElement('div');
  bar.id = 'og-caption';
  bar.innerHTML = `
    <div style="font:800 64px/0.92 system-ui,-apple-system,Segoe UI,sans-serif;letter-spacing:0.045em;color:#fff;text-shadow:0 2px 16px rgba(0,0,0,0.55)">ROADSTER</div>
    <div style="font:800 64px/0.92 system-ui,-apple-system,Segoe UI,sans-serif;letter-spacing:0.045em;color:#e82127;text-shadow:0 2px 16px rgba(0,0,0,0.45)">THE RAMP</div>
    <div style="margin-top:14px;max-width:420px;font:600 24px/1.35 system-ui,-apple-system,Segoe UI,sans-serif;color:#e7edf5;text-shadow:0 2px 10px rgba(0,0,0,0.7)">
      Drive up the wall. Kickflip the lineup.
    </div>`;
  bar.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    'width:520px',
    'padding:44px 48px 28px',
    'pointer-events:none',
  ].join(';');
  document.body.appendChild(bar);
}

const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
await pose(page);
await page.evaluate(caption);
await mkdir(new URL('../public/', import.meta.url), { recursive: true });
await page.screenshot({ path: new URL('../public/og.png', import.meta.url).pathname });

const icon = await browser.newPage();
await icon.setViewport({ width: 180, height: 180, deviceScaleFactor: 1 });
await pose(icon);
await icon.screenshot({ path: new URL('../public/apple-touch-icon.png', import.meta.url).pathname });

await browser.close();
console.log('wrote public/og.png and public/apple-touch-icon.png');
