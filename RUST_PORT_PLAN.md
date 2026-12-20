# CINOVA — Rust Port Plan (`rust-anything` Step 2 Analysis)

**Date:** 2026-12-20  
**Status:** Rank #1 (`scoreTitleSimilarity` + `normalizeSearchText` + `levenshteinDistance`) **ported, gated, benchmarked, and wired with lazy WASM + JS fallback on branch `feat/rust-port`** (local only — NOT deployed to Cloudflare per user instruction).  
**Scope Note:** Earlier pending edits were committed locally on `master` (`e5fad29`), then `feat/rust-port` was branched for the port.

---

## Step 3 Results — Rank #1: `titleSimilarity` (N-API Gated + Browser WASM Shipped)

### Gate Verification (`rust-anything gate rust/title-similarity-rs`)
- **Comparison:** `exact`
- **Behavior:** **772 / 772** recorded cases match (`normalizeSearchText`: 232, `levenshteinDistance`: 264, `scoreTitleSimilarity`: 276)
- **Batch index (`ScoreTitleSimilarityIndex`):** **276 / 276** cases across 131 groups, **393 / 393** rank checks match
- **Held-out:** **106 fresh + 150 perturbed** inputs match (seed `544795856`, `0.7s`)
- **Coverage:** **80 / 80 lines (100%)**
- **Checks:** `fmt`, `clippy` (0 warnings), `cargo test` (2 tests, 7 assertions), `size` (215 lines vs 62 JS), `unsafe` (5 generated glue sites with `// SAFETY:`, `#![forbid(unsafe_code)]` in `src/port.rs`), `lockfile`, `ported`, `build` — **all passed.**

### Before / After Benchmarks

#### A. `rust-anything bench` (Scalar N-API, Node `v22.23.4`, 8 cores)
| Function | Cases | JS Orig (ns/call) | Rust Alone (ns/call) | Crossing (ns/call) | Rust Total (ns/call) | Speedup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `normalizeSearchText` | 232 | 975 | 95 | 670 | 764 | **1.3x faster** |
| `levenshteinDistance` | 264 | 771 | 289 | 554 | 843 | 1.1x slower (crossing-bound) |
| `scoreTitleSimilarity` | 276 | 5,377 | 967 | 595 | 1,562 | **3.4x faster** (5.6x alone) |

Geometric mean: **1.6x faster** (`Ship it`).

#### B. Batched JS vs Browser WASM vs Multi-Core N-API (Exact `===` Parity Verified)
| Catalog Size (`n`) | Pure JS | WASM 1-shot | WASM Index | N-API Index (`rayon` `n>=256`) |
| ---: | ---: | ---: | ---: | ---: |
| 20 | 0.204 ms | 0.052 ms (**3.94x**) | 0.044 ms (**4.68x**) | 0.035 ms (**5.76x**) |
| 200 | 2.909 ms | 0.783 ms (**3.72x**) | 0.663 ms (**4.39x**) | 0.503 ms (**5.78x**) |
| 2,000 | 30.962 ms | 8.448 ms (**3.67x**) | 7.536 ms (**4.11x**) | 1.528 ms (**20.26x**) |
| 10,000 | 156.976 ms | 44.590 ms (**3.52x**) | 38.337 ms (**4.09x**) | 6.818 ms (**23.03x**) |

- **WASM bundle size:** `src/wasm/title-similarity/title_similarity_bg.wasm` = **103,842 bytes (~101 KB)**, lazy-loaded via dynamic `import()` inside `src/utils/titleSimilarityBridge.js` only when `findClosestMatches` runs in a browser.
- **Fallback safety:** Pure JS (`src/utils/titleSimilarity.js`) remains intact for Node tests, SSR, before WASM finishes loading, or on any boundary error (e.g. lone UTF-16 surrogates).
- **Real-world note:** Search fallback remains dominated by TMDB network latency (~500–1,800 ms), so the user-visible gain is modest at `n≈20–200`, while future large local catalogs (2,000–10,000+ titles) benefit substantially (**3.5x–23x**).

---

## Executive Recommendation

**Do not port for runtime speed right now.**

CINOVA is overwhelmingly **network I/O bound** (TMDB upstream API, CDN video streams, Render relay hops, Firebase JWKS, D1/KV). Across the entire codebase, the slowest pure-JS CPU hotspot (`scoreTitleSimilarity` across 200 titles) takes **2.49–2.71 ms per full batch** (`convertSrtToVtt` on ~188 KB SRT = **1.10–1.22 ms**, `rewriteNetMirrorHtml` on ~62 KB HTML = **0.87–0.90 ms**), whereas a single live TMDB detail page request takes **144–2,590 ms**.

