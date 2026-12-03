/**
 * Phase-gated acceptance test suite for Security Audit 01 remediations (Frontend, Config & SQL).
 * Run per phase from `web/`:
 *   node --test --test-name-pattern="Phase 1" tests/audit_remediation_phases.test.mjs
 *   node --test --test-name-pattern="Phase 2" tests/audit_remediation_phases.test.mjs
 *   node --test --test-name-pattern="Phase 3" tests/audit_remediation_phases.test.mjs
 *   node --test --test-name-pattern="Phase 4" tests/audit_remediation_phases.test.mjs
 *   node --test --test-name-pattern="Phase 5" tests/audit_remediation_phases.test.mjs
 *   node --test --test-name-pattern="Phase 6" tests/audit_remediation_phases.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(WEB_DIR, '..');

function readRel(baseDir, relPath) {
  return fs.readFileSync(path.join(baseDir, relPath), 'utf8');
}

function collectMigrationsSql() {
  const migDir = path.join(ROOT_DIR, 'supabase', 'migrations');
  if (!fs.existsSync(migDir)) return '';
  return fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => fs.readFileSync(path.join(migDir, f), 'utf8'))
    .join('\n');
}

// ============================================================================
// PHASE 1: CRIT-01 (furigana_cache RLS + service_role route + DOMPurify)
// ============================================================================
test('Phase 1 [CRIT-01]: FuriganaText restricts DOMPurify strictly to ruby tags with zero attrs', () => {
  const src = readRel(WEB_DIR, 'src/features/practice/components/FuriganaText.jsx');
  assert.doesNotMatch(src, /ADD_TAGS\s*:/, 'Must not use ADD_TAGS (extends default allowlist)');
  assert.match(src, /ALLOWED_TAGS\s*:\s*\[\s*['"]ruby['"]\s*,\s*['"]rt['"]\s*,\s*['"]rp['"]\s*\]/);
  assert.match(src, /ALLOWED_ATTR\s*:\s*\[\s*\]/);
});

test('Phase 1 [CRIT-01]: /api/furigana writes cache using adminClient (service_role), never anonClient', () => {
  const src = readRel(WEB_DIR, 'src/app/api/furigana/route.js');
  assert.doesNotMatch(src, /supabase\s*\.from\(\s*['"]furigana_cache['"]\s*\)\s*\.upsert/);
  assert.match(src, /getSupabaseAdmin\(\)/);
  assert.match(src, /adminClient\.from\(\s*['"]furigana_cache['"]\s*\)\.upsert/);
});

test('Phase 1 [CRIT-01]: Migration drops public ALL policy on furigana_cache', () => {
  const sql = collectMigrationsSql();
  assert.match(sql, /DROP\s+POLICY[\s\S]*Allow public all access[\s\S]*furigana_cache/i);
});

// ============================================================================
// PHASE 2: HIGH-01, HIGH-02, MED-07, LOW-02 (SQL RLS & Storage Hardening)
// ============================================================================
test('Phase 2 [HIGH-01/HIGH-02/MED-07/LOW-02]: Migration locks friendships, profiles columns, storage & search_path', () => {
  const sql = collectMigrationsSql();
  assert.match(sql, /addressee_id\s*=\s*auth\.uid\(\)|auth\.uid\(\)\s*=\s*addressee_id/i);
  assert.match(sql, /status\s*=\s*['"]accepted['"]/i);
  assert.match(sql, /REVOKE\s+UPDATE\s+ON\s+(?:public\.)?profiles/i);
  assert.match(sql, /GRANT\s+UPDATE\s*\(\s*username\s*,\s*avatar_url\s*,\s*privacy_setting\s*\)\s+ON\s+(?:public\.)?profiles/i);
  assert.match(sql, /storage\.buckets[\s\S]*public\s*=\s*false[\s\S]*listening-audio/i);
  assert.match(sql, /storage\.foldername\(name\)/i);
  assert.match(sql, /ON\s+storage\.objects[\s\S]*FOR\s+DELETE/i);
  assert.match(sql, /SET\s+search_path\s*=\s*public/i);
});

test('Phase 2 [MED-07]: ProfileSettings uses folder-scoped avatar path and disallows image/gif', () => {
  const src = readRel(WEB_DIR, 'src/features/profile/frontend/ProfileSettings.jsx');
  assert.doesNotMatch(src, /image\/gif/);
  assert.match(src, /\$\{session\.user\.id\}\//);
});

// ============================================================================
// PHASE 3: HIGH-04 (Keepalive Cron) & HIGH-06 (Image SSRF)
// ============================================================================
test('Phase 3 [HIGH-04]: /api/cron/keepalive fails closed, drops ?secret=, uses timingSafeEqual & rate limits', () => {
  const src = readRel(WEB_DIR, 'src/app/api/cron/keepalive/route.js');
  assert.doesNotMatch(src, /rateLimitMax\s*:\s*0\b/, 'Cron endpoint must have a non-zero rate limit');
  assert.doesNotMatch(src, /searchParams\.get\(\s*['"]secret['"]\s*\)/, 'Must not accept secret in URL query string');
  assert.match(src, /timingSafeEqual/);
  assert.match(src, /!\s*cronSecret|!\s*process\.env\.CRON_SECRET/);
});

test('Phase 3 [HIGH-06]: next.config.mjs disallows wildcard http://** and https://** image remotePatterns', () => {
  const src = readRel(WEB_DIR, 'next.config.mjs');
  assert.doesNotMatch(src, /protocol:\s*['"]http['"]/);
  assert.doesNotMatch(src, /hostname:\s*['"]\*\*['"]/);
  assert.match(src, /\.supabase\.co/);
});

// ============================================================================
// PHASE 4: HIGH-05, MED-08, Accessibility & Silent Frontend Bugs
// ============================================================================
test('Phase 4 [HIGH-05/MED-08]: Account delete/export endpoints exist and dummy support email is gone', () => {
  assert.ok(fs.existsSync(path.join(WEB_DIR, 'src/app/api/account/delete/route.js')));
  assert.ok(fs.existsSync(path.join(WEB_DIR, 'src/app/api/account/export/route.js')));
  const help = readRel(WEB_DIR, 'src/app/help/page.js');
  assert.doesNotMatch(help, /otakufy\.dummy\.com/i);

  const privacy = readRel(WEB_DIR, 'src/app/privacy/page.js');
  assert.match(privacy, /Sentry/i);
  assert.match(privacy, /Edge TTS|Microsoft/i);
  assert.match(privacy, /IndexedDB/i);
  assert.match(privacy, /sessionStorage/i);
});

test('Phase 4 [MED-08/Silent Bugs]: robots domain, zoom accessibility, and error boundary Sentry reporting fixed', () => {
  const robots = readRel(WEB_DIR, 'src/app/robots.js');
  assert.doesNotMatch(robots, /https:\/\/otakufy\.app\b/);

  const layout = readRel(WEB_DIR, 'src/app/layout.js');
  assert.doesNotMatch(layout, /userScalable\s*:\s*false/);
  assert.doesNotMatch(layout, /maximumScale\s*:\s*1\b/);

  const errBoundary = readRel(WEB_DIR, 'src/app/error.jsx');
  assert.match(errBoundary, /captureException/);
  assert.match(errBoundary, /NODE_ENV\s*===\s*['"]development['"]/);

  const userMenu = readRel(WEB_DIR, 'src/features/auth/frontend/UserMenu.jsx');
  const signOutIdx = userMenu.indexOf('supabase.auth.signOut');
  const clearSbIdx = userMenu.indexOf("startsWith('sb-')");
  assert.ok(signOutIdx !== -1 && (clearSbIdx === -1 || signOutIdx < clearSbIdx), 'signOut() must run before local sb-* wipe');
  assert.match(userMenu, /otakufy_/);
});

// ============================================================================
// PHASE 5: MED-01, MED-02, MED-03, LOW-02 (Proxy, CSP, Rate Limit, Login)
// ============================================================================
test('Phase 5 [MED-01/MED-02/MED-03/LOW-02]: Proxy traversal check, CSP nonce, IP header, uniform login error', () => {
  const proxyHelper = readRel(WEB_DIR, 'src/lib/backendProxy.js');
  assert.match(proxyHelper, /\.\./, 'backendProxy.js must guard against dot-segment path traversal');

  const proxyMw = readRel(WEB_DIR, 'src/proxy.js');
  assert.match(proxyMw, /process\.env\.NODE_ENV !== 'production'/);
  assert.match(proxyMw, /:\s*`'self' 'nonce-\$\{nonce\}' https:\/\/\*\.supabase\.co https:\/\/\*\.sentry\.io`/);
  assert.match(proxyMw, /nonce-/);

  const rateLimit = readRel(WEB_DIR, 'src/lib/rateLimit.js');
  assert.doesNotMatch(rateLimit, /cf-connecting-ip/);

  const loginForm = readRel(WEB_DIR, 'src/features/auth/frontend/LoginForm.jsx');
  assert.doesNotMatch(loginForm, /not verified yet/i, 'Must not leak email verification status on login error');

  const sentryClient = readRel(WEB_DIR, 'sentry.client.config.js');
  assert.doesNotMatch(sentryClient, /tracesSampleRate\s*:\s*1\b/);
});

// ============================================================================
// PHASE 6: LOW-01 & Root Package Cleanup
// ============================================================================
test('Phase 6 [LOW-01]: CI security workflow exists and unused dotenv/pg removed from root package.json', () => {
  const wfDir = path.join(ROOT_DIR, '.github', 'workflows');
  const workflows = fs.existsSync(wfDir) ? fs.readdirSync(wfDir) : [];
  const ciContent = workflows
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .map((f) => fs.readFileSync(path.join(wfDir, f), 'utf8'))
    .join('\n');
  assert.match(ciContent, /pytest/);
  assert.match(ciContent, /npm run build|next build/);

  const rootPkg = JSON.parse(readRel(ROOT_DIR, 'package.json'));
  assert.equal(rootPkg.dependencies?.dotenv, undefined);
  assert.equal(rootPkg.dependencies?.pg, undefined);
});

// ============================================================================
// PHASE 7 & PHASE 8: CSP, Proxy Private Cache, Sentry, Quest/RLS Lockdown
// ============================================================================
test('Phase 7 [LOW-01/LOW-02/LOW-03]: CSP allows Google avatars, proxy preserves private/3xx cache, Sentry sampled', () => {
  const proxyMw = readRel(WEB_DIR, 'src/proxy.js');
  assert.match(proxyMw, /https:\/\/(?:\*|lh3)\.googleusercontent\.com/);

  const proxyHelper = readRel(WEB_DIR, 'src/lib/backendProxy.js');
  assert.match(proxyHelper, /upstreamCache\.includes\('private'\)/);
  assert.match(proxyHelper, /upstream\.status < 300/);

  const sentryServer = readRel(WEB_DIR, 'sentry.server.config.js');
  const sentryEdge = readRel(WEB_DIR, 'sentry.edge.config.js');
  assert.doesNotMatch(sentryServer, /tracesSampleRate\s*:\s*1\b/);
  assert.doesNotMatch(sentryEdge, /tracesSampleRate\s*:\s*1\b/);
});

test('Phase 8 [HIGH-01/HIGH-02/MED-03/INFO-01]: Progression lockdown migration and Quest RPC refactor', () => {
  const sql = readRel(ROOT_DIR, 'supabase/migrations/20261203_phase8_progression_and_rls_lockdown.sql');
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE ON public\.quiz_sessions FROM anon, authenticated/i);
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE ON public\.user_active_quests FROM anon, authenticated/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.award_quiz_xp[\s\S]*?SECURITY DEFINER/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.assign_daily_quests[\s\S]*?SECURITY DEFINER/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.record_quest_progress[\s\S]*?SECURITY DEFINER/i);
  assert.match(sql, /JOIN public\.daily_quests_pool p ON p\.id = q\.quest_id/i);
  assert.match(sql, /ON public\.suggestions[\s\S]*?auth\.uid\(\) = user_id/i);
  assert.match(sql, /ON public\.suggestion_votes[\s\S]*?auth\.uid\(\) = user_id/i);
  assert.match(sql, /ON public\.vocabulary_questions[\s\S]*?TO authenticated/i);
  assert.match(sql, /ADD CONSTRAINT srs_reviews_user_id_fkey[\s\S]*?ON DELETE CASCADE/i);

  const questRepo = readRel(WEB_DIR, 'src/features/quests/repositories/QuestRepository.js');
  assert.match(questRepo, /rpc\('assign_daily_quests'/);
  assert.match(questRepo, /rpc\('record_quest_progress'/);
  assert.doesNotMatch(questRepo, /this\.insert\(|this\.update\(/);

  const useQuests = readRel(WEB_DIR, 'src/features/quests/hooks/useQuests.js');
  assert.match(useQuests, /assignDailyQuests/);

  const completionSvc = readRel(WEB_DIR, 'src/features/practice/services/quizCompletionService.js');
  assert.match(completionSvc, /recordQuestProgress/);
});

// ============================================================================
// PHASE 9: MED-04 & MED-01 (GDPR Export/Delete Completeness & Furigana Write Gate)
// ============================================================================
test('Phase 9 [MED-04/MED-01]: Complete GDPR export, legacy avatar delete, and authenticated furigana DB writes', () => {
  const exportRoute = readRel(WEB_DIR, 'src/app/api/account/export/route.js');
  for (const tbl of [
    'profiles',
    'quiz_sessions',
    'srs_reviews',
    'user_item_progress',
    'user_active_quests',
    'friendships',
    'suggestions',
    'suggestion_votes',
    'user_active_batches',
    'user_switch_passes',
  ]) {
    assert.ok(exportRoute.includes(`'${tbl}'`), `export route must include ${tbl}`);
  }

  const deleteRoute = readRel(WEB_DIR, 'src/app/api/account/delete/route.js');
  assert.match(deleteRoute, /avatar_url/);
  assert.match(deleteRoute, /\/storage\/v1\/object\/public\/avatars\//);

  const furiganaRoute = readRel(WEB_DIR, 'src/app/api/furigana/route.js');
  assert.match(furiganaRoute, /isAuthenticated/);
  assert.match(furiganaRoute, /auth\.getUser/);
});

// ============================================================================
// PHASE 11: HIGH-01, MED-04, LOW-01, LOW-04 (Quest Session Binding & Avatar DB)
// ============================================================================
test('Phase 11 [HIGH-01/MED-04/LOW-01/LOW-04]: Quest session binding, date bounds, quadratic level, and avatar allowlist', () => {
  const sql = readRel(ROOT_DIR, 'supabase/migrations/20261204_phase11_quest_session_and_avatar_hardening.sql');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS quest_recorded boolean NOT NULL DEFAULT false/i);
  assert.match(sql, /v_date < \(CURRENT_DATE - 1\) OR v_date > \(CURRENT_DATE \+ 1\)/i);
  assert.match(sql, /p_session_id uuid/i);
  assert.match(sql, /status = 'completed'[\s\S]*?quest_recorded = false/i);
  assert.match(sql, /SET quest_recorded = true/i);
  assert.match(sql, /q\.assigned_date BETWEEN \(CURRENT_DATE - 1\) AND \(CURRENT_DATE \+ 1\)/i);
  assert.match(sql, /FLOOR\(SQRT\(v_new_xp \/ 500\.0\)\)::integer \+ 1/i);
  assert.doesNotMatch(sql, /WHILE v_new_xp >=/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.start_quiz_session\(integer\) FROM PUBLIC, anon/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.award_quiz_xp\(uuid, integer\) FROM PUBLIC, anon/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.claim_quest_reward\(uuid\) FROM PUBLIC, anon/i);
  assert.match(sql, /ADD CONSTRAINT profiles_avatar_url_allowlist_chk/i);
  assert.match(sql, /SET file_size_limit = 10485760,\s*allowed_mime_types = ARRAY\['application\/json'\]/i);

  const questRepo = readRel(WEB_DIR, 'src/features/quests/repositories/QuestRepository.js');
  assert.match(questRepo, /p_session_id:\s*sessionId/);

  const completionSvc = readRel(WEB_DIR, 'src/features/practice/services/quizCompletionService.js');
  assert.match(completionSvc, /sessionId:\s*quizSessionId/);
});

// ============================================================================
// PHASE 12: MED-01, MED-04 UI, LOW-01, LOW-02, LOW-03
// ============================================================================
test('Phase 12 [MED-01/LOW-03]: /api/change-email enforces server re-auth and omits raw user object', () => {
  const changeEmailRoute = readRel(WEB_DIR, 'src/app/api/change-email/route.js');
  const reauthHelper = readRel(WEB_DIR, 'src/lib/reauth.js');
  assert.match(changeEmailRoute, /verifyRecentReauth/);
  assert.match(reauthHelper, /anonClient\.auth\.signInWithPassword/);
  assert.match(reauthHelper, /REAUTH_WINDOW_SECONDS/);
  assert.match(reauthHelper, /requiresReauth:\s*true/);
  assert.doesNotMatch(changeEmailRoute, /user:\s*updatedUser/);

  const emailSection = readRel(WEB_DIR, 'src/features/profile/frontend/AccountEmailSection.jsx');
  assert.match(emailSection, /currentPassword/);
  assert.match(emailSection, /X-Requested-With/);
});

test('Phase 12 [MED-04/LOW-01/LOW-02/LOW-03]: Avatar allowlist, UUID filter guard, furigana tag strip, IndexedDB & analytics opt-out', () => {
  const avatarComp = readRel(WEB_DIR, 'src/features/profile/frontend/DefaultAvatar.jsx');
  assert.match(avatarComp, /isSafeAvatarUrl/);
  const avatarSec = readRel(WEB_DIR, 'src/lib/avatarSecurity.js');
  assert.match(avatarSec, /uuzicvhytitmnccyonno\.supabase\.co/);
  assert.match(avatarSec, /\/storage\/v1\/object\/public\/avatars\//);
  assert.match(avatarSec, /lh\[3-6\]\\\.googleusercontent\\\.com/);

  const socialRepo = readRel(WEB_DIR, 'src/features/profile/repositories/SocialRepository.js');
  assert.match(socialRepo, /assertUuid/);
  assert.match(socialRepo, /UUID_RE/);

  const furiganaRoute = readRel(WEB_DIR, 'src/app/api/furigana/route.js');
  assert.match(furiganaRoute, /stripUnsafeMarkup/);
  assert.match(furiganaRoute, /sanitizeFuriganaHtml/);

  const profileSettings = readRel(WEB_DIR, 'src/features/profile/frontend/ProfileSettings.jsx');
  assert.match(profileSettings, /localforage\.clear\(\)/);

  const layoutJs = readRel(WEB_DIR, 'src/app/layout.js');
  assert.match(layoutJs, /TelemetryWrapper/);
  const telemetry = readRel(WEB_DIR, 'src/components/TelemetryWrapper.jsx');
  assert.match(telemetry, /otakufy_analytics_opt_out/);
});

// ============================================================================
// PHASE 14: MED-07 (CI SHA Pinning & Secret Scan)
// ============================================================================
test('Phase 14 [MED-07]: CI workflows pin third-party actions to 40-char commit SHAs and run secret scan', () => {
  const ci = readRel(ROOT_DIR, '.github/workflows/ci-security.yml');
  assert.match(ci, /permissions:\s*\r?\n\s*contents:\s*read/);
  assert.match(ci, /actions\/checkout@[0-9a-f]{40}/);
  assert.match(ci, /actions\/setup-python@[0-9a-f]{40}/);
  assert.match(ci, /actions\/setup-node@[0-9a-f]{40}/);
  assert.match(ci, /Scan tracked files for accidental secrets/);

  const seasonal = readRel(ROOT_DIR, '.github/workflows/seasonal-readme.yml');
  assert.match(seasonal, /actions\/checkout@[0-9a-f]{40}/);
  assert.match(seasonal, /actions\/setup-python@[0-9a-f]{40}/);
});

// ============================================================================
// PHASE 16 & PHASE 17: MED-01, MED-02, MED-03, LOW-01, LOW-03
// ============================================================================
test('Phase 16 [MED-01]: getLatestAuthTimestamp prioritizes interactive amr over iat refresh', async () => {
  const { getLatestAuthTimestamp } = await import('../src/lib/authClaims.js');
  const nowSec = Math.floor(Date.now() / 1000);
  // Refreshed token: iat is now, but interactive oauth login was 3600s ago -> must return 3600s ago!
  const staleOAuth = getLatestAuthTimestamp({
    iat: nowSec,
    amr: [
      { method: 'oauth', timestamp: nowSec - 3600 },
      { method: 'refresh', timestamp: nowSec },
    ],
  });
  assert.equal(staleOAuth, nowSec - 3600);
  // Fail closed when amr is absent or contains only refresh
  assert.equal(getLatestAuthTimestamp({ iat: nowSec - 120 }), 0);
  assert.equal(
    getLatestAuthTimestamp({ iat: nowSec, amr: [{ method: 'refresh', timestamp: nowSec }] }),
    0
  );
});

test('Phase 16 [MED-02/MED-03]: backendProxy forwards x-requested-with, rateLimit hashes IPs, privacy discloses Upstash', async () => {
  const { buildCleanForwardHeaders } = await import('../src/lib/backendProxy.js');
  const req = new Request('https://otakufy.vercel.app/api/listening/batch-pack', {
    method: 'POST',
    headers: {
      'x-requested-with': 'XMLHttpRequest',
      'x-client-info': 'otakufy-web',
      'x-user-id': 'spoofed-attacker',
      'x-forwarded-for': '203.0.113.55',
    },
  });
  const fwdHeaders = buildCleanForwardHeaders(req);
  assert.equal(fwdHeaders['x-requested-with'], 'XMLHttpRequest');
  assert.equal(fwdHeaders['x-client-info'], 'otakufy-web');
  assert.equal(fwdHeaders['x-user-id'], undefined);

  const { rateLimitDistributed } = await import('../src/lib/rateLimit.js');
  const origFetch = globalThis.fetch;
  const origUrl = process.env.UPSTASH_REDIS_REST_URL;
  const origTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  const origSecret = process.env.PROXY_SHARED_SECRET;
  let capturedBody = '';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token';
  process.env.PROXY_SHARED_SECRET = 'mock-secret';
  globalThis.fetch = async (_url, opts) => {
    capturedBody = String(opts?.body || '');
    return new Response(JSON.stringify([{ result: 1 }]), { status: 200 });
  };
  try {
    const res = await rateLimitDistributed('change-email:203.0.113.55', 5, 60000);
    assert.equal(res.allowed, true);
    assert.ok(!capturedBody.includes('203.0.113.55'), 'Raw client IP must not be sent to Upstash');
    assert.match(capturedBody, /web_rl:[0-9a-f]{24}:/);
  } finally {
    globalThis.fetch = origFetch;
    if (origUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL; else process.env.UPSTASH_REDIS_REST_URL = origUrl;
    if (origTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN; else process.env.UPSTASH_REDIS_REST_TOKEN = origTok;
    if (origSecret === undefined) delete process.env.PROXY_SHARED_SECRET; else process.env.PROXY_SHARED_SECRET = origSecret;
  }

  const privacy = readRel(WEB_DIR, 'src/app/privacy/page.js');
  assert.match(privacy, /\(7\)\s*Upstash/);
});

test('Phase 17 [LOW-01/LOW-03]: Migration revokes PUBLIC/anon RPC grants, validates avatar in handle_new_user, widens Google shards', () => {
  const sql = readRel(ROOT_DIR, 'supabase/migrations/20261204_phase17_rpc_acl_and_avatar_trigger.sql');
  for (const fn of ['cast_suggestion_vote', 'submit_review', 'submit_suggestion', 'handle_new_user', 'protect_profile_fields', 'enforce_profile_insert_defaults', 'protect_quest_claim_integrity']) {
    assert.ok(sql.includes(`public.${fn}`), `Phase 17 migration must lock down ${fn}`);
  }
  assert.match(sql, /lh\[3-6\]\\\.googleusercontent\\\.com/);
  assert.match(sql, /safe_avatar := NULL/);

  const avatar = readRel(WEB_DIR, 'src/features/profile/frontend/DefaultAvatar.jsx');
  assert.match(avatar, /isSafeAvatarUrl/);
  const avatarSec = readRel(WEB_DIR, 'src/lib/avatarSecurity.js');
  assert.match(avatarSec, /lh\[3-6\]\\\.googleusercontent\\\.com/);

  const proxyMw = readRel(WEB_DIR, 'src/proxy.js');
  assert.match(proxyMw, /https:\/\/\*\.googleusercontent\.com/);
});

// ============================================================================
// PHASES 21, 22, 24, 25, 26: Round 5 Remediation Contracts
// ============================================================================
test('Phase 21 [MED-01/MED-02]: /api/account/delete enforces re-auth + email token and LoginForm blocks backslash open redirect', () => {
  const deleteRequestRoute = readRel(WEB_DIR, 'src/app/api/account/delete/request/route.js');
  assert.match(deleteRequestRoute, /verifyRecentReauth/);
  assert.match(deleteRequestRoute, /mintDeletionToken/);
  const deleteRoute = readRel(WEB_DIR, 'src/app/api/account/delete/route.js');
  assert.match(deleteRoute, /verifyDeletionToken/);
  assert.match(deleteRoute, /acknowledgedPermanentLoss/);
  const changeEmailRoute = readRel(WEB_DIR, 'src/app/api/change-email/route.js');
  assert.match(changeEmailRoute, /verifyRecentReauth/);
  assert.match(changeEmailRoute, /typeof targetEmail !== ['"]string['"]/);
  const loginForm = readRel(WEB_DIR, 'src/features/auth/frontend/LoginForm.jsx');
  assert.match(loginForm, /includes\(['"]\\\\['"]\)/);
  assert.match(loginForm, /new URL\(nextPath,\s*window\.location\.origin\)/);
});

test('Phase 22 [MED-03/MED-04]: backendProxy forwards Vary, caps body at 64KB, sets timeout, and isolates hybrid edge cache', () => {
  const proxy = readRel(WEB_DIR, 'src/lib/backendProxy.js');
  assert.match(proxy, /getClientIp/);
  assert.match(proxy, /MAX_PROXY_BODY_BYTES\s*=\s*64\s*\*\s*1024/);
  assert.match(proxy, /status:\s*413/);
  assert.match(proxy, /AbortSignal\.timeout/);
  assert.match(proxy, /varyValues\.add\(['"]Authorization['"]\)/);
  assert.match(proxy, /isGuestOnlyEdgeRoute/);
  const rl = readRel(WEB_DIR, 'src/lib/rateLimit.js');
  assert.match(rl, /AbortSignal\.timeout/);
});

test('Phase 24 [MED-06]: Opt-in telemetry preserved on logout, Sentry scrubs PII, export fails closed, privacy names NotCatfish', async () => {
  const telemetry = readRel(WEB_DIR, 'src/components/TelemetryWrapper.jsx');
  assert.match(telemetry, /useState\(false\)/);
  assert.match(telemetry, /ANALYTICS_CONSENT_KEY/);

  const userMenu = readRel(WEB_DIR, 'src/features/auth/frontend/UserMenu.jsx');
  assert.match(userMenu, /PRESERVED_TELEMETRY_KEYS/);
  assert.match(userMenu, /needsConsentModal/);

  const { scrubSentryEvent } = await import('../src/lib/sentryScrub.js');
  const scrubbed = scrubSentryEvent({
    message: 'Failed for user@example.com with Bearer secret.jwt.token',
    user: { id: '12345678-1234-1234-1234-123456789012', email: 'user@example.com' },
    request: {
      url: 'https://otakufy.vercel.app/api/test?token=abc',
      headers: { authorization: 'Bearer abc', cookie: 'sb=123', 'user-agent': 'ua' },
    },
  });
  assert.ok(!JSON.stringify(scrubbed).includes('user@example.com'));
  assert.ok(!JSON.stringify(scrubbed).includes('secret.jwt.token'));
  assert.equal(scrubbed.request.headers.authorization, '[REDACTED]');
  assert.equal(scrubbed.request.headers.cookie, '[REDACTED]');

  for (const cfg of ['sentry.client.config.js', 'sentry.server.config.js', 'sentry.edge.config.js']) {
    const src = readRel(WEB_DIR, cfg);
    assert.match(src, /sendDefaultPii:\s*false/);
    assert.match(src, /beforeSend:\s*scrubSentryEvent/);
  }

  const exportRoute = readRel(WEB_DIR, 'src/app/api/account/export/route.js');
  assert.match(exportRoute, /queryErrors\.length > 0/);
  assert.match(exportRoute, /status:\s*502/);

  const privacy = readRel(WEB_DIR, 'src/app/privacy/page.js');
  assert.match(privacy, /NotCatfish/);
});

test('Phase 25-26 [MED-07/LOW-01/LOW-02/LOW-04]: Migration drops dead RPC & locks views/RPCs; API CSP, shards, username & furigana fixed', () => {
  const mig = readRel(ROOT_DIR, 'supabase/migrations/20261205_phase25_rpc_view_audit_and_locks.sql');
  assert.match(mig, /DROP FUNCTION IF EXISTS public\.change_user_email/);
  assert.match(mig, /claim_practice_advance_slot/);
  assert.match(mig, /claim_switch_pass_slot/);
  assert.match(mig, /FOR UPDATE/);
  assert.match(mig, /public\.global_leaderboard/);
  assert.match(mig, /public\.public_suggestions_view/);

  const nextCfg = readRel(WEB_DIR, 'next.config.mjs');
  assert.match(nextCfg, /\/api\/:path\*/);
  assert.match(nextCfg, /default-src 'none'; frame-ancestors 'none'/);
  assert.match(nextCfg, /lh6\.googleusercontent\.com/);

  const sanitize = readRel(WEB_DIR, 'src/lib/sanitize.js');
  assert.match(sanitize, /cleaned\.length > 20/);

  const furiganaRoute = readRel(WEB_DIR, 'src/app/api/furigana/route.js');
  assert.match(furiganaRoute, /after\(/);

  const pkg = JSON.parse(readRel(WEB_DIR, 'package.json'));
  for (const [name, ver] of Object.entries(pkg.dependencies)) {
    assert.ok(!String(ver).startsWith('^') && !String(ver).startsWith('~'), `${name} must be exact-pinned, got ${ver}`);
  }
});

