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
  assert.doesNotMatch(proxyMw, /'unsafe-eval'/);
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
  assert.match(proxyMw, /https:\/\/lh3\.googleusercontent\.com/);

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
  assert.match(changeEmailRoute, /anonClient\.auth\.signInWithPassword/);
  assert.match(changeEmailRoute, /REAUTH_WINDOW_SECONDS/);
  assert.match(changeEmailRoute, /requiresReauth:\s*true/);
  assert.doesNotMatch(changeEmailRoute, /user:\s*updatedUser/);

  const emailSection = readRel(WEB_DIR, 'src/features/profile/frontend/AccountEmailSection.jsx');
  assert.match(emailSection, /currentPassword/);
  assert.match(emailSection, /X-Requested-With/);
});

test('Phase 12 [MED-04/LOW-01/LOW-02/LOW-03]: Avatar allowlist, UUID filter guard, furigana tag strip, IndexedDB & analytics opt-out', () => {
  const avatarComp = readRel(WEB_DIR, 'src/features/profile/frontend/DefaultAvatar.jsx');
  assert.match(avatarComp, /isSafeAvatarUrl/);
  assert.match(avatarComp, /uuzicvhytitmnccyonno\\\.supabase\\\.co\\\/storage\\\/v1\\\/object\\\/public\\\/avatars/);
  assert.match(avatarComp, /lh3\\\.googleusercontent\\\.com/);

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