Porting these functions to Rust/WASM or `napi-rs` would save sub-millisecond to low-single-digit millisecond CPU time per request while adding:
- A new Rust/Cargo toolchain requirement (not currently installed on this machine)
- WASM/N-API build, bundling, and cross-runtime packaging complexity
- Extra maintenance burden on a fast-changing app (`shared/apiHandlers.mjs`, `relay/netmirrorProxy.mjs`)

**When porting *would* make sense:**
- If client-side fuzzy search grows from ~200 titles to **10,000+ cached titles** (batched `scoreTitleSimilarity` / Levenshtein index in WASM).
- If the Render Node proxy (`relay/netmirrorProxy.mjs`) becomes CPU-saturated rewriting large HTML/CSS responses at high concurrency.
- If you want to build a small isolated Rust/WASM module for learning or architecture practice (best isolated target: `convertSrtToVtt`).

---

## 1. Environment & `rust-anything` Setup Status (Step 1)

- **Installed:** `rust-anything 6.3.0` globally at `C:\Users\amal joe\AppData\Roaming\npm\rust-anything.cmd` (binary: `...\node_modules\rust-anything\binaries\win32-x64\rust-anything.exe`).
- **Setup registrations (`rust-anything setup`):** Registered MCP + skill with **Claude Code**, **Gemini CLI**, and **OpenCode**. Did **not** register directly with Antigravity IDE, so the workflow is being followed directly from `https://rustanything.ai/llms.txt` and `C:\Users\amal joe\.claude\skills\rust-anything\SKILL.md`.
- **Working tree note:** `cinova/` currently has uncommitted modifications and untracked files from prior tasks (`android/`, `src/`, `shared/`, `worker/`, `server/`, `migrations/0002_firebase_account_security.sql`, etc.). Resolve/commit or stash decision before creating a Step 3 porting branch.

### Toolchain Blockers (`rust-anything doctor`)

| Tool / Check | Status | Impact |
| --- | --- | --- |
| `node` (`v22.23.4`) | ok | Works (`profile` via `npx`/`npm run` may prefer Node 24) |
| `python3` (`3.12.10`), `java` (`17.0.21.0.2`), `pwsh` (`7.7.1`) | ok | Available |
| Android NDK (`28.2.13676358`), build-tools (`36.0.0`) | ok | Available (not needed for JS/TS ports) |
| `mcp server` | ok | Answers with 38 tools |
| `cargo` / `rustc` / `rustup` | **missing** | **Required** to compile any Rust crate |
| `rustfmt`, `clippy` | **missing** | **Required** by `rust-anything gate` |
| `cc` (MSVC Build Tools) | **missing** | **Required** on Windows to link native/host Rust binaries |
| `wasm32-unknown-unknown` target | **missing** | **Required** for Cloudflare Workers & browser WASM targets |
| `wasm-bindgen` CLI | **missing** | **Required** to bind Rust WASM to JS for Workers/browser |
| `rust-anything` on `PATH` | missing | Optional (can invoke full path) |
| `claude` / `codex` CLIs | missing | Needed only for `rust-anything go --agent ...` |

---

## 2. Project Architecture & Critical Runtime Constraint

- **Languages:** JavaScript / JSX / ES Modules (`.js`, `.jsx`, `.mjs`), Kotlin (`android/` shell, ~thin WebView wrapper), SQL (`migrations/`), CSS/Tailwind v4.
- **Entry Points:**
  - Production API & Edge host: `worker/index.mjs` (Cloudflare Workers via `wrangler deploy`)
  - Shared backend handlers & providers: `shared/apiHandlers.mjs`, `shared/movieboxProvider.mjs`, `shared/appUpdatePolicy.mjs`, `shared/firebaseAuthVerifier.mjs`, `shared/seoMetadata.mjs`
  - Local Node dev/API server: `server/index.mjs` (with `server/sqliteD1.mjs`)
  - Render Node relays: `relay/server.mjs`, `relay/netmirrorServer.mjs`, `relay/netmirrorProxy.mjs`
  - Browser SPA: `src/main.jsx` -> `src/App.jsx` (Vite 6 + React 18)
  - Tests: `npm test` (`node --test tests/*.test.mjs`)

### Crucial Deployment Constraint: `napi-rs` Cannot Run on Cloudflare Workers or Browsers