test('Avatar Sync & XSS/SVG Security: UserMenu syncs strictly with profile.avatar_url and blocks SVG/script payloads', async () => {
  const userMenu = readRel(WEB_DIR, 'src/features/auth/frontend/UserMenu.jsx');
  assert.ok(!userMenu.includes('user_metadata?.avatar_url'), 'UserMenu must not fall back to stale user_metadata.avatar_url');
  assert.match(userMenu, /profile\?\.avatar_url/);

  const profileSettings = readRel(WEB_DIR, 'src/features/profile/frontend/ProfileSettings.jsx');
  assert.match(profileSettings, /validateAndSanitizeAvatarFile/);
  assert.match(profileSettings, /accept="image\/jpeg,image\/png,image\/webp"/);

  const { isSafeAvatarUrl, detectSafeRasterMagicBytes } = await import('../src/lib/avatarSecurity.js');

  // Safe URLs
  assert.equal(isSafeAvatarUrl('https://uuzicvhytitmnccyonno.supabase.co/storage/v1/object/public/avatars/uid/123.webp'), true);
  assert.equal(isSafeAvatarUrl('https://uuzicvhytitmnccyonno.supabase.co/storage/v1/object/public/avatars/uid/123.png?t=1'), true);
  assert.equal(isSafeAvatarUrl('https://lh3.googleusercontent.com/a/ACg8oc=s96-c'), true);
  assert.equal(isSafeAvatarUrl('/images/default.png'), true);

  // Blocked XSS / SVG / traversal / untrusted URLs
  assert.equal(isSafeAvatarUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAvatarUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
  assert.equal(isSafeAvatarUrl('https://uuzicvhytitmnccyonno.supabase.co/storage/v1/object/public/avatars/uid/evil.svg'), false);
  assert.equal(isSafeAvatarUrl('https://uuzicvhytitmnccyonno.supabase.co/storage/v1/object/public/avatars/uid/../evil.png'), false);
  assert.equal(isSafeAvatarUrl('https://evil.example.com/avatar.png'), false);
  assert.equal(isSafeAvatarUrl('//evil.example.com/avatar.png'), false);

  // Magic-byte verification
  assert.equal(detectSafeRasterMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(detectSafeRasterMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png');
  assert.equal(detectSafeRasterMagicBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'image/webp');
  assert.equal(detectSafeRasterMagicBytes(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(detectSafeRasterMagicBytes(new TextEncoder().encode('<!DOCTYPE html><script>alert(1)</script>')), null);
});

test('Email Change 2FA & Email-Verified Account Deletion: HMAC token integrity, origin allowlist, and UI/API contracts', async () => {
  const origSecret = process.env.DELETION_TOKEN_SECRET;
  process.env.DELETION_TOKEN_SECRET = 'test-deletion-hmac-secret-32-bytes-long';
  try {
    const { mintDeletionToken, verifyDeletionToken, resolveAllowedAppOrigin } = await import(
      '../src/lib/deletionToken.js'
    );

    const { token, nonceHash } = mintDeletionToken('user-123', 300);
    const valid = verifyDeletionToken(token, 'user-123');
    assert.equal(valid.valid, true);
    assert.equal(valid.nonceHash, nonceHash);

    // Wrong user binding must fail
    assert.equal(verifyDeletionToken(token, 'attacker-999').valid, false);

    // Tampered token must fail
    const tampered = `${token.slice(0, -2)}xx`;
    assert.equal(verifyDeletionToken(tampered, 'user-123').valid, false);

    // Expired token must fail
    const expired = mintDeletionToken('user-123', -10);
    assert.equal(verifyDeletionToken(expired.token, 'user-123').valid, false);

    // Origin allowlist must reject arbitrary hosts
    assert.equal(
      resolveAllowedAppOrigin(new Request('https://evil.example.com', { headers: { origin: 'https://evil.example.com' } })),
      'http://localhost:3000'
    );
    assert.equal(
      resolveAllowedAppOrigin(new Request('https://otakufy.vercel.app', { headers: { origin: 'https://otakufy.vercel.app' } })),
      'https://otakufy.vercel.app'
    );
  } finally {
    if (origSecret === undefined) delete process.env.DELETION_TOKEN_SECRET;
    else process.env.DELETION_TOKEN_SECRET = origSecret;
  }

  const changeEmailRoute = readRel(WEB_DIR, 'src/app/api/change-email/route.js');
  assert.match(changeEmailRoute, /redirect_to=/);
  assert.match(changeEmailRoute, /mapGoTrueEmailError/);
  assert.match(changeEmailRoute, /delete either account or use a different email address/);

  const emailSection = readRel(WEB_DIR, 'src/features/profile/frontend/AccountEmailSection.jsx');
  assert.match(emailSection, /requiresPassword/);
  assert.match(emailSection, /emailStatusType === 'reauth_required'/);
  assert.match(emailSection, /Re-authenticate with Google/);

  const profileSettings = readRel(WEB_DIR, 'src/features/profile/frontend/ProfileSettings.jsx');
  assert.match(profileSettings, /\/api\/account\/delete\/request/);
  assert.match(profileSettings, /Confirm Permanent Account Deletion/);
  assert.match(profileSettings, /acknowledgedPermanentLoss:\s*true/);
  assert.match(profileSettings, /ConnectedAuthSection/);

  const connectedAuth = readRel(WEB_DIR, 'src/features/profile/frontend/ConnectedAuthSection.jsx');
  assert.match(connectedAuth, /unlinkIdentity/);
  assert.match(connectedAuth, /linkIdentity/);
  assert.match(connectedAuth, /prompt:\s*'select_account'/);
  assert.match(connectedAuth, /\/api\/change-password/);
  assert.match(connectedAuth, /maskEmail/);

  const changePwdRoute = readRel(WEB_DIR, 'src/app/api/change-password/route.js');
  assert.match(changePwdRoute, /verifyRecentReauth/);

  const reauthHelper = readRel(WEB_DIR, 'src/lib/reauth.js');
  assert.match(reauthHelper, /current_user_has_password/);
  assert.match(profileSettings, /current_user_has_password/);
  const pwdMig = readRel(ROOT_DIR, 'supabase/migrations/20261206_current_user_has_password.sql');
  assert.match(pwdMig, /CREATE OR REPLACE FUNCTION public\.current_user_has_password/);
  assert.match(pwdMig, /REVOKE ALL ON FUNCTION public\.current_user_has_password\(\) FROM PUBLIC, anon/);

  const removePwdRoute = readRel(WEB_DIR, 'src/app/api/remove-password/route.js');
  assert.match(removePwdRoute, /verifyRecentReauth/);
  assert.match(removePwdRoute, /remove_user_password/);
  assert.match(connectedAuth, /Connect Google/);
  assert.match(connectedAuth, /Secondary · Google OAuth/);
  assert.match(profileSettings, /oauthCallbackError/);
  const loginForm = readRel(WEB_DIR, 'src/features/auth/frontend/LoginForm.jsx');
  assert.match(loginForm, /\/api\/auth\/check-oauth-login/);
  const removeMig = readRel(ROOT_DIR, 'supabase/migrations/20261207_remove_user_password_rpc.sql');
  assert.match(removeMig, /REVOKE ALL ON FUNCTION public\.remove_user_password\(uuid\) FROM PUBLIC, anon, authenticated/);
});
