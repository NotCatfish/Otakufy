# Otakufy | Full-Stack Japanese Learning Platform

**[Click here to visit the live site](https://otakufy.vercel.app/)**

A modern, full-stack Japanese learning platform engineered to help students conquer the **JLPT (N5 through N1)**. Built with **Next.js 16.5, React 19, Tailwind CSS v4, Python 3.12 FastAPI, Upstash Redis, Cloudflare Turnstile, and Supabase (PostgreSQL, Auth, Private Storage)**, Otakufy runs the **v2.2.3 Open/Free Edition** — full-bank guest access behind a 12-hour Turnstile Guest Pass cookie, browser-local progression & SRS, Kotoba-style rapid-fire Kanji flashcards, `1,000` Listening questions with pre-rendered private audio, full-length JLPT Mock Exams, and a `50,334`-entry dictionary.

---

## $\color{#8B5CF6}{\textsf{\textbf{Key Highlights and Engineering Wins}}}$

- $\color{#38BDF8}{\textsf{\textbf{15,082 JLPT Questions + 245 Kana Cards:}}}$ Full N5–N1 curriculum spanning Kanji (**5,910**), Vocabulary (**4,998**), Grammar (**1,995**), Reading Comprehension (**1,179**), Listening (**1,000** at **200/level**), and Kana (**245** — Hiragana **107**, Katakana **138**).
- $\color{#38BDF8}{\textsf{\textbf{50,334-Entry 3NF Dictionary and SEO:}}}$ Normalized `JMdict`, `KANJIDIC2` (**10,384** kanji), and `Tatoeba` dataset with `pg_trgm` GIN partial-match search and a **2,020-URL** `N4–N1` ISR sitemap.
- $\color{#38BDF8}{\textsf{\textbf{Open/Free Guest Mode + 12h Turnstile Pass:}}}$ Guests get full access to all **15,082** JLPT + **245** Kana cards, dynamic Mock Exams, full Listening/TTS, and browser-local XP/Level/Streak/Quests/SM-2 SRS/Profile (`otakufy_guest_*`) with **0-call client-side grading** via salted xorshift `_ab` blobs, gated by a 12-hour `HttpOnly` HMAC-signed Cloudflare Turnstile Guest Pass cookie.
- $\color{#38BDF8}{\textsf{\textbf{Private Listening Audio Storage:}}}$ All **1,000** multi-speaker Japanese listening dialogues (`ja-JP-NanamiNeural`, `ja-JP-KeitaNeural`) are pre-rendered (**1,001** MP3s) in private Supabase Storage (`listening-audio`) and served via short-lived `307` signed URL redirects alongside an O(1) corpus-verified `edge-tts` endpoint (**500-file / 50 MB** LRU cache).
- $\color{#38BDF8}{\textsf{\textbf{Kotoba-Style Rapid-Fire Kanji Feed:}}}$ Kanji flashcards stream into a scrollable vertical feed with theme-matched Light/Dark contrast, instant compact result cards, speaker replay, and click-to-expand detailed senses/examples modal.
- $\color{#38BDF8}{\textsf{\textbf{Hardened Backend and 20/20 RLS:}}}$ Local `ES256`/`RS256` JWKS verification, **20/20 PostgreSQL tables with Row-Level Security (RLS)**, 1-call Upstash Redis Lua `EVAL` rate limiting, fail-closed proxy secret validation, **64 KB** payload caps, `3`-card server-verified Kanji/Kana batching for signed-in users, and **66** automated CI checks (`41` `pytest` + `25` Node strict tests).

---

## $\color{#8B5CF6}{\textsf{\textbf{Table of Contents}}}$
- [System Architecture](#system-architecture)
- [Engineering Decisions and Measured Benchmarks](#engineering-decisions)
- [Tech Stack](#tech-stack)
- [Core Learning Modules](#core-learning-modules)
- [15,082 JLPT + 245 Kana Curriculum Breakdown](#curriculum-breakdown)
- [Security and Access Tiers](#security-access-tiers)
- [Repository Structure](#repository-structure)
- [Author and Connect](#author-connect)
- [License](#license)

---

## <a id="system-architecture"></a>$\color{#8B5CF6}{\textsf{\textbf{System Architecture}}}$

```mermaid
flowchart TD
    Client["Next.js 16.5 (React 19) + Vercel Edge CDN"]
    Proxy["Fail-Closed Proxy (/api/*) + Guest Pass Cookie"]
    API["FastAPI Python 3.12 (otakufy-api)"]
    Redis["Upstash Redis (Lua EVAL Rate Limit + Revocation)"]
    Turnstile["Cloudflare Turnstile (12h Guest Pass)"]
    Auth["Supabase Auth (ES256 JWKS + Secondary Google OAuth)"]
    DB[("PostgreSQL 16 (20/20 RLS + 50k 3NF Dict)")]
    PrivateStore["Private Storage (otakufy-data)"]
    AudioStore["Private Audio Storage (listening-audio: 1,001 MP3s)"]

    Client -->|"POST /api/auth/guest-pass"| Turnstile
    Client -->|"Edge-cached GET (meta / leaderboard / profile / dict)"| Proxy
    Client -->|"Guest Pass or Bearer JWT"| Proxy
    Proxy -->|"x-proxy-secret + 64 KB cap"| API
    API -->|"Local JWKS Verify"| Auth
    API -->|"1-Call Lua Rate Limit & Revocation"| Redis
    API -->|"Pooled Service-Role PostgREST"| DB
    API -->|"Lazy LRU Cache (meta_counts 2.4 KB)"| PrivateStore
    API -->|"307 Signed URL Redirect"| AudioStore
```

---

## <a id="engineering-decisions"></a>$\color{#8B5CF6}{\textsf{\textbf{Engineering Decisions and Measured Benchmarks}}}$

- $\color{#38BDF8}{\textsf{\textbf{Why Open/Free Guest Mode + 12h Turnstile Pass:}}}$ Unlocks 100% of the learning bank for frictionless free study without sacrificing anti-scraping security. Guests grade locally via salted xorshift `_ab` blobs (**0** server calls per answer or mock submission), while signed-in users keep strict server-side grading, atomic receipts, Badge Exams, Friends, and global leaderboards.
- $\color{#38BDF8}{\textsf{\textbf{Why Private Storage and Lazy LRU Caching:}}}$ Sharding `22` JSON decks + `listening_questions.json` + `meta_counts.json` (**2.4 KB**) into private Supabase Storage (`otakufy-data`) cut cold-start Storage egress by **99% (`14.2 MB` to `2.1–2.4 KB`)** and keeps `SUPABASE_SERVICE_ROLE_KEY` strictly server-side.
- $\color{#38BDF8}{\textsf{\textbf{Why Local JWKS, Lua Rate Limiting and Edge Caching:}}}$ Verifying `ES256`/`RS256` JWTs in-memory (`60s` cache), running 1-call Upstash Lua `EVAL` rate limits, pooling `httpx.AsyncClient` (`200` max), and Edge-caching public reads cut live `/guide` TTFB **15.2x (`4.3s` to `282 ms`)**, Home API calls **83% (`6 -> 1`)**, and idle frame hitches **93.6% (`100.9 -> 6.5 ms`)**.
- $\color{#38BDF8}{\textsf{\textbf{Empirical Capacity:}}}$ Local 4-worker Uvicorn sustained **10,000 / 10,000 HTTP 200 (`0` errors)** at `300` concurrency; live free-tier uncached origin routes cleanly serve **25–50 concurrent users (`0` errors)**.

---

## <a id="tech-stack"></a>$\color{#8B5CF6}{\textsf{\textbf{Tech Stack}}}$

- $\color{#38BDF8}{\textsf{\textbf{Frontend:}}}$ Next.js `16.5.0`, React `19.2.8`, Tailwind CSS `4.3.3` (pure ES6+ JS/JSX, zero `.ts`/`.tsx`)
- $\color{#38BDF8}{\textsf{\textbf{Backend API:}}}$ Python 3.12, FastAPI, Uvicorn, `orjson`, `httpx` connection pooling, `cryptography` (local JWKS)
- $\color{#38BDF8}{\textsf{\textbf{Database, Cache and Storage:}}}$ Supabase PostgreSQL 16 (**20/20** RLS), Upstash Redis, Private Object Storage (`otakufy-data`, `listening-audio`)
- $\color{#38BDF8}{\textsf{\textbf{Japanese NLP, Data and Audio:}}}$ Kuroshiro, Kuromoji (**12** dicts in `web/server-data/dict`), Wanakana, Gemini 4 Hydrogen/Helium + 3.7/3.6 Flash, Microsoft `edge-tts`
- $\color{#38BDF8}{\textsf{\textbf{Security and Observability:}}}$ Cloudflare Turnstile, DOMPurify, Nonce CSP & HSTS, Sentry (`@sentry/nextjs`, `tracesSampleRate: 0.02`), Vercel Analytics

---

## <a id="core-learning-modules"></a>$\color{#8B5CF6}{\textsf{\textbf{Core Learning Modules}}}$

### $\color{#A78BFA}{\textsf{\textbf{1. Practice Modules, Kotoba Kanji Feed and SRS (N5-N1 + Kana)}}}$
- **Kana, Kanji, Vocabulary, Grammar, Reading, Listening, and Random** modes across the full bank (`100+`-card rolling sessions with exact unique-ID `CLEARED` tracking).
- **Kanji Rapid-Fire Feed:** Kotoba-style vertical feed with theme-matched Light/Dark contrast, instant compact result cards, audio replay, and click-to-expand senses/examples modal.
- **Browser-Local Guest Mode vs Cloud Sync:** Guests save progress, XP, Level, Streak, 4 Daily Quests, SM-2 SRS, Study Breakdown, and Local Profile/avatar strictly in isolated `otakufy_guest_*` storage; signed-in learners sync across devices with server-verified grading (`KANJI_BATCH_MAX = 3`).

### $\color{#A78BFA}{\textsf{\textbf{2. Listening Comprehension (1,000 Questions)}}}$
- **1,000** JLPT N5–N1 listening questions (**200** per level) across `task_comprehension`, `key_point`, `outline`, `utterance`, `quick_response`, and `integrated` formats.
- Rebuilt from the **446** authentic baseline with **554** topic-diverse items across philosophy, history, cognitive/memory science, natural sciences, medicine, law, economics, arts, and nuanced conversations — zero wakachigaki spaces, **1,001** pre-rendered MP3s in private `listening-audio`.

### $\color{#A78BFA}{\textsf{\textbf{3. JLPT Mock Exams and Rank Badges}}}$
- Dynamic official 2-part Written & Listening exams across N5–N1 and Random in **Flexible Mode** (save slots + pause) and **Strict Exam Mode** (wall-clock timers + official break).
- Login-only **JLPT Badge Exams** (`2x` consecutive strict passes for `N5`–`N2`, `3x` for `N1`, `< 90%` 1-hour cooldown) with daily `#X / N` rank recalculation.

### $\color{#A78BFA}{\textsf{\textbf{4. 50,334-Entry Dictionary and Study Guides}}}$
- 3NF `JMdict` + `KANJIDIC2` (**10,384** kanji) + `Tatoeba` PostgreSQL database with `pg_trgm` GIN partial-match search and **2,020** prioritized `N4–N1` ISR dictionary/guide URLs.

---

## <a id="curriculum-breakdown"></a>$\color{#8B5CF6}{\textsf{\textbf{15,082 JLPT + 245 Kana Curriculum Breakdown}}}$

| Module | Data Source | Count | Details |
| :--- | :--- | :---: | :--- |
| **Kanji Flashcards** | `kanji_N1..N5.json` | **5,910** | `N5`: 720, `N4`: 669, `N3`: 1,059, `N2`: 1,507, `N1`: 1,955 (pure hiragana readings, up to 10 meanings) |
| **Vocabulary** | `vocab_N1..N5.json` | **4,998** | `N5`: 909, `N4`: 1,081, `N3`: 1,002, `N2`: 933, `N1`: 1,073 |
| **Grammar** | `grammar_N1..N5.json` | **1,995** | `N5`: 296, `N4`: 358, `N3`: 432, `N2`: 369, `N1`: 540 (`1,454` fill-in-the-blank, `541` scramble) |
| **Reading Comprehension** | `comprehension_N1..N5.json` | **1,179** | `N5`: 200, `N4`: 196, `N3`: 291, `N2`: 258, `N1`: 234 (short/medium/long passages) |
| **Listening Comprehension** | `listening_questions.json` | **1,000** | **200** per level (`N5`–`N1`); **1,001** pre-rendered MP3s in private `listening-audio` |
| **JLPT TOTAL** | **22 Decks + Listening** | **15,082** | **Served from private Supabase Storage (`otakufy-data`)** |
| **Kana Letters** | `kana_*.json` | **245** | `Hiragana`: 107, `Katakana`: 138 |
| **Dictionary** | PostgreSQL 3NF | **50,334** | Plus **10,384** kanji (`service_role`-only, `pg_trgm` GIN) |

---

## <a id="security-access-tiers"></a>$\color{#8B5CF6}{\textsf{\textbf{Security and Access Tiers}}}$

1. **Cryptographic Auth and Revocation:** Local `ES256`/`RS256` JWKS verification (`60s` cache), Upstash `revoked_before:{user_id}` markers (`45s` LRU, fail-closed on Redis error), and exclusive secondary Google OAuth.
2. **Row-Level Security (20/20 Tables):** Question banks, dictionary tables, and `user_active_batches` are strictly `service_role`-only; user-facing tables use owner-scoped RLS + atomic `FOR UPDATE` / `pg_advisory_xact_lock` RPCs.
3. **12-Hour Turnstile Guest Pass:** Unauthenticated content, audio, and TTS requests require an `HttpOnly` HMAC-signed IP-prefix-bound cookie issued by `POST /api/auth/guest-pass` (fail-closed in production).
4. **Edge & Proxy Hardening:** `backendProxy.js` strips spoofable headers, caps bodies at **64 KB**, fails closed without `PROXY_SHARED_SECRET`, isolates authenticated responses (`private, no-store`), and enforces Nonce CSP, HSTS, DOMPurify, and Anti-CSRF headers.
5. **Login-Only Social & Account Features:** Cloud sync, server-verified XP/Quests, JLPT Badge Exams, Friends (`/friends`), Leaderboard ranking, Suggestions submission/voting, and GDPR export/deletion. Public read-only Edge-cached routes (`/api/leaderboard`, `/api/profile/[id]`) strictly expose `privacy_setting = 'public'` profiles only.

---

## <a id="repository-structure"></a>$\color{#8B5CF6}{\textsf{\textbf{Repository Structure}}}$

```text
otakufy/
├── api/                        # Python 3.12 FastAPI backend (otakufy-api)
│   ├── main.py                 # Vercel serverless ASGI entrypoint
│   ├── Dockerfile              # Container build for autoscaling deployments
│   ├── requirements.txt        # FastAPI, Uvicorn, orjson, cryptography, httpx, edge-tts
│   ├── src/                    # Routers (practice, listening, mock_exam), security, grader, services
│   └── tests/                  # 41 strict pytest security & grader tests
├── web/                        # Next.js 16.5 frontend application (otakufy)
│   ├── server-data/dict/       # Kuromoji morphological dictionaries (server-only)
│   ├── src/
│   │   ├── app/                # App Router pages & /api/* routes (incl. guest-pass, leaderboard, profile)
│   │   ├── components/         # Shared UI & GuestTurnstileProvider
│   │   ├── features/           # Auth, guest, practice (incl. KanjiQuizFeed), mock-exam, profile, quests
│   │   └── lib/                # Proxy, guestPass, rateLimit, turnstile, sanitization
│   └── tests/                  # 25 Node strict security, runtime & Open/Free tests
├── supabase/migrations/        # Ordered PostgreSQL schema, RLS & atomic RPC migrations
├── data_pipeline/              # Offline Gemini normalization, generation & MP3 cloud sync (.gitignored)
├── docs/                       # Handoff, changelog, roadmap & resume bank (.gitignored)
├── .env.example
├── package.json
└── README.md
```

---

> **Live Platform & Dataset Notice:** Otakufy v2.2.3 runs live at [otakufy.vercel.app](https://otakufy.vercel.app/). Previous auth-gated v2.1.4 is preserved on branch `archive/v2.1-auth-gated` (`0ea5bfb`). To protect curated curriculum data, the JSON decks and `1,001` pre-rendered MP3 assets are hosted in private Supabase Storage rather than committed to this repository.

---

## <a id="author-connect"></a>$\color{#8B5CF6}{\textsf{\textbf{Author and Connect}}}$

**Indraneel Samanta (`NotCatfish`)**  
- **GitHub**: [@NotCatfish](https://github.com/NotCatfish)  
- **Portfolio**: [indraneelsamanta.vercel.app](https://indraneelsamanta.vercel.app)

---

## <a id="license"></a>$\color{#8B5CF6}{\textsf{\textbf{License}}}$

This project is open-source and available under the [MIT License](LICENSE).