| Runtime | Hosts | Can load `napi-rs` (`.node`)? | Can load WASM (`wasm-bindgen`)? |
| --- | --- | --- | --- |
| **Cloudflare Workers** (prod) | `worker/index.mjs`, `shared/*` | **No** | Yes (adds bundle size & init cost) |
| **Browser SPA** (prod) | `src/*` | **No** | Yes (async fetch/instantiate + bundle size) |
| **Render Node Relay** | `relay/netmirrorProxy.mjs`, `relay/server.mjs` | Yes | Yes |
| **Local Node Dev Server** | `server/index.mjs` | Yes | Yes |

Any Rust speedup targeting production Cloudflare Workers or the browser **must** compile to **WebAssembly (`wasm32-unknown-unknown` + `wasm-bindgen`)**. Only `relay/*` and local `server/*` can use native `napi-rs`.

---

## 3. `rust-anything analyze` Results

Summary across `cinova/`: **1 package, 26 source files, 1 test file, 27 UI files, 20,294 LOC, 12 units (`4 ready`, `4 caution`, `0 blocked`, `4 keep`), 0 parse errors.**

| Unit | Files | LOC | Wave | Readiness | Status | Bridgeable / Exports | Key Risks Flagged |
| --- | ---: | ---: | ---: | ---: | --- | ---: | --- |
| `shared/` | 5 | 5,009 | 0 | 0 | caution | 45 / 46 | 52 high `string-offsets`, 48 high `regex-syntax`, 1 high `intl` (`movieboxProvider.mjs:177`) |
| `src/services/` | 5 | 1,882 | 0 | 0 | caution | 110 / 115 | 22 high `string-offsets`, 6 high `regex-syntax`, 2 high `date-parsing` |
| `relay/` | 3 | 919 | 1 | 15 | caution | 5 / 10 | 13 high `regex-syntax`, 6 high `string-offsets`, 5 high `dynamic-regex` |
| `server/` | 2 | 595 | 1 | 44 | caution | 3 / 7 | 18 high `string-offsets`, 30 med `async`, 11 med `shared-state` |
| `src/utils/` | 6 | 533 | 1 | 64 | ready | 15 / 16 | 5 high `regex-syntax`, 1 high `date-parsing`, 12 med `async` |
| `worker/` | 1 | 380 | 1 | 74 | ready | 0 / 0 | 2 high `string-offsets`, 27 med `async`, 3 med `web-apis` |
| `src/config/` | 1 | 94 | 0 | 99 | ready | 3 / 3 | Config only (do not port) |
| `scripts/` | 1 | 31 | 0 | 99 | ready | 0 / 0 | Dev glue script (do not port) |
| `src/components/` | 25 | 8,935 | 2 | 0 | keep | 11 / — | UI (do not port) |
| `src/App.jsx` | 1 | 1,134 | 3 | 56 | keep | 1 / — | UI root (do not port) |
| `src/hooks/` | 2 | 773 | 1 | 58 | keep | 1 / — | React hooks / async state (do not port) |
| `src/main.jsx` | 1 | 9 | 4 | 100 | keep | 0 / — | Entry glue (do not port) |

---

## 4. Baseline Timings

### A. Synthetic CPU Microbenchmark (`profile_cinova_cpu.mjs`)

Payload sizes tested: `largeSrt=187784B`, `largeHtml=62163B`, `largeCss=48800B`, `largeBody100k=100011B`.

| Benchmark | Iterations | Standalone Total | Per Call (Standalone) | Per Call (under `worth-it` profiler) |
| --- | ---: | ---: | ---: | ---: |
| `tmdb: scoreTitleSimilarity` x200 titles | 100 | 248.62 ms | **2,486.18 µs** (~2.49 ms/batch) | 2,705.06 µs (~2.71 ms/batch) |
| `moviebox: convertSrtToVtt` (2000 cues, ~188 KB) | 50 | 54.99 ms | **1,099.80 µs** (~1.10 ms) | 1,215.57 µs (~1.22 ms) |
| `relay: rewriteNetMirrorHtml` (~62 KB) | 50 | 43.31 ms | **866.25 µs** (~0.87 ms) | 901.95 µs (~0.90 ms) |
| `moviebox: md5Hex` (100 KB body) | 50 | 22.86 ms | **457.23 µs** (~0.46 ms) | 490.18 µs (~0.49 ms) |
| `relay: rewriteNetMirrorCss` (~49 KB) | 100 | 26.02 ms | **260.25 µs** (~0.26 ms) | 272.20 µs (~0.27 ms) |
| `seo: buildDynamicSitemapXml` (80 items) | 500 | 36.42 ms | **72.85 µs** | 82.33 µs |
| `seo: injectSeoIntoHtml` | 500 | 22.96 ms | **45.92 µs** | 52.34 µs |
| `moviebox: generateMovieBoxSignature` (small) | 2,000 | 39.09 ms | **19.54 µs** | 22.21 µs |
| `moviebox: hmacMd5Base64` (key, ~150 B) | 5,000 | 32.28 ms | **6.46 µs** | 7.13 µs |
| `moviebox: md5Hex` (small body ~70 B) | 5,000 | 22.81 ms | **4.56 µs** | 4.80 µs |
| `policy: inspectCinovaAppRequest` (UA+CH) | 5,000 | 11.06 ms | **2.21 µs** | 2.35 µs |

