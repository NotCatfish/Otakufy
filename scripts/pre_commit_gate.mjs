#!/usr/bin/env node
/**
 * Strict Pre-Commit Quality & Security Gate for Otakufy.
 * Blocks any `git commit` unless all checks pass:
 *   1. Staged forbidden-path & secret scan
 *   2. Python syntax compile + full FastAPI pytest suite
 *   3. Frontend strict contract & unit test suites (node --test)
 *   4. Full ESLint check across web/src (--quiet, zero errors)
 *   5. Next.js production build check (npm run build)
 *   6. README.md MathJax validator
 */
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT_DIR, 'web');

const FORBIDDEN_PATH_RES = [
  /^docs\//i,
  /^api\/data\//i,
  /^api\/\.cache\//i,
  /^data_pipeline\//i,
  /^legacy_db\//i,
  /^raw_data\//i,
  /^secure_uploads\//i,
  /^\.env($|\.(?!example$).+)/i,
  /\.pem$/i,
  /^client_secret_.*\.json$/i,
  /\.credentials\.json$/i,
  /^otakufy_audit_bundle\//i,
];

const SECRET_RE =
  /sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/;

function stepHeader(idx, total, label) {
  console.log(`\n[pre-commit ${idx}/${total}] ${label}`);
}

function run(cmd, cwd = ROOT_DIR, extraEnv = {}) {
  execSync(cmd, {
    cwd,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...extraEnv },
  });
}

function resolvePythonBin() {
  for (const bin of ['python', 'python3']) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next
    }
  }
  throw new Error('Python 3 interpreter not found on PATH.');
}

function checkStagedFilesAndSecrets() {
  stepHeader(1, 6, 'Scanning staged files for forbidden paths and secrets...');
  const stagedRaw = execSync('git diff --cached --name-only --diff-filter=ACMR', {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  });
  const stagedFiles = stagedRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (stagedFiles.length === 0) {
    console.log('No staged files to scan (commit may be empty or amend).');
  }

  for (const relPath of stagedFiles) {
    const normalized = relPath.replace(/\\/g, '/');
    for (const rx of FORBIDDEN_PATH_RES) {
      if (rx.test(normalized)) {
        throw new Error(`BLOCKED: Forbidden/gitignored path staged for commit: ${normalized}`);
      }
    }

    if (/\.(png|jpg|jpeg|mp3|gz|pdf|ico|woff2?)$/i.test(normalized)) continue;
    const content = execFileSync('git', ['show', `:${normalized}`], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });
    if (SECRET_RE.test(content)) {
      throw new Error(`BLOCKED: Secret pattern detected in staged file: ${normalized}`);
    }
  }
  console.log(`Staged scan passed (${stagedFiles.length} staged files checked).`);
}

function main() {
  const py = resolvePythonBin();

  checkStagedFilesAndSecrets();

  stepHeader(2, 6, 'Compiling Python files & running FastAPI pytest suite...');
  const pyFiles = [];
  for (const dirRel of ['api/src', 'api/tests', '.github/scripts']) {
    const abs = path.join(ROOT_DIR, dirRel);
    if (!fs.existsSync(abs)) continue;
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '__pycache__') walk(full);
        } else if (entry.name.endsWith('.py')) {
          pyFiles.push(full);
        }
      }
    };
    walk(abs);
  }
  execFileSync(py, ['-m', 'py_compile', ...pyFiles], { cwd: ROOT_DIR, stdio: 'inherit' });
  run(`${py} -m pytest api/tests -v --ignore=api/tests/load_test_10k.py`, ROOT_DIR);

  stepHeader(3, 6, 'Running whole-site frontend, auth, SEO & security strict tests...');
  run('node --test tests/site_strict.test.mjs', WEB_DIR);

  stepHeader(4, 6, 'Running full ESLint error check across web/src...');
  run('node ../node_modules/eslint/bin/eslint.js --quiet src', WEB_DIR);

  stepHeader(5, 6, 'Verifying Next.js production build (npm run build)...');
  run('npm run build', WEB_DIR, {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://example.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'ci-placeholder-anon-key',
    PROXY_SHARED_SECRET: process.env.PROXY_SHARED_SECRET || 'ci-placeholder-proxy-secret',
  });

  stepHeader(6, 6, 'Validating README.md MathJax syntax...');
  execFileSync(
    py,
    [
      '-c',
      "from pathlib import Path; import sys; sys.path.insert(0, '.github/scripts'); import update_readme_season as u; u.validate_mathjax(Path('README.md').read_text(encoding='utf-8'))",
    ],
    { cwd: ROOT_DIR, stdio: 'inherit' }
  );

  console.log('\nALL PRE-COMMIT GATES PASSED. Proceeding with commit.');
}

try {
  main();
} catch (err) {
  console.error(`\nPRE-COMMIT GATE FAILED: ${err?.message || err}`);
  process.exit(1);
}
