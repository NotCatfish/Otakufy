# Otakufy | Full-Stack Japanese Learning Platform

**[Click here to visit the live site](https://otakufy.vercel.app/)**

A modern, full-stack Japanese learning platform engineered to help students conquer the **JLPT (N5 through N1)**. Built with **Next.js 16, React 19, Tailwind CSS v4, Python FastAPI, and Supabase (PostgreSQL, Auth, Storage)**, Otakufy features an adaptive Spaced Repetition System (SRS), Listening comprehension with pre-rendered CDN audio, full-length JLPT Mock Exams, dynamic furigana masking, and defense-in-depth anti-scraping security.

---

## $\color{#58a6ff}{\textsf{\textbf{Key Highlights and Engineering Wins}}}$

- $\color{#3fb950}{\textsf{\textbf{14,528 Verified JLPT Questions:}}}$ Audited N5–N1 curriculum spanning Kanji (**5,910**), Vocabulary (**4,998**), Grammar (**1,995**), Reading Comprehension (**1,179**), and Listening (**446**).
- $\color{#3fb950}{\textsf{\textbf{Edge-Cached Dual-Service Stack:}}}$ Decoupled Next.js 16 frontend (`otakufy.vercel.app`) and Python 3.12 FastAPI backend (`otakufy-api.vercel.app`) achieving **64x faster live tail latency (`11,888 ms` to `184 ms` max across 25 concurrent requests)** and **24–97 ms** warm Edge CDN responses.
- $\color{#3fb950}{\textsf{\textbf{Pre-Rendered Listening Audio CDN:}}}$ All **446** multi-speaker Japanese listening dialogues (`ja-JP-NanamiNeural`, `ja-JP-KeitaNeural`) are pre-rendered and served via Edge-cached `307` redirects from Supabase public CDN storage.
- $\color{#3fb950}{\textsf{\textbf{Guest Demo and Rolling Batches:}}}$ Deterministic **30-card** guest demos per module and **2** fixed mock exams per level, unlocking sticky rolling **100-card** progress batches (`user_active_batches`) for authenticated learners.
- $\color{#3fb950}{\textsf{\textbf{Zero-Roundtrip Auth and 16/16 RLS:}}}$ Local `ES256`/`RS256` JWKS JWT verification, **16/16 PostgreSQL tables with Row-Level Security (RLS)**, fail-closed proxy secret validation, `2.5s/card` pace enforcement, and clickwrap consent (`v2026.12`).
- $\color{#3fb950}{\textsf{\textbf{Dynamic Furigana Masking and SRS:}}}$ `kuroshiro` + **12** Kuromoji dictionaries (**~18.8 MB**) hide ruby readings during active testing and restore them during review, paired with IndexedDB (`v22`) caching.

---

## $\color{#58a6ff}{\textsf{\textbf{Table of Contents}}}$
- [System Architecture](#system-architecture)
- [Tech Stack](#tech-stack)
- [Core Learning Modules](#core-learning-modules)
- [14,528 Verified Curriculum Breakdown](#curriculum-breakdown)
- [Security and Anti-Cheat Architecture](#security-anti-cheat-architecture)
- [Repository Structure](#repository-structure)
- [Getting Started and Local Setup](#getting-started-local-setup)
- [Author and Connect](#author-connect)
- [License](#license)

---

## <a id="system-architecture"></a>$\color{#58a6ff}{\textsf{\textbf{System Architecture}}}$

```mermaid
flowchart TD
    Client["Next.js 16 (React 19) + Vercel Edge CDN"]
    Proxy["Fail-Closed Proxy (/api/*)"]
    API["FastAPI Python 3.12 (otakufy-api)"]
    Auth["Supabase Auth (ES256 JWKS + bcrypt)"]
    DB[("PostgreSQL 16 (16/16 RLS)")]
    PrivateStore["Private Storage (otakufy-data: 22 JSONs)"]
    AudioCDN["Public Audio CDN (listening-audio: 446 MP3s)"]

    Client -->|"Guest GET (s-maxage=300 HIT)"| Proxy
    Client -->|"Authenticated Requests"| Proxy
    Proxy -->|"x-proxy-secret + x-forwarded-for"| API
    API -->|"Local JWKS Verify"| Auth
    API -->|"Pooled Service-Role PostgREST"| DB
    API -->|"Single-Flight /tmp Cache"| PrivateStore
    API -->|"307 Cached Redirect"| AudioCDN
```

---

## <a id="tech-stack"></a>$\color{#58a6ff}{\textsf{\textbf{Tech Stack}}}$

- $\color{#3fb950}{\textsf{\textbf{Frontend:}}}$ Next.js 16 (`16.3.4`), React 19 (`19.2.7`), Tailwind CSS v4 (pure JS/JSX)
- $\color{#3fb950}{\textsf{\textbf{Backend API:}}}$ Python 3.12, FastAPI, Uvicorn, `orjson`, `httpx` connection pooling, `cryptography` (local JWKS)
- $\color{#3fb950}{\textsf{\textbf{Database and Cloud Storage:}}}$ Supabase PostgreSQL 16 (16/16 RLS), Private Object Storage (`otakufy-data`), Public Audio CDN (`listening-audio`)
- $\color{#3fb950}{\textsf{\textbf{Japanese NLP and Audio:}}}$ Kuroshiro, Kuromoji Analyzer, Wanakana, Microsoft `edge-tts`
- $\color{#3fb950}{\textsf{\textbf{Security and Observability:}}}$ DOMPurify, CSP & HSTS, LRU Rate Limiting, Sentry (`@sentry/nextjs`), Vercel Analytics

---

## <a id="core-learning-modules"></a>$\color{#58a6ff}{\textsf{\textbf{Core Learning Modules}}}$

### $\color{#bc8cff}{\textsf{\textbf{1. Practice Modules and Adaptive SRS (N5-N1)}}}$
- **Kanji, Vocabulary, Grammar, Reading, Listening, and Random** modes across N5–N1.
- Guests receive a deterministic **30-card** demo set per module; signed-in users unlock sticky rolling **100-card** batches persisted in Supabase with pace-limit and switch-cooldown protections.
- **Client Cache (`v22`)**: LocalForage IndexedDB caches decks cleanly per user session and invalidates stale schemas automatically.

### $\color{#bc8cff}{\textsf{\textbf{2. Listening Comprehension and Audio CDN}}}$
- **446** JLPT N5–N1 listening questions across `task_comprehension`, `key_point`, `outline`, `utterance`, `quick_response`, and `integrated` formats.
- Pre-synthesized MP3 tracks served from public CDN storage via Edge-cached `307` redirects.

### $\color{#bc8cff}{\textsf{\textbf{3. Full-Length JLPT Mock Exams}}}$
- Simulates official JLPT Part 1 (Written) and Part 2 (Listening) across N5–N1 and Random in **Flexible Mode** (save slots + pause) and **Strict Exam Mode** (wall-clock timers + official break).

---

## <a id="curriculum-breakdown"></a>$\color{#58a6ff}{\textsf{\textbf{14,528 Verified Curriculum Breakdown}}}$

| Module | Data Source | Question Count | Highlights |
| :--- | :--- | :---: | :--- |
| **Kanji Flashcards** | `kanji_N1..N5.json` | **5,910** | Full Furigana `{}` annotation, N5–N1 stroke & meaning coverage |
| **Vocabulary** | `vocabulary_N1..N5.json` | **4,998** | Reading (`1,147`), Writing (`1,082`), Paraphrasing (`1,275`), Usage (`1,494`) |
| **Grammar** | `grammar_N1..N5.json` | **1,995** | Fill-in-the-Blanks (`1,454`) & Star-Blank (`★`) Sentence Scramble (`541`) |
| **Reading Comprehension** | `comprehension_N1..N5.json` | **1,179** | Authentic short/medium/long passages with multi-part questions |
| **Listening Comprehension** | `listening_questions.json` | **446** | Pre-rendered multi-speaker MP3 dialogues hosted on CDN storage |
| **TOTAL CURRICULUM** | **22 Private JSONs** | **14,528** | **Zero public deck exposure; gated by server-side access tiers** |

---

## <a id="security-anti-cheat-architecture"></a>$\color{#58a6ff}{\textsf{\textbf{Security and Anti-Cheat Architecture}}}$

1. **Cryptographic JWT Verification:** FastAPI verifies Supabase `ES256`/`RS256` Bearer tokens locally via cached JWKS (`cryptography`) and rejects unsigned (`alg=none`), expired, or forged tokens (`401`).
2. **Row-Level Security (RLS):** **16/16** `public` tables enforce RLS; `user_active_batches` and `user_switch_passes` allow `SELECT`-only client reads while restricting writes to `SUPABASE_SERVICE_ROLE_KEY` on the backend.
3. **Proxy Boundary and Cache Isolation:** `backendProxy.js` strips spoofable identity headers, injects `x-proxy-secret` (failing closed `500` in production if unset), and enforces `private, no-store` (`x-vercel-cache: BYPASS`) on authenticated responses.
4. **Anti-Scraping and Velocity Controls:** Enforces **30-card** guest limits (`403 GUEST_LIMIT`), **2.5s/card** advance pacing (`429 PACE_LIMIT`), **30-minute** deck-switch cooldowns (`429 SWITCH_COOLDOWN`), and LRU-bounded (`50,000` IP buckets) rate limiting (`200` req/min/IP).
5. **Legal and Privacy Governance:** Formal Terms of Service (`/terms`), Privacy Policy (`/privacy`), and explicit clickwrap consent (`v2026.12`) recorded on registration and Google OAuth.

---

## <a id="repository-structure"></a>$\color{#58a6ff}{\textsf{\textbf{Repository Structure}}}$

```text
otakufy/
├── api/                        # Python 3.12 FastAPI backend (otakufy-api)
│   ├── main.py                 # Vercel serverless ASGI entrypoint
│   ├── Dockerfile              # Container build for autoscaling deployments
│   ├── requirements.txt        # FastAPI, Uvicorn, orjson, cryptography, httpx, edge-tts
│   ├── src/                    # Routers (practice, listening, mock_exam), security, services
│   └── tests/                  # Security, 10k architecture unit tests, and load benchmark
├── web/                        # Next.js 16 frontend application (otakufy)
│   └── src/
│       ├── app/                # App Router pages & /api/* fail-closed proxy routes
│       ├── components/         # Shared UI components
│       ├── features/           # Auth, practice, mock-exam, profile, quests, suggestions
│       └── lib/                # Proxy, sanitization, and rate-limiting helpers
├── data_pipeline/              # SQL schemas & offline audio pre-generation scripts (.gitignored)
├── docs/                       # Consolidated handoff, changelog, roadmap, and resume points (.gitignored)
├── .env.example
├── package.json
└── README.md
```

---

## <a id="getting-started-local-setup"></a>$\color{#58a6ff}{\textsf{\textbf{Getting Started and Local Setup}}}$

### $\color{#bc8cff}{\textsf{\textbf{Prerequisites}}}$
- Node.js (v18+) & npm
- Python 3.12+
- A [Supabase](https://supabase.com/) project

### $\color{#bc8cff}{\textsf{\textbf{1. Clone and Configure Environment}}}$
```bash
git clone https://github.com/NotCatfish/Otakufy.git
cd otakufy
cp .env.example .env
```
Populate `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, and `CORS_ORIGINS` in `.env` (and `web/.env.local`).

### $\color{#bc8cff}{\textsf{\textbf{2. Run the FastAPI Backend}}}$
```bash
cd api
pip install -r requirements.txt
uvicorn src.main:app --reload --port 8000
```

### $\color{#bc8cff}{\textsf{\textbf{3. Run the Next.js Frontend}}}$
```bash
npm install
npm --workspace=web run dev
```
*Open [http://localhost:3000](http://localhost:3000) in your browser.*

---

## <a id="author-connect"></a>$\color{#58a6ff}{\textsf{\textbf{Author and Connect}}}$

**NotCatfish**  
- **GitHub**: [@NotCatfish](https://github.com/NotCatfish)

---

## <a id="license"></a>$\color{#58a6ff}{\textsf{\textbf{License}}}$

This project is open-source and available under the [MIT License](LICENSE).
