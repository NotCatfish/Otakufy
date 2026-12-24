#!/usr/bin/env node
/**
 * Pings IndexNow (Microsoft Bing, DuckDuckGo, Yahoo, Ecosia, Yandex, Seznam, Naver, Copilot/ChatGPT Search)
 * with Otakufy's primary public URLs. Run after deploying production updates:
 *   npm run seo:indexnow
 */

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app').replace(/\/+$/, '');
const INDEXNOW_KEY = (process.env.INDEXNOW_KEY || 'f4c8b2e9a71d40369e5b8c2a1d7f4e03').trim();
const HOST = new URL(SITE_URL).host;

const PATHS = [
  '/',
  '/mock-exam',
  '/guide',
  '/dictionary',
  '/jlpt/n5',
  '/jlpt/n4',
  '/jlpt/n3',
  '/jlpt/n2',
  '/jlpt/n1',
  '/practice/kana',
  '/practice/kanji',
  '/practice/vocabulary',
  '/practice/grammar',
  '/practice/comprehension',
  '/practice/listening',
  '/practice/random',
  '/leaderboard',
  '/help',
];

const payload = {
  host: HOST,
  key: INDEXNOW_KEY,
  keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`,
  urlList: PATHS.map((p) => (p === '/' ? `${SITE_URL}/` : `${SITE_URL}${p}`)),
};

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (dryRun) {
    console.log('[IndexNow dry-run]', JSON.stringify(payload, null, 2));
    return;
  }

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  const body = await res.text().catch(() => '');
  console.log(`IndexNow response: HTTP ${res.status} ${res.statusText}${body ? ` — ${body}` : ''}`);
  if (!res.ok) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('IndexNow ping failed:', err?.message || err);
  process.exitCode = 1;
});
