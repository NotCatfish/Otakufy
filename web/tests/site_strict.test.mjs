/**
 * Strict automated acceptance suite verifying all documented frontend, auth,
 * SEO, dictionary, mobile UX/TTS, DB migration, and repository-shielding
 * invariants across AI_HANDOFF.md, CHANGELOG.md, SEO_IMPLEMENTATION_PHASES.md,
 * SECURITY_AUDIT_HISTORY.md, and README.md.
 *
 * Run from `web/`:
 *   node --test tests/docs_invariants_strict.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(WEB_DIR, '..');

function readRel(baseDir, relPath) {
  return fs.readFileSync(path.join(baseDir, relPath), 'utf8');
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.git') continue;
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

// ============================================================================
// 1. PURE JS INVARIANT & i18n PARITY
// ============================================================================
test('Invariant [Tech Stack]: web/src contains zero TypeScript (.ts/.tsx) files', () => {
  const srcFiles = walkFiles(path.join(WEB_DIR, 'src'));
  const tsFiles = srcFiles.filter((f) => /\.(ts|tsx)$/i.test(f));
  assert.deepEqual(tsFiles, [], `Unexpected TypeScript files in web/src: ${tsFiles.join(', ')}`);
});

test('Invariant [i18n]: ja.json covers 100% of en.json keys with non-empty values', () => {
  const en = JSON.parse(readRel(WEB_DIR, 'src/i18n/en.json'));
  const ja = JSON.parse(readRel(WEB_DIR, 'src/i18n/ja.json'));
  const missingInJa = Object.keys(en).filter((k) => !(k in ja));
  assert.deepEqual(missingInJa, [], `Missing keys in ja.json: ${missingInJa.join(', ')}`);

  for (const [k, v] of Object.entries(en)) {
    assert.ok(typeof v === 'string' && v.trim().length > 0, `Empty en.json value for key: ${k}`);
  }
  for (const [k, v] of Object.entries(ja)) {
    assert.ok(typeof v === 'string' && v.trim().length > 0, `Empty ja.json value for key: ${k}`);
  }
});

// ============================================================================
// 2. EMAIL-FIRST AUTH, UNIQUE USERNAMES, MASKING, OAUTH & RECOVERY (v2.1.0)
// ============================================================================
test('Auth [Unique Usernames & Masking]: isValidUsername matches 3-20 char DB constraint, no #XXXX UI, maskEmail masks PII', async () => {
  const { isValidUsername, stripHtml, sanitizeText } = await import('../src/lib/sanitize.js');
  assert.equal(isValidUsername('NotCatfish'), true);
  assert.equal(isValidUsername('user_1.test'), true);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('a'.repeat(21)), false);
  assert.equal(isValidUsername('bad-name'), false);
  assert.equal(isValidUsername('bad name'), false);
  assert.equal(isValidUsername('<script>'), false);
  assert.equal(stripHtml('<b>hello</b>'), 'hello');
  assert.equal(sanitizeText('  <img src=x>abc  ', 2), 'ab');

  const { maskEmail } = await import('../src/lib/sanitize.js');
  assert.equal(maskEmail('user@example.com'), 'use****@example.com');
  assert.equal(maskEmail('ab@example.com'), 'a****@example.com');
  assert.equal(maskEmail('invalid-email'), '');
  assert.equal(maskEmail(null), '');

  const checkRegRoute = readRel(WEB_DIR, 'src/app/api/auth/check-register-email/route.js');
  assert.match(checkRegRoute, /isValidUsername/);
  assert.match(checkRegRoute, /check_username_available/);
  assert.match(checkRegRoute, /status:\s*409/);

  for (const uiRel of [
    'src/features/auth/frontend/LoginForm.jsx',
    'src/features/auth/frontend/UserMenu.jsx',
    'src/features/profile/frontend/SocialHub.jsx',
  ]) {
    const uiSrc = readRel(WEB_DIR, uiRel);
    assert.doesNotMatch(uiSrc, /#XXXX|discriminator/, `${uiRel} must not expose legacy #XXXX discriminator UI`);
  }
});

test('Auth [Email-First & Exclusivity]: LoginForm, OAuth login, secondary Google, confirm & password routes enforce strict contracts', () => {
  const checkRegEmail = readRel(WEB_DIR, 'src/app/api/auth/check-register-email/route.js');
  assert.match(checkRegEmail, /check_email_in_use/);
  assert.match(checkRegEmail, /status:\s*409/);

  const checkOAuth = readRel(WEB_DIR, 'src/app/api/auth/check-oauth-login/route.js');
  assert.match(checkOAuth, /current_user_has_password/);
  assert.match(checkOAuth, /hasEmailIdentity && hasGoogleIdentity/);
  assert.match(checkOAuth, /status:\s*403/);

  const verifySecGoogle = readRel(WEB_DIR, 'src/app/api/auth/verify-secondary-google/route.js');
  assert.match(verifySecGoogle, /verifyGoogleIdentityExclusivity/);
  const googleIdentLib = readRel(WEB_DIR, 'src/lib/googleIdentity.js');
  assert.match(googleIdentLib, /googleEmail === cleanPrimary/);
  assert.match(googleIdentLib, /check_email_in_use/);
  assert.match(googleIdentLib, /unlink_conflicting_google_identity/);
  assert.match(googleIdentLib, /status:\s*409/);

  const changePwd = readRel(WEB_DIR, 'src/app/api/change-password/route.js');
  assert.match(changePwd, /verifyRecentReauth/);

  const confirmRoute = readRel(WEB_DIR, 'src/app/auth/confirm/route.js');
  for (const otpType of ['email', 'signup', 'recovery', 'invite', 'magiclink', 'email_change']) {
    assert.ok(confirmRoute.includes(`'${otpType}'`), `confirm route must allow OTP type ${otpType}`);
  }
  assert.match(confirmRoute, /type === 'recovery'.*\/login\?reset=true/);
  assert.match(confirmRoute, /resolveAllowedAppOrigin/);
  assert.match(confirmRoute, /isSafeRelativeCandidate/);
  assert.match(confirmRoute, /auth_error=confirm_failed/);

  const loginForm = readRel(WEB_DIR, 'src/features/auth/frontend/LoginForm.jsx');
  assert.match(loginForm, /noValidate/);
  assert.match(loginForm, /v2026\.12|Terms of Service/);
  assert.match(loginForm, /\/api\/auth\/check-register-email/);
  assert.match(loginForm, /turnstileToken/);
  assert.match(loginForm, /reset=true/);
});

// ============================================================================
// 3. 50K DICTIONARY, SEO, SITEMAP, ROBOTS & ANTI-CLOAKING
// ============================================================================
test('SEO & Dictionary: N4-N1 completeness sitemap (500/level, zero N5), robots, JSON-LD & API bounds', () => {
  const dictServer = readRel(WEB_DIR, 'src/lib/dictionaryServer.js');
  assert.match(dictServer, /\['N4',\s*'N3',\s*'N2',\s*'N1'\]/);
  assert.match(dictServer, /Math\.min\(Math\.max\(1,\s*Number\(perLevelLimit\) \|\| 500\),\s*500\)/);
  assert.match(dictServer, /dictionary_senses/);
  assert.match(dictServer, /dictionary_examples/);
  assert.match(dictServer, /dictionary_kanji/);
  assert.match(dictServer, /_completeness/);

  const sitemap = readRel(WEB_DIR, 'src/app/sitemap.js');
  assert.match(sitemap, /getTopDictionaryEntries\(500,\s*\['N4',\s*'N3',\s*'N2',\s*'N1'\]\)/);
  for (const route of [
    '/guide',
    '/mock-exam',
    '/dictionary',
    '/jlpt/n5',
    '/jlpt/n4',
    '/jlpt/n3',
    '/jlpt/n2',
    '/jlpt/n1',
    '/practice/kanji',
    '/practice/vocabulary',
    '/practice/grammar',
    '/practice/comprehension',
    '/practice/listening',
  ]) {
    assert.ok(sitemap.includes(route), `sitemap.js must include ${route}`);
  }
  assert.doesNotMatch(sitemap, /https:\/\/otakufy\.app\b/);

  const robots = readRel(WEB_DIR, 'src/app/robots.js');
  assert.match(robots, /'\/guide'/);
  assert.match(robots, /'\/practice\/'/);
  assert.match(robots, /'\/jlpt\/'/);
  assert.match(robots, /'\/api\/'/);
  assert.match(robots, /https:\/\/otakufy\.vercel\.app/);

  const dictApi = readRel(WEB_DIR, 'src/app/api/dictionary/route.js');
  assert.match(dictApi, /rateLimitMax:\s*60/);
  assert.match(dictApi, /\.slice\(0,\s*64\)/);
  assert.match(dictApi, /search_dictionary_v2/);
  assert.match(dictApi, /ALLOWED_LEVELS/);

  const layout = readRel(WEB_DIR, 'src/app/layout.js');
  assert.match(layout, /'@type':\s*'WebSite'|"@type":\s*"WebSite"/);
  assert.match(layout, /'@type':\s*'WebApplication'|"@type":\s*"WebApplication"/);

  const mockPage = readRel(WEB_DIR, 'src/app/mock-exam/page.js');
  assert.match(mockPage, /'@type':\s*'LearningResource'/);

  const helpLayout = readRel(WEB_DIR, 'src/app/help/layout.js');
  assert.match(helpLayout, /'@type':\s*'FAQPage'/);

  // Anti-cloaking guard on SEO pages
  for (const seoPage of [
    'src/app/guide/page.js',
    'src/app/jlpt/[level]/page.js',
    'src/app/practice/[category]/page.js',
  ]) {
    const src = readRel(WEB_DIR, seoPage);
    assert.doesNotMatch(src, /visibility:\s*hidden|display:\s*none|sr-only.*sample/i, `${seoPage} must not hide SEO content`);
  }

  const practicePage = readRel(WEB_DIR, 'src/app/practice/[category]/page.js');
  assert.match(practicePage, /<Suspense/);
});

// ============================================================================
// 4. MOBILE OVERHAUL, TTS BLOB PRELOAD, 1-ENTER SUBMIT, PROXY & CSP
// ============================================================================
test('Practice UX & TTS: zero speechSynthesis fallback, TTS preload, reveal lock, 1-enter submit & proxy allowlist', () => {
  const flashcard = readRel(WEB_DIR, 'src/features/practice/components/FlashcardView.jsx');
  assert.doesNotMatch(flashcard, /speechSynthesis/, 'FlashcardView must never fall back to browser speechSynthesis');
  assert.match(flashcard, /\/api\/listening\/tts\?text=/);
  assert.doesNotMatch(flashcard, /armedEnterRef/);
  assert.match(flashcard, /handleNextAndKeepKeyboard/);
  assert.match(flashcard, /disabled=\{status !== 'idle' \|\| showSaveModal\}/);
  assert.match(flashcard, /pointer-events-none select-none/);
  assert.match(flashcard, /AUTO_FLIP_MOBILE/);

  const backendProxy = readRel(WEB_DIR, 'src/lib/backendProxy.js');
  assert.match(backendProxy, /'tts'/);
  assert.match(backendProxy, /'cards-by-ids'/);
  assert.match(backendProxy, /verifyGuestPassCookie/);
  assert.match(backendProxy, /TURNSTILE_REQUIRED/);
  assert.match(backendProxy, /isEdgeCacheableMeta = servicePrefix === 'practice' && subPath === 'meta'/);
  assert.match(backendProxy, /NODE_ENV === 'production' \? '' : 'otakufy-local-proxy-secret'/);

  const proxyMw = readRel(WEB_DIR, 'src/proxy.js');
  assert.match(proxyMw, /media-src 'self' blob:/);
  assert.match(proxyMw, /protectedPaths = \['\/friends'\]/);
  assert.match(proxyMw, /reset.*true/);
  assert.match(proxyMw, /api\//);
});

test('Styling [Tailwind v4 & Dark Mode]: globals.css enforces class-based dark variant and nav surface calibration', () => {
  const globalsCss = readRel(WEB_DIR, 'src/app/globals.css');
  assert.match(globalsCss, /@custom-variant dark \(&:where\(\.dark, \.dark \*\)\);/);
  assert.match(globalsCss, /\.site-primary-nav/);
  assert.match(globalsCss, /#000000/);
});

// ============================================================================
// 5. DB MIGRATIONS, GITIGNORE SHIELDING & TRACKED SECRET HYGIENE
// ============================================================================
test('Database Migrations: all v2.0-v2.1 migrations exist with least-privilege ACLs and search_path pinning', () => {
  const migDir = path.join(ROOT_DIR, 'supabase', 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  for (const required of [
    '20261203_phase1_furigana_rls.sql',
    '20261203_phase2_rls_and_storage.sql',
    '20261203_phase8_progression_and_rls_lockdown.sql',
    '20261204_phase11_quest_session_and_avatar_hardening.sql',
    '20261204_phase17_rpc_acl_and_avatar_trigger.sql',
    '20261205_phase25_rpc_view_audit_and_locks.sql',
    '20261206_current_user_has_password.sql',
    '20261207_remove_user_password_rpc.sql',
    '20261208_email_exclusivity_rpc.sql',
    '20261209_unique_usernames.sql',
    '20261210_dictionary_50k_schema.sql',
    '20261210_dictionary_50k_search_rpc.sql',
  ]) {
    assert.ok(files.includes(required), `Missing required migration: ${required}`);
  }

  const allSql = files.map((f) => fs.readFileSync(path.join(migDir, f), 'utf8')).join('\n');
  assert.match(allSql, /profiles_username_lower_uidx/i);
  assert.match(allSql, /check_username_available/i);
  assert.match(allSql, /check_email_in_use/i);
  assert.match(allSql, /search_dictionary_v2/i);

  assert.ok(files.includes('20261207_phase1_corpus_lockdown.sql'), 'Missing Phase 1 corpus lockdown migration');
  const p1Sql = fs.readFileSync(path.join(migDir, '20261207_phase1_corpus_lockdown.sql'), 'utf8');
  assert.match(p1Sql, /REVOKE ALL ON FUNCTION public\.search_kanji_cards/i);
  assert.match(p1Sql, /REVOKE ALL ON FUNCTION public\.search_grammar_cards/i);
  assert.match(p1Sql, /REVOKE ALL ON FUNCTION public\.search_vocabulary_cards/i);
  assert.match(p1Sql, /REVOKE ALL ON TABLE[\s\S]*comprehension_questions[\s\S]*vocabulary_questions[\s\S]*FROM PUBLIC, anon, authenticated/i);
});

test('Phase 1 [CRIT-01]: Proxy allowlist, SRS hydration, and Mock Exam server-grading contracts hold', () => {
  const proxySrc = readRel(WEB_DIR, 'src/lib/backendProxy.js');
  assert.match(proxySrc, /'srs-due'/);
  assert.match(proxySrc, /'advance'/);
  assert.match(proxySrc, /'grade-demo'/);

  const engineSrc = readRel(WEB_DIR, 'src/features/practice/hooks/useQuizEngine.js');
  assert.match(engineSrc, /fetchSrsDueCards/);
  assert.doesNotMatch(engineSrc, /supabase\.from\(table\)\.select/);

  const mockClientSrc = readRel(WEB_DIR, 'src/features/mock-exam/components/MockExamClient.jsx');
  assert.match(mockClientSrc, /\/api\/mock-exam\/grade-demo/);
  assert.match(mockClientSrc, /mergeCorrectAnswersIntoExam/);
});

test('Phase 2-4 [HIGH-01..05, MED-01..03]: Server grading, Turnstile fail-closed, privacy escape, TTS auth, auth/confirm & GDPR opt-in', async () => {
  const proxySrc = readRel(WEB_DIR, 'src/lib/backendProxy.js');
  for (const r of ['grade', 'reveal', 'srs-add', 'complete-session']) {
    assert.ok(proxySrc.includes(`'${r}'`), `backendProxy missing route ${r}`);
  }

  const engineSrc = readRel(WEB_DIR, 'src/features/practice/hooks/useQuizEngine.js');
  assert.match(engineSrc, /gradePracticeAnswer/);
  assert.match(engineSrc, /revealPracticeCard/);
  assert.doesNotMatch(engineSrc, /\.from\('srs_reviews'\)/);

  const summarySrc = readRel(WEB_DIR, 'src/features/practice/components/SessionSummary.jsx');
  assert.match(summarySrc, /addCardsToSrs/);
  assert.doesNotMatch(summarySrc, /addBatchSrsReviews/);

  const flashView = readRel(WEB_DIR, 'src/features/practice/components/FlashcardView.jsx');
  assert.match(flashView, /getAuthHeaders/);

  const socialRepo = readRel(WEB_DIR, 'src/features/profile/repositories/SocialRepository.js');
  assert.match(socialRepo, /privacy_setting',\s*'private'/);

  const turnstileSrc = readRel(WEB_DIR, 'src/lib/turnstile.js');
  assert.match(turnstileSrc, /status:\s*503/);
  assert.match(turnstileSrc, /challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);

  const webProxy = readRel(WEB_DIR, 'src/proxy.js');
  assert.match(webProxy, /challenges\.cloudflare\.com/);
  assert.match(webProxy, /frame-src/);

  const settingsSrc = readRel(WEB_DIR, 'src/app/settings/page.js');
  assert.match(settingsSrc, /useState\(true\)/);
  assert.match(settingsSrc, /ANALYTICS_CONSENT_KEY/);
  assert.match(settingsSrc, /!==\s*'denied'/);

  const exportSrc = readRel(WEB_DIR, 'src/app/api/account/export/route.js');
  assert.match(exportSrc, /secondary_email/);
  assert.match(exportSrc, /identities/);

  const migDir = path.join(ROOT_DIR, 'supabase', 'migrations');
  const p2Sql = fs.readFileSync(path.join(migDir, '20261207_phase2_progression_and_privacy.sql'), 'utf8');
  assert.match(p2Sql, /REVOKE INSERT, UPDATE, DELETE ON public\.user_item_progress, public\.srs_reviews/i);
  assert.match(p2Sql, /complete_srs_review_item/i);
  assert.match(p2Sql, /REVOKE ALL ON FUNCTION public\.check_email_in_use/i);
  assert.match(p2Sql, /privacy_setting.*<> 'private'/i);

  const p4Sql = fs.readFileSync(path.join(migDir, '20261207_phase4_email_exclusivity.sql'), 'utf8');
  assert.match(p4Sql, /secondary_email/i);
});

test('Phase 5-6 [MED-04..07, LOW-01..04, INFO-01..04, Silent Bugs]: Grants, app_metadata admin, JSON-LD escape, trigram & hygiene', async () => {
  const { serializeJsonLd } = await import('../src/lib/sanitize.js');
  const escaped = serializeJsonLd({ html: '</script><script>alert(1)</script>' });
  assert.equal(escaped.includes('</script>'), false);
  assert.equal(escaped.includes('\\u003c/script>'), true);

  for (const pageRel of [
    'src/app/layout.js',
    'src/app/dictionary/[id]/page.js',
    'src/app/help/layout.js',
    'src/app/jlpt/[level]/page.js',
    'src/app/mock-exam/page.js',
  ]) {
    const src = readRel(WEB_DIR, pageRel);
    assert.match(src, /serializeJsonLd\(/, `${pageRel} must use serializeJsonLd`);
  }

  const baseApi = readRel(WEB_DIR, 'src/lib/BaseApiRoute.js');
  assert.match(baseApi, /app_metadata\?\.role\s*!==\s*'admin'/);
  assert.doesNotMatch(baseApi, /ADMIN_USER_UUID/);

  const useSug = readRel(WEB_DIR, 'src/features/suggestions/hooks/useSuggestions.js');
  assert.match(useSug, /app_metadata\?\.role\s*===\s*'admin'/);
  assert.doesNotMatch(useSug, /NEXT_PUBLIC_ADMIN_USER_UUID/);

  const sugRepo = readRel(WEB_DIR, 'src/features/suggestions/repositories/SuggestionRepository.js');
  assert.match(sugRepo, /get_public_suggestions/);
  assert.doesNotMatch(sugRepo, /public_suggestions_view/);

  const dictRoute = readRel(WEB_DIR, 'src/app/api/dictionary/route.js');
  assert.doesNotMatch(dictRoute, /NextResponse\.json\(\s*\{\s*error:\s*(?:error\.message|err\?\.message)/);
  assert.match(dictRoute, /NextResponse\.json\(\s*\{\s*error:\s*'Dictionary search failed'/);

  const nextCfg = readRel(WEB_DIR, 'next.config.mjs');
  assert.match(nextCfg, /poweredByHeader:\s*false/);
  assert.match(nextCfg, /NEXT_PUBLIC_SUPABASE_URL/);

  const avatarSec = readRel(WEB_DIR, 'src/lib/avatarSecurity.js');
  assert.match(avatarSec, /NEXT_PUBLIC_SUPABASE_URL/);

  const rateLimit = readRel(WEB_DIR, 'src/lib/rateLimit.js');
  assert.match(rateLimit, /recordTokenRevocation/);
  assert.match(rateLimit, /if \(vercelIp\) return vercelIp;\s*\n\s*if \(process\.env\.VERCEL \|\| process\.env\.NODE_ENV === 'production'\)/);

  for (const p of ['practice', 'listening', 'mock-exam']) {
    const routeSrc = readRel(WEB_DIR, `src/app/api/${p}/[...path]/route.js`);
    assert.match(routeSrc, /export const HEAD = handler/);
  }

  const migDir = path.join(ROOT_DIR, 'supabase', 'migrations');
  const p5Sql = fs.readFileSync(path.join(migDir, '20261207_phase5_grants_admin_and_trgm.sql'), 'utf8');
  assert.match(p5Sql, /REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public/i);
  assert.match(p5Sql, /DROP VIEW IF EXISTS public\.public_suggestions_view/i);
  assert.match(p5Sql, /ALTER EXTENSION pg_trgm SET SCHEMA extensions/i);
  assert.match(p5Sql, /dict_senses_glosses_trgm_idx/i);

  const p6Sql = fs.readFileSync(path.join(migDir, '20261207_phase6_triggers_and_storage.sql'), 'utf8');
  assert.match(p6Sql, /DROP TRIGGER IF EXISTS tr_protect_profile_fields ON public\.profiles/i);
  assert.match(p6Sql, /CREATE POLICY "Users can list own avatars"/i);
});

test('Git Shielding & Secret Hygiene: .gitignore protects sensitive dirs and tracked files contain zero secrets or forbidden paths', () => {
  const gitignore = readRel(ROOT_DIR, '.gitignore');
  for (const entry of ['.env*', 'docs/', 'api/data/', 'api/.cache/', 'data_pipeline/']) {
    assert.ok(gitignore.includes(entry), `.gitignore must shield ${entry}`);
  }

  const tracked = execSync('git ls-files', { cwd: ROOT_DIR, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);

  for (const file of tracked) {
    assert.ok(!file.startsWith('docs/'), `Forbidden tracked docs file: ${file}`);
    assert.ok(!file.startsWith('api/data/'), `Forbidden tracked private deck file: ${file}`);
    assert.ok(!file.startsWith('api/.cache/'), `Forbidden tracked cache file: ${file}`);
    assert.ok(!file.startsWith('data_pipeline/'), `Forbidden tracked pipeline file: ${file}`);
    if (file === '.env' || (file.startsWith('.env.') && file !== '.env.example')) {
      assert.fail(`Forbidden tracked env file: ${file}`);
    }
  }

  const secretRx = /sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/;
  for (const file of tracked) {
    if (/\.(png|jpg|jpeg|mp3|gz|pdf|ico|woff2?)$/i.test(file)) continue;
    const full = path.join(ROOT_DIR, file);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    assert.ok(!secretRx.test(content), `Secret pattern detected in tracked file: ${file}`);
  }
});

// ============================================================================
// 6. CORE ENGINE RUNTIME UNIT TESTS (GRADING, QUADRATIC LEVEL/XP, MOCK SCORING)
// ============================================================================
test('Core Engine: validateField grading, quadratic levelUtils & mockScoring invariants', async () => {
  const { validateField } = await import('../src/features/practice/utils/validationUtils.js');
  // Reading mode: converts romaji to kana, strict (no typo forgiveness)
  assert.equal(validateField('keizai', ['けいざい'], true), true);
  assert.equal(validateField('keizau', ['けいざい'], true), false);
  // Meaning mode: strips punctuation/filler words & supports typo tolerance on >3 char tokens
  assert.equal(validateField('to study (hard)', ['study hard'], false), true);
  assert.equal(validateField('econmy', ['economy'], false), true);
  assert.equal(validateField('cat', ['dog'], false), false);
  assert.equal(validateField('   ', ['anything'], false), false);

  const { calculateLevelStats, getAutoJlptLevel } = await import('../src/features/profile/utils/levelUtils.js');
  // Quadratic formula: floor(sqrt(xp / 500)) + 1 (must match SQL award_quiz_xp / claim_quest_reward)
  assert.equal(calculateLevelStats(0).calculatedLevel, 1);
  assert.equal(calculateLevelStats(499).calculatedLevel, 1);
  assert.equal(calculateLevelStats(500).calculatedLevel, 2);
  assert.equal(calculateLevelStats(2000).calculatedLevel, 3);
  assert.equal(getAutoJlptLevel(1), 'N5');
  assert.equal(getAutoJlptLevel(25), 'N4');
  assert.equal(getAutoJlptLevel(45), 'N3');
  assert.equal(getAutoJlptLevel(75), 'N2');
  assert.equal(getAutoJlptLevel(90), 'N1');

  const { formatTimer, computeMockScorecard } = await import('../src/features/mock-exam/utils/mockScoring.js');
  assert.equal(formatTimer(65), '01:05');
  assert.equal(formatTimer(3661), '1:01:01');

  const sampleExam = {
    config: { mode: '3sec', pass_total: 100, lang_min: 19, read_min: 19, listen_min: 19 },
    part1: {
      questions: [
        { id: 'v1', section: 'vocabulary', correct_answer: 'A' },
        { id: 'r1', section: 'reading', correct_answer: 'B' },
      ],
    },
    part2: {
      questions: [{ id: 'l1', section: 'listening', correct_answer: 'C' }],
    },
  };
  const perfect = computeMockScorecard(sampleExam, { v1: 'A', r1: 'B', l1: 'C' });
  assert.equal(perfect.totalScore, 180);
  assert.equal(perfect.passed, true);

  // Sectional fail: 0 on listening fails overall even if total >= 100
  const secFail = computeMockScorecard(sampleExam, { v1: 'A', r1: 'B', l1: 'WRONG' });
  assert.equal(secFail.totalScore, 120);
  assert.equal(secFail.passed, false);
});

test('README Hygiene: README.md passes seasonal MathJax validator', () => {
  execSync(
    'python -c "from pathlib import Path; import sys; sys.path.insert(0, \'.github/scripts\'); import update_readme_season as u; u.validate_mathjax(Path(\'README.md\').read_text(encoding=\'utf-8\'))"',
    { cwd: ROOT_DIR, encoding: 'utf8' }
  );
});

// ============================================================================
// 7. ROUND 7 PHASES 1 & 2 INVARIANTS
// ============================================================================
test('Round 7 Phase 1 [HIGH-01, HIGH-03]: SQL atomic receipts, QuizEngine session_id & mode_key contracts', () => {
  const migSql = readRel(ROOT_DIR, 'supabase/migrations/20261211_01_round7_atomic_progression.sql');
  assert.match(migSql, /DROP FUNCTION IF EXISTS public\.start_quiz_session\(integer\)/i);
  assert.match(migSql, /CREATE OR REPLACE FUNCTION public\.start_quiz_session\s*\(\s*p_card_amount integer,\s*p_category text DEFAULT 'random'::text/i);
  assert.match(migSql, /CREATE OR REPLACE FUNCTION public\.record_srs_attempt\s*\(/i);
  assert.match(migSql, /CREATE OR REPLACE FUNCTION public\.record_graded_item\s*\(/i);
  assert.match(migSql, /CREATE OR REPLACE FUNCTION public\.record_mock_part_submission\s*\(/i);
  assert.match(migSql, /v_next_review > NOW\(\)/i);
  assert.match(migSql, /NOT COALESCE\(p_had_failure, false\) AND v_qlen >= 5 AND v_correct >= v_qlen/i);
  assert.match(migSql, /REVOKE ALL ON FUNCTION public\.record_graded_item.*FROM PUBLIC, anon, authenticated/is);
  assert.match(migSql, /GRANT EXECUTE ON FUNCTION public\.record_graded_item.*TO service_role/is);
  assert.match(migSql, /REVOKE ALL ON FUNCTION public\.record_mock_part_submission.*FROM PUBLIC, anon, authenticated/is);
  assert.match(migSql, /GRANT EXECUTE ON FUNCTION public\.record_mock_part_submission.*TO service_role/is);

  const practiceRepo = readRel(WEB_DIR, 'src/features/practice/repositories/PracticeRepository.js');
  assert.match(practiceRepo, /startQuizSession\([^)]*category\s*=\s*'random'\)/);
  assert.match(practiceRepo, /p_category:\s*category/);

  const quizEngine = readRel(WEB_DIR, 'src/features/practice/hooks/useQuizEngine.js');
  assert.match(quizEngine, /quizSessionIdRef/);
  assert.match(quizEngine, /ensureQuizSessionId/);
  assert.match(quizEngine, /mode_key:\s*level === 'SRS'\s*\?\s*null\s*:\s*practiceModeKey/);
  assert.doesNotMatch(quizEngine, /srs_attempts|srs_correct|srs_points/);
});

test('Round 7 Phase 2 [MED-01, MED-03, LOW-02, LOW-05, Bug #1]: authClaims, reauth, OAuth lockout, revocation & localhost prod lock', async () => {
  const { getLatestAuthTimestampByMethod } = await import('../src/lib/reauth.js');
  const claimsWithPasswordOnly = {
    amr: [
      { method: 'password', timestamp: 1700000100 },
      { method: 'refresh', timestamp: 1700000900 },
    ],
  };
  assert.equal(getLatestAuthTimestampByMethod(claimsWithPasswordOnly, new Set(['oauth'])), 0);
  assert.equal(getLatestAuthTimestampByMethod(claimsWithPasswordOnly, new Set(['password'])), 1700000100);

  const claimsWithOAuth = {
    amr: [
      { method: 'password', timestamp: 1700000100 },
      { method: 'oauth', timestamp: 1700000500 },
    ],
  };
  assert.equal(getLatestAuthTimestampByMethod(claimsWithOAuth, new Set(['oauth'])), 1700000500);

  // deletionToken.resolveAllowedAppOrigin must block localhost:3000 when NODE_ENV === 'production'
  const prodOriginCheck = execSync(
    'node --input-type=module -e "import assert from \'node:assert/strict\'; import { resolveAllowedAppOrigin } from \'./src/lib/deletionToken.js\'; const makeReq = (h) => ({ headers: { get: (k) => h[k.toLowerCase()] ?? null } }); assert.equal(resolveAllowedAppOrigin(makeReq({ origin: \'http://localhost:3000\' })), \'https://otakufy.vercel.app\'); assert.equal(resolveAllowedAppOrigin(makeReq({ host: \'localhost:3000\' })), \'https://otakufy.vercel.app\'); console.log(\'PROD_OK\');"',
    { cwd: WEB_DIR, env: { ...process.env, NODE_ENV: 'production' }, encoding: 'utf8' }
  );
  assert.match(prodOriginCheck, /PROD_OK/);

  const reauthSrc = readRel(WEB_DIR, 'src/lib/reauth.js');
  assert.doesNotMatch(reauthSrc, /isOAuthVerified/);
  assert.match(reauthSrc, /allowFreshOAuth/);
  assert.match(reauthSrc, /getLatestAuthTimestampByMethod\(claims,\s*new Set\(\['oauth'\]\)\)/);

  const changeEmailSrc = readRel(WEB_DIR, 'src/app/api/change-email/route.js');
  assert.doesNotMatch(changeEmailSrc, /isOAuthVerified/);
  assert.match(changeEmailSrc, /allowFreshOAuth:\s*true/);
  assert.match(changeEmailSrc, /cleanTargetEmail/);

  const profileSettingsSrc = readRel(WEB_DIR, 'src/features/profile/frontend/ProfileSettings.jsx');
  assert.doesNotMatch(profileSettingsSrc, /isOAuthVerified:\s*isGoogleVerifiedForEmail/);

  const rateLimitSrc = readRel(WEB_DIR, 'src/lib/rateLimit.js');
  assert.match(rateLimitSrc, /\/auth\/v1\/logout\?scope=others/);
  assert.match(rateLimitSrc, /recordTokenRevocation\s*\(\s*userId,\s*accessToken\s*=\s*null\s*\)/);

  const changePwdSrc = readRel(WEB_DIR, 'src/app/api/change-password/route.js');
  assert.match(changePwdSrc, /await recordTokenRevocation\(currentUser\.id,\s*token\)/);

  const checkOauthSrc = readRel(WEB_DIR, 'src/app/api/auth/check-oauth-login/route.js');
  assert.match(checkOauthSrc, /user\?\.app_metadata\?\.email_first_verified/);
  assert.match(checkOauthSrc, /\(hasPwd === true && hasEmailIdentity\) \|\| \(isEmailFirstVerified && hasExistingProfile\)/);
  assert.match(checkOauthSrc, /verifyGoogleIdentityExclusivity/);
  const googleIdentitySrc = readRel(WEB_DIR, 'src/lib/googleIdentity.js');
  assert.match(googleIdentitySrc, /status:\s*409/);

  const connectedAuthSrc = readRel(WEB_DIR, 'src/features/profile/frontend/ConnectedAuthSection.jsx');
  assert.match(connectedAuthSrc, /refreshLatestSession/);
});

test('Round 7 Phase 3 & 4: Dead RPC cleanup, consolidated migration order, workflow SHA pins, exact devDeps & furigana quotas', () => {
  // 1. Dead badge RPC removed from PracticeRepository
  const practiceRepo = readRel(WEB_DIR, 'src/features/practice/repositories/PracticeRepository.js');
  assert.doesNotMatch(practiceRepo, /checkAndAwardBadges|check_and_award_badges/);

  // 2. Lexicographical migration replay ends in hardened Round 7 state
  const migFiles = fs
    .readdirSync(path.join(ROOT_DIR, 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const r7Idx1 = migFiles.indexOf('20261211_01_round7_atomic_progression.sql');
  const r7Idx2 = migFiles.indexOf('20261211_02_round7_security_consolidation.sql');
  const r8Idx1 = migFiles.indexOf('20261211_03_round8_core_hardening.sql');
  const mockIdx = migFiles.indexOf('20261212_mock_exam_partial_sticky.sql');
  const quizIdx = migFiles.indexOf('20261213_fix_quiz_sessions_status_check.sql');
  const xpIdx = migFiles.indexOf('20261214_xp_per_question_and_5q_streak.sql');
  const questIdx = migFiles.indexOf('20261215_atomic_daily_xp_and_quests.sql');
  const autoClaimIdx = migFiles.indexOf('20261216_auto_claim_completed_quests.sql');
  const lbRankIdx = migFiles.indexOf('20261217_02_leaderboard_jlpt_rank.sql');
  const statsRankIdx = migFiles.indexOf('20261217_03_badge_ranks_and_study_stats.sql');
  const badgeIdx = migFiles.indexOf('20261217_jlpt_badge_exams.sql');
  const apiCleanupIdx = migFiles.indexOf('20261218_api_cleanup_drop_dead_rpcs.sql');
  assert.ok(
    r7Idx1 !== -1 &&
      r7Idx2 > r7Idx1 &&
      r8Idx1 > r7Idx2 &&
      mockIdx > r8Idx1 &&
      quizIdx > mockIdx &&
      xpIdx > quizIdx &&
      questIdx > xpIdx &&
      autoClaimIdx > questIdx &&
      lbRankIdx > autoClaimIdx &&
      statsRankIdx > lbRankIdx &&
      badgeIdx > statsRankIdx &&
      apiCleanupIdx === migFiles.length - 1 &&
      apiCleanupIdx > badgeIdx
  );

  const consolSql = readRel(ROOT_DIR, 'supabase/migrations/20261211_02_round7_security_consolidation.sql');
  assert.match(consolSql, /DROP POLICY IF EXISTS "Users can insert suggestions" ON public\.suggestions/i);
  assert.match(consolSql, /DROP FUNCTION IF EXISTS public\.protect_profile_fields\(\)/i);
  assert.match(consolSql, /DROP FUNCTION IF EXISTS public\.check_and_award_badges\(\)/i);
  assert.match(consolSql, /REVOKE INSERT, UPDATE, DELETE ON public\.suggestions, public\.suggestion_votes FROM PUBLIC, anon, authenticated/i);
  assert.match(consolSql, /GRANT EXECUTE ON FUNCTION public\.check_email_in_use\(text, uuid\) TO service_role/i);
  assert.match(consolSql, /GRANT EXECUTE ON FUNCTION public\.search_dictionary_v2\(text, text, integer, integer\) TO service_role/i);

  // 3. All third-party workflow actions pinned to 40-hex commit SHAs
  const wfDir = path.join(ROOT_DIR, '.github', 'workflows');
  for (const wfFile of fs.readdirSync(wfDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))) {
    const content = fs.readFileSync(path.join(wfDir, wfFile), 'utf8');
    const usesLines = [...content.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)].map((m) => m[1]);
    assert.ok(usesLines.length > 0, `Expected uses: directives in ${wfFile}`);
    for (const ref of usesLines) {
      assert.match(ref, /^[^@]+@[0-9a-f]{40}$/i, `Unpinned action ref in ${wfFile}: ${ref}`);
    }
  }

  // 4. Exact-pinned devDependencies matching lockfile
  const webPkg = JSON.parse(readRel(WEB_DIR, 'package.json'));
  const lockPkg = JSON.parse(readRel(ROOT_DIR, 'package-lock.json'));
  for (const dep of ['@tailwindcss/postcss', 'eslint', 'tailwindcss', 'typescript']) {
    const spec = webPkg.devDependencies[dep];
    assert.ok(spec && !/^[\^~]/.test(spec), `Expected exact version pin for ${dep}, got ${spec}`);
    const locked = lockPkg.packages[`node_modules/${dep}`]?.version || lockPkg.packages[`web/node_modules/${dep}`]?.version;
    assert.equal(spec, locked, `${dep} version mismatch with package-lock.json`);
  }

  // 5. Furigana Open/Free unauthenticated caps + authenticated Upstash daily write quota
  const furiganaSrc = readRel(WEB_DIR, 'src/app/api/furigana/route.js');
  assert.match(furiganaSrc, /ANON_FURIGANA_RATE_LIMIT\s*=\s*30/);
  assert.match(furiganaSrc, /ANON_BATCH_MAX_ITEMS\s*=\s*100/);
  assert.match(furiganaSrc, /ANON_BATCH_MAX_CHARS\s*=\s*10000/);
  assert.match(furiganaSrc, /AUTH_DAILY_CACHE_ROW_LIMIT\s*=\s*200/);
  assert.match(furiganaSrc, /consumeUpstashDailyQuota/);

  // 6. Accepted trade-offs documented in SECURITY_AUDIT_HISTORY.md (gitignored docs/ skipped on clean CI checkouts)
  const historyPath = path.join(ROOT_DIR, 'docs/SECURITY_AUDIT_HISTORY.md');
  if (fs.existsSync(historyPath)) {
    const historyMd = fs.readFileSync(historyPath, 'utf8');
    assert.match(historyMd, /style-src 'self' 'unsafe-inline'/);
    assert.match(historyMd, /402 Payment Required/);
  }
});

test('Guest Public Routes & E2E Fixes: /api/leaderboard, /api/profile/[id] strict public filter, UserMenu dedupe, CLEARED retry & save stripping', () => {
  const lbRoute = readRel(WEB_DIR, 'src/app/api/leaderboard/route.js');
  assert.match(lbRoute, /global_leaderboard/);
  assert.match(lbRoute, /s-maxage=60/);

  const profileRoute = readRel(WEB_DIR, 'src/app/api/profile/[id]/route.js');
  assert.match(profileRoute, /UUID_RE/);
  assert.match(profileRoute, /\.eq\('privacy_setting',\s*'public'\)/);
  assert.doesNotMatch(profileRoute, /get_profile_safely/);

  const lbPage = readRel(WEB_DIR, 'src/app/leaderboard/page.js');
  assert.match(lbPage, /fetch\('\/api\/leaderboard'\)/);
  assert.doesNotMatch(lbPage, /\.from\('global_leaderboard'\)/);

  const preload = readRel(WEB_DIR, 'src/lib/routePreload.js');
  assert.match(preload, /fetch\('\/api\/leaderboard'\)/);
  assert.doesNotMatch(preload, /\.from\('global_leaderboard'\)/);

  const publicProfilePage = readRel(WEB_DIR, 'src/app/profile/[id]/page.js');
  assert.match(publicProfilePage, /\/api\/profile\/\$\{encodeURIComponent\(id\)\}/);

  const userMenu = readRel(WEB_DIR, 'src/features/auth/frontend/UserMenu.jsx');
  assert.match(userMenu, /profileFetchInFlightRef/);
  assert.match(userMenu, /activeUserIdRef/);
  assert.doesNotMatch(userMenu, /\},\s*\[user\?\.id,\s*fetchProfileData\]\)/);

  const flashView = readRel(WEB_DIR, 'src/features/practice/components/FlashcardView.jsx');
  assert.doesNotMatch(flashView, /initialQueueLength - Math\.max\(0, queue\.length - currentIndex\)/);
  assert.match(flashView, /const remainingIds = new Set\(\);/);
  assert.match(flashView, /const clearedIds = new Set\(\);/);

  const engineSrc = readRel(WEB_DIR, 'src/features/practice/hooks/useQuizEngine.js');
  assert.match(engineSrc, /const loadedUniqueCount = new Set\(/);

  const persist = readRel(WEB_DIR, 'src/features/practice/hooks/useQuizPersistence.js');
  assert.match(persist, /stripDecodedFieldsForSave/);
});

test('Round 8 Hardening: Furigana body/type guards, redacted export, remove-password fresh metadata & SQL migration', () => {
  const furiganaSrc = readRel(WEB_DIR, 'src/app/api/furigana/route.js');
  assert.match(furiganaSrc, /Buffer\.byteLength\(rawBody,\s*'utf8'\)\s*>\s*64\s*\*\s*1024/);
  assert.match(furiganaSrc, /status:\s*413/);
  assert.match(furiganaSrc, /texts\.some\(\(val\)\s*=>\s*typeof val !== 'string'\)/);
  assert.match(furiganaSrc, /!Number\.isFinite\(totalLength\)/);

  const exportSrc = readRel(WEB_DIR, 'src/app/api/account/export/route.js');
  assert.match(exportSrc, /this\.getSupabaseAdmin\(\)/);
  assert.match(exportSrc, /\.select\('mode_key,\s*active_ids,\s*seen_ids,\s*batch_issued_at,\s*updated_at'\)/);
  assert.doesNotMatch(exportSrc, /userClient\.from\('user_active_batches'\)/);

  const r8Sql = readRel(ROOT_DIR, 'supabase/migrations/20261211_03_round8_core_hardening.sql');
  assert.match(r8Sql, /ADD COLUMN IF NOT EXISTS xp_awarded boolean NOT NULL DEFAULT false/i);
  assert.match(r8Sql, /ELSIF p_action IN \('reveal', 'grade'\)/i);
  assert.match(r8Sql, /pg_advisory_xact_lock\(hashtext\('start_quiz_session:' \|\| v_user_id::text\)\)/i);
  assert.match(r8Sql, /pg_advisory_xact_lock\(hashtext\('submit_suggestion:' \|\| v_user_id::text\)\)/i);
  assert.match(r8Sql, /COALESCE\(p\.privacy_setting, 'public'\) <> 'public'/i);
  assert.match(r8Sql, /REVOKE SELECT ON public\.user_active_batches FROM PUBLIC, anon, authenticated/i);
});

// ============================================================================
// 7. RUNTIME TESTS FOR ROUND 6-8 SECURITY LIBRARIES & PRE-COMMIT GATE REGEXES
// ============================================================================
test('Runtime Security: turnstile.js fails closed in prod, validates tokens, and forwards Vercel IP', async () => {
  const { verifyTurnstileToken } = await import('../src/lib/turnstile.js');
  const origEnv = process.env.NODE_ENV;
  const origSecret = process.env.TURNSTILE_SECRET_KEY;
  const origFetch = globalThis.fetch;

  try {
    // Prod with missing secret -> 503 fail-closed
    process.env.NODE_ENV = 'production';
    delete process.env.TURNSTILE_SECRET_KEY;
    const req = new Request('https://otakufy.vercel.app/api/auth/check-register-email', {
      headers: { 'x-vercel-forwarded-for': '203.0.113.9' },
    });
    const r503 = await verifyTurnstileToken('tok', req);
    assert.equal(r503.ok, false);
    assert.equal(r503.status, 503);

    // Non-prod with missing secret -> ok
    process.env.NODE_ENV = 'test';
    const rDev = await verifyTurnstileToken('', req);
    assert.equal(rDev.ok, true);

    // With secret set: invalid/oversized token -> 400
    process.env.NODE_ENV = 'production';
    process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    assert.equal((await verifyTurnstileToken('', req)).status, 400);
    assert.equal((await verifyTurnstileToken('a'.repeat(4097), req)).status, 400);

    // Mocked failure -> 403
    globalThis.fetch = async () => new Response(JSON.stringify({ success: false }), { status: 200 });
    assert.equal((await verifyTurnstileToken('bad-tok', req)).status, 403);

    // Mocked upstream error -> 502
    globalThis.fetch = async () => new Response('err', { status: 500 });
    assert.equal((await verifyTurnstileToken('tok', req)).status, 502);

    // Mocked success -> ok + forwards Vercel IP
    let capturedBody = '';
    globalThis.fetch = async (_url, opts) => {
      capturedBody = String(opts?.body || '');
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };
    const rOk = await verifyTurnstileToken('good-tok', req);
    assert.equal(rOk.ok, true);
    assert.match(capturedBody, /remoteip=203\.0\.113\.9/);
  } finally {
    process.env.NODE_ENV = origEnv;
    if (origSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = origSecret;
    globalThis.fetch = origFetch;
  }
});

test('Runtime Security: authClaims.js & reauth.js enforce interactive amr, method scoping & fresh re-auth contracts', async () => {
  const { decodeJwtClaims, getLatestAuthTimestamp, getLatestAuthTimestampByMethod } = await import('../src/lib/reauth.js');
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = `${b64u({ alg: 'ES256' })}.${b64u({
    sub: 'u-1',
    iat: nowSec,
    amr: [
      { method: 'password', timestamp: nowSec - 1200 },
      { method: 'oauth', timestamp: nowSec - 30 },
      { method: 'refresh', timestamp: nowSec },
    ],
  })}.sig`;

  const claims = decodeJwtClaims(jwt);
  assert.equal(claims.sub, 'u-1');
  assert.equal(getLatestAuthTimestamp(claims), nowSec - 30);
  assert.equal(getLatestAuthTimestampByMethod(claims, new Set(['password'])), nowSec - 1200);
  assert.equal(getLatestAuthTimestampByMethod(claims, new Set(['oauth'])), nowSec - 30);
  assert.equal(decodeJwtClaims('malformed-token'), null);

  const reauthSrc = readRel(WEB_DIR, 'src/lib/reauth.js');
  assert.match(reauthSrc, /REAUTH_WINDOW_SECONDS = 900/);
  assert.match(reauthSrc, /current_user_has_password/);
  assert.match(reauthSrc, /isFreshOAuthLink = Boolean\(allowFreshOAuth && matchingGoogleIdentity && isFreshOAuthSession\)/);
  assert.match(reauthSrc, /requiresReauth:\s*true/);
});

test('Runtime Security: serializeJsonLd, getClientIp prod trust, recordTokenRevocation, daily quota & gate patterns', async () => {
  const { serializeJsonLd } = await import('../src/lib/sanitize.js');
  const serialized = serializeJsonLd({ html: '</script><script>alert(1)</script>' });
  assert.ok(!serialized.includes('<'));
  assert.ok(serialized.includes('\\u003c/script>'));

  const { getClientIp, recordTokenRevocation, consumeUpstashDailyQuota } = await import('../src/lib/rateLimit.js');
  const origEnv = process.env.NODE_ENV;
  const origUrl = process.env.UPSTASH_REDIS_REST_URL;
  const origTok = process.env.UPSTASH_REDIS_REST_TOKEN;
  const origSbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const origSbAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const origFetch = globalThis.fetch;

  try {
    process.env.NODE_ENV = 'production';
    const spoofedReq = new Request('https://otakufy.vercel.app/api/test', {
      headers: {
        'x-forwarded-for': '1.2.3.4',
        'x-real-ip': '5.6.7.8',
        'x-vercel-forwarded-for': '203.0.113.42, 10.0.0.1',
      },
    });
    assert.equal(getClientIp(spoofedReq), '203.0.113.42');

    const noVercelHeaderReq = new Request('https://otakufy.vercel.app/api/test', {
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    assert.equal(getClientIp(noVercelHeaderReq), 'unknown');

    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'tok';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://mock.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';

    const calls = [];
    let quotaCount = 200;
    globalThis.fetch = async (url, opts) => {
      calls.push({ url: String(url), body: String(opts?.body || '') });
      if (String(url).includes('/auth/v1/logout?scope=others')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response(JSON.stringify([{ result: quotaCount }]), { status: 200 });
    };

    await recordTokenRevocation('user-rev-1', 'access-tok-123');
    assert.ok(calls.some((c) => c.url.includes('/auth/v1/logout?scope=others')));
    assert.ok(calls.some((c) => c.url.includes('/set/revoked_before:user-rev-1/') && c.url.includes('EX=86400')));

    assert.equal(await consumeUpstashDailyQuota('furigana', 'u1', 10, 200), true);
    quotaCount = 201;
    assert.equal(await consumeUpstashDailyQuota('furigana', 'u1', 10, 200), false);
  } finally {
    process.env.NODE_ENV = origEnv;
    if (origUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = origUrl;
    if (origTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = origTok;
    if (origSbUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = origSbUrl;
    if (origSbAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = origSbAnon;
    globalThis.fetch = origFetch;
  }

  // Verify pre_commit_gate.mjs secret and forbidden-path guards
  const gateSrc = readRel(ROOT_DIR, 'scripts/pre_commit_gate.mjs');
  assert.match(gateSrc, /docs\\\//);
  assert.match(gateSrc, /api\\\/data\\\//);
  assert.match(gateSrc, /sbp_\[A-Za-z0-9\]\{20,\}/);
});

// ============================================================================
// 8. WHOLE-SITE API ROUTE, PAGE, SENTRY, AVATAR, DELETION & REPOSITORY SWEEP
// ============================================================================
test('Whole-Site Sweep: every API route is guarded and every App Router page is safe & pure JS', () => {
  const apiRoutes = walkFiles(path.join(WEB_DIR, 'src', 'app', 'api')).filter((f) => f.endsWith('route.js'));
  assert.ok(apiRoutes.length >= 14, `Expected >= 14 API routes, found ${apiRoutes.length}`);

  for (const routeFile of apiRoutes) {
    const rel = path.relative(WEB_DIR, routeFile).replace(/\\/g, '/');
    const src = fs.readFileSync(routeFile, 'utf8');
    assert.match(src, /export\s+(?:async\s+function|const)\s+(GET|POST|HEAD|PUT|DELETE)\b/, `${rel} must export an HTTP handler`);
    const hasGuard =
      /BaseApiRoute|forwardToFastApi|createFastApiProxyHandler|rateLimit|CRON_SECRET/.test(src);
    assert.ok(hasGuard, `${rel} must enforce BaseApiRoute, forwardToFastApi, rateLimit, or CRON_SECRET`);
    assert.doesNotMatch(src, /err\.stack|error\.stack/, `${rel} must not leak stack traces`);
  }

  const appPages = walkFiles(path.join(WEB_DIR, 'src', 'app')).filter((f) => f.endsWith('page.js') || f.endsWith('layout.js'));
  assert.ok(appPages.length >= 20, `Expected >= 20 App Router pages/layouts, found ${appPages.length}`);
  for (const pageFile of appPages) {
    const rel = path.relative(WEB_DIR, pageFile).replace(/\\/g, '/');
    const src = fs.readFileSync(pageFile, 'utf8');
    assert.doesNotMatch(src, /otakufy\.dummy\.com|https:\/\/otakufy\.app\b/, `${rel} must not contain legacy/dummy domain`);
    if (src.includes('dangerouslySetInnerHTML')) {
      assert.match(src, /serializeJsonLd/, `${rel} uses dangerouslySetInnerHTML without serializeJsonLd`);
    }
  }
});

test('Whole-Site Security Contracts: FuriganaText, Cron, Image SSRF, GDPR Export/Delete, Sentry, Avatar & DeletionToken', async () => {
  const furiganaText = readRel(WEB_DIR, 'src/features/practice/components/FuriganaText.jsx');
  assert.doesNotMatch(furiganaText, /ADD_TAGS\s*:/);
  assert.match(furiganaText, /ALLOWED_TAGS\s*:\s*\[\s*['"]ruby['"]\s*,\s*['"]rt['"]\s*,\s*['"]rp['"]\s*\]/);
  assert.match(furiganaText, /ALLOWED_ATTR\s*:\s*\[\s*\]/);

  const cron = readRel(WEB_DIR, 'src/app/api/cron/keepalive/route.js');
  assert.doesNotMatch(cron, /rateLimitMax\s*:\s*0\b/);
  assert.doesNotMatch(cron, /searchParams\.get\(\s*['"]secret['"]\s*\)/);
  assert.match(cron, /timingSafeEqual/);

  const nextCfg = readRel(WEB_DIR, 'next.config.mjs');
  assert.doesNotMatch(nextCfg, /protocol:\s*['"]http['"]/);
  assert.doesNotMatch(nextCfg, /hostname:\s*['"]\*\*['"]/);
  assert.match(nextCfg, /poweredByHeader:\s*false/);
  assert.match(nextCfg, /default-src 'none'; frame-ancestors 'none'/);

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
  assert.match(exportRoute, /queryErrors\.length > 0/);
  assert.match(exportRoute, /status:\s*502/);

  const deleteRoute = readRel(WEB_DIR, 'src/app/api/account/delete/route.js');
  assert.match(deleteRoute, /verifyDeletionToken/);
  assert.match(deleteRoute, /acknowledgedPermanentLoss/);

  const { scrubSentryEvent } = await import('../src/lib/sentryScrub.js');
  const scrubbed = scrubSentryEvent({
    message: 'Failed for learner@example.com with Bearer secret.jwt.token',
    user: { id: '12345678-1234-1234-1234-123456789012', email: 'learner@example.com' },
    request: {
      url: 'https://otakufy.vercel.app/api/test?token=abc',
      headers: { authorization: 'Bearer abc', cookie: 'sb=123', 'user-agent': 'ua' },
    },
  });
  assert.ok(!JSON.stringify(scrubbed).includes('learner@example.com'));
  assert.ok(!JSON.stringify(scrubbed).includes('secret.jwt.token'));
  assert.equal(scrubbed.request.headers.authorization, '[REDACTED]');
  assert.equal(scrubbed.request.headers.cookie, '[REDACTED]');

  for (const cfg of ['sentry.client.config.js', 'sentry.server.config.js', 'sentry.edge.config.js']) {
    const src = readRel(WEB_DIR, cfg);
    assert.match(src, /sendDefaultPii:\s*false/);
    assert.match(src, /beforeSend:\s*scrubSentryEvent/);
    assert.doesNotMatch(src, /tracesSampleRate\s*:\s*1\b/);
  }

  const { isSafeAvatarUrl, detectSafeRasterMagicBytes } = await import('../src/lib/avatarSecurity.js');
  assert.equal(isSafeAvatarUrl('https://uuzicvhytitmnccyonno.supabase.co/storage/v1/object/public/avatars/uid/123.webp'), true);
  assert.equal(isSafeAvatarUrl('https://lh3.googleusercontent.com/a/ACg8oc=s96-c'), true);
  assert.equal(isSafeAvatarUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAvatarUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
  assert.equal(isSafeAvatarUrl('https://evil.example.com/avatar.png'), false);
  assert.equal(detectSafeRasterMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(detectSafeRasterMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png');
  assert.equal(detectSafeRasterMagicBytes(new TextEncoder().encode('<svg><script>alert(1)</script></svg>')), null);

  const origDelSecret = process.env.DELETION_TOKEN_SECRET;
  process.env.DELETION_TOKEN_SECRET = 'test-deletion-hmac-secret-32-bytes-long';
  try {
    const { mintDeletionToken, verifyDeletionToken } = await import('../src/lib/deletionToken.js');
    const { token } = mintDeletionToken('user-123', 300);
    assert.equal(verifyDeletionToken(token, 'user-123').valid, true);
    assert.equal(verifyDeletionToken(token, 'attacker-999').valid, false);
    assert.equal(verifyDeletionToken(`${token.slice(0, -2)}xx`, 'user-123').valid, false);
    assert.equal(verifyDeletionToken(mintDeletionToken('user-123', -10).token, 'user-123').valid, false);
  } finally {
    if (origDelSecret === undefined) delete process.env.DELETION_TOKEN_SECRET;
    else process.env.DELETION_TOKEN_SECRET = origDelSecret;
  }

  const socialRepo = readRel(WEB_DIR, 'src/features/profile/repositories/SocialRepository.js');
  assert.match(socialRepo, /assertUuid/);
  const questRepo = readRel(WEB_DIR, 'src/features/quests/repositories/QuestRepository.js');
  assert.match(questRepo, /rpc\('assign_daily_quests'/);
  assert.doesNotMatch(questRepo, /record_quest_progress/);
  assert.doesNotMatch(questRepo, /this\.insert\(|this\.update\(/);

  const { getTodayDateString, getRelativeTime } = await import('../src/features/profile/utils/timeUtils.js');
  assert.match(getTodayDateString(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(getRelativeTime(new Date().toISOString()), 'Just now');
});

test('Open/Free Edition: guestPass HMAC signing, guestStore isolation & 3-card Kanji batch contracts', async () => {
  const {
    GUEST_PASS_COOKIE_NAME,
    mintGuestPassCookieValue,
    verifyGuestPassCookie,
  } = await import('../src/lib/guestPass.js');

  const origEnv = process.env.NODE_ENV;
  const origTurnstile = process.env.TURNSTILE_SECRET_KEY;
  const origSecret = process.env.GUEST_PASS_SECRET;

  try {
    process.env.NODE_ENV = 'production';
    process.env.TURNSTILE_SECRET_KEY = 'prod-ts-secret';
    process.env.GUEST_PASS_SECRET = 'test-guest-pass-hmac-secret-32b';

    const baseReq = new Request('https://otakufy.vercel.app/api/practice/session', {
      headers: { 'x-vercel-forwarded-for': '203.0.113.25' },
    });
    assert.equal(verifyGuestPassCookie(baseReq), false);

    const token = mintGuestPassCookieValue(baseReq, 600);
    assert.ok(token && token.split('.').length === 3);

    const okReq = new Request('https://otakufy.vercel.app/api/practice/session', {
      headers: {
        'x-vercel-forwarded-for': '203.0.113.99', // same /24 subnet
        cookie: `${GUEST_PASS_COOKIE_NAME}=${encodeURIComponent(token)}`,
      },
    });
    assert.equal(verifyGuestPassCookie(okReq), true);

    const wrongSubnetReq = new Request('https://otakufy.vercel.app/api/practice/session', {
      headers: {
        'x-vercel-forwarded-for': '198.51.100.10',
        cookie: `${GUEST_PASS_COOKIE_NAME}=${encodeURIComponent(token)}`,
      },
    });
    assert.equal(verifyGuestPassCookie(wrongSubnetReq), false);

    const tamperedReq = new Request('https://otakufy.vercel.app/api/practice/session', {
      headers: {
        'x-vercel-forwarded-for': '203.0.113.25',
        cookie: `${GUEST_PASS_COOKIE_NAME}=${encodeURIComponent(token.slice(0, -3) + 'xyz')}`,
      },
    });
    assert.equal(verifyGuestPassCookie(tamperedReq), false);
  } finally {
    process.env.NODE_ENV = origEnv;
    if (origTurnstile === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = origTurnstile;
    if (origSecret === undefined) delete process.env.GUEST_PASS_SECRET;
    else process.env.GUEST_PASS_SECRET = origSecret;
  }

  const mem = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  try {
    const gs = await import('../src/features/guest/guestStore.js');
    gs.saveGuestProfile({ username: 'LocalOtaku' });
    assert.equal(gs.getGuestProfile().username, 'LocalOtaku');

    for (let i = 1; i <= 5; i += 1) {
      gs.recordGuestCardResult({ category: 'kanji', jlptLevel: 'N5', isCorrect: true, currentStreak: i });
    }
    const prog = gs.getGuestProgress();
    assert.ok(prog.xp >= 5);
    assert.equal(prog.streak, 1);
    assert.equal(gs.getGuestStudyStats().kanji.N5.attempts, 5);
    assert.equal(gs.getOrAssignGuestDailyQuests().length, 4);

    gs.addGuestSrsItems([{ item_id: 's1', category: 'kanji', level: 'N5' }]);
    assert.equal(gs.getGuestDueSrsItems('kanji').length, 1);
    assert.equal(gs.recordGuestSrsAttempt('kanji', 's1', true, false).passed_srs, true);
    assert.equal(gs.getGuestDueSrsItems('kanji').length, 0);
  } finally {
    globalThis.localStorage = prevStorage;
  }

  const guestPassRoute = readRel(WEB_DIR, 'src/app/api/auth/guest-pass/route.js');
  assert.match(guestPassRoute, /verifyTurnstileToken/);
  assert.match(guestPassRoute, /httpOnly:\s*true/);
  assert.match(guestPassRoute, /BaseApiRoute/);

  const engineSrc = readRel(WEB_DIR, 'src/features/practice/hooks/useQuizEngine.js');
  assert.match(engineSrc, /splice\(0,\s*3\)/);
  assert.match(engineSrc, /kanjiBatchBufferRef\.current\.length >= 3/);
  assert.match(engineSrc, /recordGuestCardResult/);
  assert.match(engineSrc, /decodeGuestReveal/);
});