### B. `rust-anything worth-it` Output (Synthetic CPU Run Only)

- **Verdict:** `Worth a closer look`
- **Synthetic run duration:** `3,305 ms` (`86%` in project lines)
- **Best single function:** `scoreTitleSimilarity` (`src/services/tmdbService.js:556`), **41%** of the *synthetic CPU benchmark* (ceiling **1.71x** on that benchmark if it took 0 ms)
- **Benchmark reliability note:** `worth-it` measured our synthetic CPU loop, **not** a real user request. In real production traffic, `scoreTitleSimilarity` is ~0.1–0.3% of a search request dominated by TMDB HTTP latency (974–1,779 ms).
- **Historical port cost note from `rust-anything`:** `0.3M–3.9M` tokens per function (median `1.1M`); `21 of 32` recorded single-function agent ports passed.

### C. Test Suite Baseline

- `npm test`: **45 / 45 pass**, `duration_ms: 1606.2156`, wall time **2,932 ms** (mostly mock HTTP / SQLite D1 / WebCrypto tests).

### D. Real-World Live Network Latencies (Previously Observed on `https://cinova.coderxx.workers.dev`)

- TMDB cached (`EDGE-HIT`) JSON: **144–257 ms** (cold: **902–985 ms**)
- TMDB un-cached detail page (`append_to_response`): **1,730–2,590 ms**
- TMDB `search/multi` cold: **974–1,779 ms**
- `/api/tmdb-image/w342`–`w1280`: **177–499 ms**

**Takeaway:** Network latency is **50x–1,000x larger** than any JS CPU function measured above.

---

## 5. Ranked Porting Candidates (If You Choose to Proceed)

| Rank | Target | Call Sites | Runtime / Bridge | Baseline Cost | Expected Gain | Risks & Effort |
| ---: | --- | --- | --- | --- | --- | --- |
| **1** | `scoreTitleSimilarity` (+ `normalizeSearchText`, `levenshteinDistance`) — **batched API** (`src/services/tmdbService.js:528-597`) | `tmdbService.js:404`, `tmdbService.js:661` | Browser (`wasm-bindgen`) | 2.49 ms / 200 titles | **Negligible today** (~1–2 ms vs ~1,000 ms TMDB search). Meaningful only if client catalog reaches 5,000–50,000+ local titles (est. 3–8x on pure scoring batch, zero network gain). | **Low–Med.** Must batch `(query, titles[])` in one WASM call to avoid 200 JS↔WASM crossings. Also handle Unicode/UTF-16 parity with JS `.toLowerCase()` and `.length`. |
| **2** | `convertSrtToVtt` (`shared/movieboxProvider.mjs:271`) | `shared/apiHandlers.mjs:1576` | Cloudflare Worker (`wasm-bindgen`) | 1.10 ms / ~188 KB SRT | **Very small** (<1 ms saved per subtitle fetch; subtitle download from CDN is tens–hundreds of ms). Best **lowest-risk pilot** if testing the `rust-anything` workflow end-to-end. | **Low.** Pure string transform; UTF-8/CRLF/malformed cue edge cases must match JS output byte-for-byte. |
| **3** | `rewriteNetMirrorHtml` & `rewriteNetMirrorCss` (`relay/netmirrorProxy.mjs:443`, `:508`) | `relay/netmirrorProxy.mjs:493`, `:668`, `:670` | Render Node relay (`napi-rs`) | 0.87 ms / 62 KB HTML; 0.26 ms / 49 KB CSS | **Small per request** (~0.3–0.6 ms); helps only under high concurrent HTML proxy traffic on Render free-tier CPU. | **High.** Flagged by `rust-anything analyze` for `regex-syntax` (13 high), `string-offsets` (6 high), `dynamic-regex` (5 high). Rust's `regex` crate lacks lookbehind/backreferences that JS regexes may use, requiring careful equivalence work. |
| **4** | `md5Hex`, `hmacMd5Base64`, `generateMovieBoxSignature` (`shared/movieboxProvider.mjs:120`, `:143`, `:174`) | `movieboxProvider.mjs:171`, `:181`, `:193`, `:340` | Cloudflare Worker (`wasm-bindgen`) or Node relay (`napi-rs` / Node `crypto`) | `md5Hex(100KB)`: 0.46 ms; `small(70B)`: 4.56 µs; `hmacMd5Base64`: 6.46 µs; `sig`: 19.54 µs | **Negative on small inputs** due to JS↔WASM boundary overhead. On 100 KB bodies, saves at most ~0.2–0.3 ms. Note: Node relay already has native C++ `crypto.createHash('md5')`. | **Low–Med.** Do **not** cross FFI for 70 B inputs. Only worth batching large body hashing inside Worker if signing large POST payloads becomes frequent. |

---

## 6. What Should NOT Be Ported

| Module / Area | Reason |
| --- | --- |
| `src/App.jsx`, `src/components/*` (25 files, 8,935 LOC) | React UI — DOM/layout bound, changes constantly |
| `src/hooks/*` (773 LOC) | React state/async orchestration |
| `src/config/*`, `scripts/dev.mjs`, `wrangler.jsonc`, `vite.config.js` | Static config and dev glue |
| `worker/index.mjs`, `server/index.mjs`, `server/sqliteD1.mjs` | Network/D1/KV/SQLite glue — I/O bound |
| `src/services/accountService.js`, `firebaseClient.js`, `streamingService.js`, `storageService.js` | Network/auth/localStorage glue — I/O bound |
| `shared/apiHandlers.mjs` crypto (`PBKDF2`, `SHA-256`, `HMAC-SHA256`) | **Already runs in native WebCrypto** (`crypto.subtle` at lines 321–477) — Rust/WASM would likely be *slower* than BoringSSL |
| `shared/seoMetadata.mjs` (`buildDynamicSitemapXml`, `injectSeoIntoHtml`) | 46–73 µs, edge-cached; FFI overhead would erase gains |
| `shared/appUpdatePolicy.mjs` (`inspectCinovaAppRequest`) | 2.21 µs fast-path UA/header check — crossing FFI/WASM is slower than JS |
| `shared/firebaseAuthVerifier.mjs` | WebCrypto JWT verification + JWKS network cache |
| `android/` | Thin Kotlin WebView shell; no heavy compute |

---

## 7. Higher-Leverage Alternatives (Non-Rust)

If the goal is **making CINOVA feel faster for users today**, these yield 10x–100x more improvement than Rust ports:
1. Pre-warm / extend edge KV cache TTLs for hot TMDB detail/search endpoints (currently 144 ms HIT vs 1,730–2,590 ms MISS).
2. Keep `relay/` using Node's built-in OpenSSL `crypto.createHash('md5')` where Node-only.
3. Add a simple inverted/trigram index in JS if client-side fuzzy search grows beyond a few hundred items.

---

## 8. Prerequisites & Proposed Step 3 Plan (If You Approve Porting)

### Prerequisites (must be installed first on Windows)
```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install Rustlang.Rustup
# Restart shell so cargo/rustup are on PATH, then:
rustup component add rustfmt clippy
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --locked
```

### Step 3 Execution (only after approval)
1. Agree on how to handle the existing uncommitted edits in `cinova/`, then create a new git branch (e.g., `feat/rust-port`).
2. Confirm which ranked item(s) to port (e.g., **Rank #2 `convertSrtToVtt`** as a low-risk WASM pilot, and/or **Rank #1 batched `scoreTitleSimilarity`**) and approve adding the required Rust/WASM build dependencies (`package.json` script / `Cargo.toml` / `wasm-bindgen`).
3. Keep original JS code intact while porting one piece at a time:
   - Run `rust-anything go -- <command>` for the selected piece (or follow the `rust-anything` skill workflow directly since `claude`/`codex` CLIs are not installed).
   - Expose via `wasm-bindgen` (Workers/browser) or `napi-rs` (Render Node relay only).
   - Run `rust-anything gate` until it passes cleanly (never loosen checks).
   - Run `npm test` (`45/45` baseline) and re-run `profile_cinova_cpu.mjs`, recording before/after timings here.
   - Ask before committing each passing piece (never auto-push `cinova`).
