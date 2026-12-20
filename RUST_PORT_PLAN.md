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

## Step 3 Results — Rank #2: `convertSrtToVtt` (**Evaluated & Rejected — Kept in JS**)

- **Parity (`rust-anything diff`):** **247 / 247** exact match (plus **17 fresh + 50 perturbed** held-out matches).
- **Why NOT shipped:** `rust-anything bench` reported **1.5x slower** overall (`928 ns` vs `602 ns`; Rust alone `42 ns`, crossing `886 ns`) and recommended: *"Do not ship this unit for speed: calling across costs more than the work this function does."*
- **Gate status:** Failed `size` only (`86` lines vs `80`-line ceiling for a `10`-line JS function); all other checks (`fmt`, `clippy`, `cargo test`, `behavior`, `held-out`, `coverage`) passed. Not wired into production.

### Real Movie Subtitle Benchmark (JS V8 Irregexp vs Rust N-API)
| Subtitle Size | Pure JS | Rust N-API | Ratio |
| ---: | ---: | ---: | ---: |
| 10 cues (763 B) | 0.012 ms | 0.024 ms | **0.53x (slower)** |
| 200 cues (15.8 KB) | 0.339 ms | 0.201 ms | 1.68x (faster) |
| 1,000 cues (79.8 KB) | 0.785 ms | 0.953 ms | **0.82x (slower)** |
| 2,000 cues (161.8 KB) | 1.411 ms | 1.962 ms | **0.72x (slower)** |

Because crossing N-API/WASM requires UTF-16 ↔ UTF-8 transcoding of the entire subtitle string in both directions, V8's compiled RegExp wins on both tiny and full-length movie subtitles. **Keeping `convertSrtToVtt` in pure JS is the right engineering decision.**

## Step 4 — Final Summary & Stop Recommendation
- **Shipped (local `feat/rust-port`, commit `8f34241`):** Rank #1 `titleSimilarity` (**gated**, exact `===` parity, **3.5x–4.7x WASM** lazy chunk `39.02 kB` gzip / **5.8x–23.0x N-API**).
- **Left in JS:** Rank #2 `convertSrtToVtt` (slower due to string-transcoding crossing), Rank #3 `rewriteNetMirrorHtml`/`Css` (high regex-syntax/UTF-16 risks on a tiny `0.87 ms` cost), Rank #4 `md5Hex`/`hmacMd5Base64` (`4.6–19.5 µs` small bodies; Node already has native C++ `crypto`), plus UI, config, network/D1 glue, and WebCrypto `PBKDF2`.
- **Stopping here:** No further Rust ports are justified for CINOVA's workload — the remaining performance lever is edge/TMDB caching and network latency.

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

### Toolchain Status (`rust-anything doctor` — Updated After Step 3 Setup)

| Tool / Check | Status | Notes |
| --- | --- | --- |
| `node` (`v22.23.4`), `python3` (`3.12.10`), `java` (`17.0.21.0.2`), `pwsh` (`7.7.1`) | ok | Available |
| `cargo` / `rustc` / `rustup` (`1.100.1`) | **ok (installed in Step 3)** | Installed via `winget install Rustlang.Rustup` |
| `rustfmt`, `clippy` | **ok (installed in Step 3)** | Required by `rust-anything gate` |
| `cc` / MSVC Build Tools (VS 2022) | **ok (installed in Step 3)** | Installed via `winget install Microsoft.VisualStudio.2022.BuildTools` |
| `wasm32-unknown-unknown` target | **ok (installed in Step 3)** | Added via `rustup target add wasm32-unknown-unknown` |
| `wasm-bindgen` CLI (`0.2.130`) | **ok (installed in Step 3)** | Installed via `cargo install wasm-bindgen-cli --version 0.2.130 --locked` |
| `rust-anything` on `PATH` / `claude` / `codex` CLIs | missing | Optional (direct CLI path used) |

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

---

## Full Project Port Inventory (Follow-Up Step 1 — 168 Files Accounted For)

**Inventory Date:** 2026-12-20  
**Branch:** `feat/rust-port` (HEAD: `8f34241`, plus uncommitted verified code-review fixes awaiting commit approval)  
**Dependency-Check Note:** `cargo audit`, `cargo deny`, `cargo fuzz`, and `cargo miri` are **not installed** (and `cargo miri` is unavailable on `stable-x86_64-pc-windows-msvc`).

### Already Ported / Generated Rust Artifacts (Do Not Re-Port)
| Path | Lang | Size | Role |
| --- | --- | --- | --- |
| `src/utils/titleSimilarity.js` | JS | 91 L / 2,651 B | Original pure-JS fallback + recording baseline |
| `src/utils/titleSimilarityBridge.js` | JS | 105 L / 3,055 B | Lazy browser WASM bridge + fallback |
| `rust/title-similarity-rs/*` | Rust / JS / JSON | 14 files (incl. `port.rs` 250 L, `title_similarity_rs.node` 691 KB) | Gated N-API crate (`772/772` exact, `rayon` batch) |
| `rust/title-similarity-rs-wasm/*` | Rust / JS / TOML | 8 files (incl. `port.rs` 244 L, `lib.rs` 109 L) | Browser WASM crate (`cargo test` 2/2 pass) |
| `src/wasm/title-similarity/*` | WASM / JS / DTS | 4 files (`title_similarity_bg.wasm` 103,842 B) | Compiled `--target web` output |
| `rust/audit.jsonl` | JSONL | 4,070 B | `rust-anything` audit log |

*(Plus `rust/title-similarity-rs/.rust-anything/*` — 19 generated `rust-anything` state files.)*

---

### Group A — Port to Rust (Dependency Order: Leaf First)

*Note: All Group A modules are pure logic/parsing/rewriting subsets. Any `fetch` / `node:stream` / runtime glue stays in JS unless Group C moves the host servers into Group A.*

| Order | Module / Path | Lang | Size | Depends On (internal) | What It Does & Rust Target |
| ---: | --- | --- | --- | --- | --- |
| 1 | `shared/appUpdatePolicy.mjs` | JS/MJS | 348 L / 11,740 B | *(leaf)* | Semver/build parsing, Android UA & Client-Hint inspection, legacy-app 426 block HTML builder. Target: `napi` gate + `wasm-bindgen`. *(Note: ~2 µs fast-path; expect no speedup over V8 — port only for Rust coverage.)* |
| 2 | `src/utils/episodeProgression.js` | JS | 98 L / 3,023 B | *(leaf)* | Next-episode & air-date progression logic. Target: `napi` gate + `wasm-bindgen`. *(Risk: JS `Date` parsing edge cases.)* |
| 3 | `shared/movieboxProvider.mjs` *(pure subset only)* | JS/MJS | 1,522 L / 48,533 B | *(leaf)* | MD5, HMAC-MD5, MovieBox request signing, subject scoring, stream extraction, SSRF URL guards. *(Keep `fetch` glue in JS. Note: `convertSrtToVtt` was already benchmarked & rejected at 0.53x–0.82x slower due to UTF-16↔UTF-8 crossing.)* |
| 4 | `relay/netmirrorProxy.mjs` *(pure HTML/CSS/URL rewriter subset only)* | JS/MJS | 714 L / 24,773 B | *(leaf, `node:stream` only for proxy I/O)* | Rewrites HTML/CSS/URLs and strips ad scripts for Render Node proxy. Target: `napi-rs` on Render Node. *(High risk: 13 `regex-syntax`, 5 `dynamic-regex`, 6 `string-offsets` — may require `fancy-regex`.)* |
| 5 | `shared/seoMetadata.mjs` | JS/MJS | 584 L / 22,489 B | `shared/appUpdatePolicy.mjs` | Builds SEO meta tags, JSON-LD, dynamic sitemap XML, and injects tags into HTML. Target: `napi` gate + `wasm-bindgen`. *(46–73 µs in JS; edge-cached.)* |

**Key Tradeoff Warning:** Of Group A, **none** are real CPU bottlenecks today (`2 µs`–`0.9 ms` vs `144–2,590 ms` TMDB/CDN I/O). Following the bug-prevention rules (proptest, differential tests, release build checks, gate) will be thorough, and any module whose JS crossing is slower will be noted honestly before replacing original code.

---

### Group B — Cannot or Should Not Be Ported (Explain Why)

#### 1. Browser React Frontend & Styling (30 files)
| Path | Lang | Size | Why Not Port |
| --- | --- | --- | --- |
| `src/main.jsx` | JSX | 11 L / 235 B | React DOM mount entry |
| `src/App.jsx` | JSX | 1,205 L / 44,313 B | React root UI & routing |
| `src/components/*.jsx` (25 files: `AccountSecurityModal`, `AuthModal`, `ContinueWatchingRow`, `DownloadAppPage`, `EpisodeNavigatorPanel`, `ErrorState`, `Footer`, `Hero`, `HistoryPage`, `HomeRedesignSections`, `LoadingSkeleton`, `MobileBottomNav`, `MovieCard`, `MovieDetailsModal`, `MovieHoverPreview`, `MovieRow`, `MyListPage`, `Navbar`, `PersonDetailsModal`, `RecentlyWatchedRow`, `RecoveryCodesPanel`, `SearchPage`, `TopTenRow`, `TrailerPlayer`, `VideoPlayer`) | JSX | ~10,150 L total | Browser UI, Tailwind CSS, React state, `hls.js`, `lucide-react`, iframe/video DOM |
| `src/hooks/useDebounce.js` | JS | 13 L / 323 B | React `useState`/`useEffect` hook |
| `src/hooks/useUserLibrary.js` | JS | 838 L / 27,461 B | React state + async account/localStorage orchestration |
| `src/index.css` | CSS | 403 L / 8,249 B | Stylesheet |
| `index.html` | HTML | 110 L / 4,872 B | SPA HTML shell |

#### 2. Browser DOM / SDK / Network Glue (10 files)
| Path | Lang | Size | Why Not Port |
| --- | --- | --- | --- |
| `src/utils/adGuard.js` | JS | 107 L / 3,559 B | Browser `window`/`document`/iframe click-ad interception |
| `src/utils/mobileFullscreen.js` | JS | 103 L / 3,204 B | Browser Fullscreen / Screen Orientation DOM APIs |
| `src/utils/navScrollVisibility.js` | JS | 35 L / 959 B | Trivial DOM scroll threshold helper |
| `src/utils/appVersion.js` | JS | 256 L / 8,485 B | Browser/Android WebView UA bridge (delegates policy to `shared/appUpdatePolicy.mjs`) |
| `src/utils/seo.js` | JS | 66 L / 2,084 B | Thin `document.head` wrapper around `shared/seoMetadata.mjs` |
| `src/services/accountService.js` | JS | 163 L / 4,500 B | Browser `fetch` auth/library API client |
| `src/services/firebaseClient.js` | JS | 369 L / 11,968 B | Wraps third-party `firebase/app` & `firebase/auth` JS SDK |
| `src/services/storageService.js` | JS | 464 L / 14,181 B | Browser `localStorage` persistence glue |
| `src/services/streamingService.js` | JS | 335 L / 10,253 B | Browser `fetch`, player failover watchdog, postMessage handler |
| `src/services/tmdbService.js` | JS | 897 L / 28,605 B | Browser `fetch` + `localStorage` SWR + already delegates similarity to Rust/WASM |

#### 3. Server / Build / Config / CI / Test Glue (15 files)
| Path | Lang | Size | Why Not Port |
| --- | --- | --- | --- |
| `scripts/dev.mjs` | JS/MJS | 39 L / 837 B | Dev launcher spawning Vite + Node server via `node:child_process` |
| `server/sqliteD1.mjs` | JS/MJS | 148 L / 3,817 B | Thin adapter wrapping Node built-in `node:sqlite` |
| `relay/netmirrorServer.mjs` | JS/MJS | 79 L / 2,524 B | Thin `http.createServer` glue for NetMirror proxy |
| `tests/cinova.test.mjs` | JS/MJS | 3,953 L / 158,464 B | Integration & parity test suite (must stay to test JS/WASM boundaries) |
| `package.json`, `package-lock.json` | JSON | 33 L + 4,176 L | npm manifest & lockfile |
| `vite.config.js` | JS | 31 L / 642 B | Vite bundler config |
| `wrangler.jsonc` | JSONC | 51 L / 1,214 B | Cloudflare Workers config |
| `render.yaml` | YAML | 30 L / 755 B | Render deployment config |
| `firebase.json`, `.firebaserc` | JSON | 18 L + 5 L | Firebase config |
| `.github/workflows/keep-alive.yml` | YAML | 21 L / 627 B | GitHub Actions cron workflow |
| `.env`, `.env.example`, `.gitignore`, `public/_headers` | config | ~2,381 B | Environment & ignore/header config |
| `migrations/0001_init.sql`, `migrations/0002_firebase_account_security.sql` | SQL | 129 L / 4,631 B | D1 SQL schema migrations |

#### 4. Android Shell, Docs & Static Public Assets (51 files)
- `android/app/src/main/kotlin/com/cinova/app/MainActivity.kt` (580 L / 18,744 B) + `android/**` (33 build/XML/Gradle/PNG/JAR/properties files) — native Android WebView shell & Gradle resources.
- `public/**` (11 static files: `ads/*`, `cinova-logo.png`, `cinova.apk`, `favicon.svg`, `google5335e4460155bbfc.html`, `llms.txt`, `robots.txt`, `site.webmanifest`, `sitemap.xml`).
- `CHANGELOG.md`, `README.md`, `NEXSTREAM_SETUP.md`, `PLAYBACK_UPDATE.md`, `RUST_PORT_PLAN.md`, `docs/openflix-logo.png` (6 docs/assets).

---

### Group C — Unsure (Needs User Decision Before Touching)

| Path | Lang | Size | Why Unsure — Question for User |
| --- | --- | --- | --- |
| `shared/apiHandlers.mjs` | JS/MJS | 3,064 L / 108,613 B | Massive backend orchestrator (D1, KV, Edge Cache, WebCrypto `PBKDF2`/`HMAC`/`SHA-256` already on native BoringSSL). Keep in JS, split out only small pure helpers (`buildTmdbTarget`, `slimTmdbDetailPayload`, `isSafeMediaUrl`, etc.), or plan a full `workers-rs` rewrite? |
| `shared/firebaseAuthVerifier.mjs` | JS/MJS | 178 L / 5,648 B | Uses native WebCrypto RS256 + `fetch` JWKS cache. Keep in JS (native BoringSSL) or split pure JWT claim/base64url validation to Rust? |
| `worker/index.mjs` | JS/MJS | 446 L / 16,227 B | Cloudflare Worker entrypoint, cron warmup, D1/KV/Assets bindings. Migrating this to Rust means rewriting the Worker using Cloudflare's `worker` crate (`workers-rs`) instead of incremental `rust-anything` FFI. Worth it, or keep JS? |
| `server/index.mjs` | JS/MJS | 530 L / 15,955 B | Local dev Node HTTP server (`node:http`, `node:dns/promises`, `node:sqlite`). Keep JS dev wrapper or replace with a standalone Rust server (`axum`/`tokio`)? |
| `relay/server.mjs` | JS/MJS | 262 L / 8,600 B | Render Node HTTP server combining MovieBox + NetMirror proxies. **Only backend piece where a standalone Rust binary (`axum` + `reqwest`) makes real production sense** (lower RAM/cold-start on Render Free). Keep Node + `napi-rs`, or rewrite as standalone Rust? |
| `src/config/sponsoredSlides.js` | JS | 117 L / 3,778 B | Mostly static VERTEXX ad config + small `buildHeroCarouselSlides` merge helper. Keep in Group B (config) or extract/port the merge helper? |

---

## Group A Execution Log (Follow-Up Step 2)

### Module 1: `shared/appUpdatePolicyCore.mjs` → `rust/app-update-policy-rs`
- **Status:** **Gated (PASS), NOT swapped into hot path** (2.4x slower across N-API; Workers/browser kept on pure JS to avoid regressing every HTTP request).
- **Gate (`rust-anything gate`):** **PASS** — `1,308/1,308` exact, `177` fresh + `250` perturbed held-out, `160/160` lines (100%), `fmt`, `clippy --all-targets -- -D warnings`, `cargo test --release` (`6/6` incl. `proptest`), `cargo-audit` (0 advisories).
- **Original quirks preserved:** trailing semver text ignored (`1.4.0-beta` == `1.4.0`), `currentVersionCode >= minVersionCode` overrides older `currentVersion` string, JS `Number()` hex/oct/bin/exp parsing, `-0`/`Infinity`/`NaN` markers.
- **Benchmarks (`rust-anything bench`, Node `v22.23.4`, 8 cores):**
  - `compareAppVersions`: `176 ns` JS → `27 ns` Rust alone / `492 ns` w/ crossing (**2.8x slower**)
  - `isDownloadRoutePath`: `287 ns` JS → `70 ns` Rust alone / `436 ns` w/ crossing (**1.5x slower**)
  - `isUpdateEnforcementExemptPath`: `577 ns` JS → `71 ns` Rust alone / `430 ns` w/ crossing (**1.3x faster**)
  - `shouldRedirectDownloadUa`: `218 ns` JS → `52 ns` Rust alone / `636 ns` w/ crossing (**2.9x slower**)
  - `classifyCinovaAppHeaders`: `412 ns` JS → `1,082 ns` Rust alone (`serde_json::Value`) / `3,412 ns` w/ crossing (**8.3x slower**)
  - **Overall:** **2.4x slower** (geometric mean). *Decision:* Keep pure JS live on Workers/Node; retain gated Rust crate + differential test in `tests/cinova.test.mjs`.

### Module 2: `src/utils/episodeProgression.js` (`episodeProgressionCore.js`) — **SKIPPED**
- **Status:** **Skipped (kept in pure JS)** after `rust-anything diff`/`bench`/`gate` exposed two fundamental blockers:
  1. **V8 `Date.parse` quirk + local timezone:** `254/255` matched; the single failure was `isEpisodeAvailableFields(1000000, "key_name-1", 1000000)` where V8 parses `"key_name-1"` as a local-time date instead of `NaN`. No Rust crate matches V8's non-ISO `Date.parse` heuristics across timezones.
  2. **Slower & oversized:** `103 ns` JS vs `311 ns` Rust N-API (**3.0x slower**); `gate` also failed `size` (`109` Rust lines vs `9` JS lines, limit `77`). `fmt`, `clippy --all-targets -- -D warnings`, `cargo test --release` (`2/2` incl. `proptest`), and **`cargo-deny` (0 advisories)** all passed.
- *Unused scratch files left on disk pending cleanup approval:* `src/utils/episodeProgressionCore.js`, `rust/episode-progression-rs/`.

### Module 3: `shared/movieboxCore.mjs` → `rust/moviebox-core-rs`
- **Status:** **Gated (PASS) — 3.5x faster overall (geometric mean), 5/7 functions faster.** Production `shared/movieboxProvider.mjs` remains Workers-safe pure JS (Cloudflare Workers cannot load `.node` addons); differential test runs in `tests/cinova.test.mjs`.
- **Dependency added:** `url = "2"` (WHATWG URL parity for SSRF/allowlist guards), `proptest = "1"` (dev-dep).
- **Gate (`rust-anything gate`):** **PASS** — `1,415/1,415` exact (incl. 431 thrown errors checked by class), `202` fresh + `320` perturbed held-out, `203/205` lines (99%), `fmt`, `clippy --all-targets -- -D warnings`, `cargo test --release` (`4/4` incl. `proptest`), **`cargo-deny` (0 advisories)**, `size` `351` lines / `169` JS (`2.1x`).
- **Benchmarks (`rust-anything bench`, Node `v22.23.4`, 8 cores):**
  - `md5Hex`: `4,312 ns` → `237 ns` alone / `1,009 ns` w/ crossing (**4.3x faster**)
  - `hmacMd5FromBase64Key`: `17,171 ns` → `235 ns` alone / `14,201 ns` w/ crossing (**1.2x faster**)
  - `generateMovieBoxClientToken`: `4,574 ns` → `431 ns` alone / `1,031 ns` w/ crossing (**4.4x faster**)
  - `generateMovieBoxSignature`: `15,501 ns` → `368 ns` alone / `27,452 ns` w/ crossing (**1.8x slower** — 87% error-throw crossing cost)
  - `isAllowedMovieBoxMediaUrl`: `15,167 ns` → `52 ns` alone / `390 ns` w/ crossing (**38.9x faster**)
  - `isTrapStreamUrl`: `152 ns` → `123 ns` alone / `474 ns` w/ crossing (**3.1x slower**)
  - `isPlayableDirectMediaUrl`: `16,163 ns` → `87 ns` alone / `447 ns` w/ crossing (**36.2x faster**)

### Module 4: `relay/netmirrorUrlCore.mjs` → `rust/netmirror-url-rs`
- **Status:** **Gated (PASS) — 4.6x faster overall (`Ship it`, every function faster).** Differential parity test in `tests/cinova.test.mjs`. HTML/CSS/JS dynamic-regex rewriting (`rewriteNetMirrorHtml`/`Css`/`Js`) intentionally kept in JS (backreferences `\1`/`\2`, negative lookaheads `(?!...)`, UTF-16↔UTF-8 crossing on ~62 KB HTML).
- **Dependency added:** `url = "2"` (WHATWG URL parity), `proptest = "1"` (dev-dep).
- **Gate (`rust-anything gate`):** **PASS** — `550/550` exact, `100` fresh + `100` perturbed held-out, `81/85` lines (95%), `fmt`, `clippy --all-targets -- -D warnings`, `cargo test --release` (`3/3` incl. `proptest`), **`cargo-deny` (0 advisories)**, `size` `134` / `68` JS (`2.0x`).
- **Benchmarks (`rust-anything bench`, Node `v22.23.4`, 8 cores):**
  - `resolveNetMirrorTargetUrlString`: `2,101 ns` → `813 ns` alone / `1,529 ns` w/ crossing (**1.4x faster**)
  - `rewriteNetMirrorUrlValue`: `18,289 ns` → `292 ns` alone / `1,199 ns` w/ crossing (**15.3x faster**)

### Module 5: `shared/seoCore.mjs` → `rust/seo-core-rs`
- **Status:** **Gated (PASS), NOT swapped into hot path** (3.0x slower overall due to N-API string-crossing overhead on 39–407 ns helpers; Workers/browser kept on pure JS). Differential parity test in `tests/cinova.test.mjs`.
- **Gate (`rust-anything gate`):** **PASS** — `1,093/1,093` exact, `137` fresh + `250` perturbed held-out, `90/90` lines (100%), `fmt`, `clippy --all-targets -- -D warnings`, `cargo test --release` (`5/5` incl. `proptest`), **`cargo-deny` (0 advisories)**.
- **Benchmarks (`rust-anything bench`, Node `v22.23.4`, 8 cores):**
  - `escapeHtml`: `407 ns` → `36 ns` alone / `825 ns` w/ crossing (**2.0x slower**)
  - `parseTitlePath`: `127 ns` → `14 ns` alone / `375 ns` w/ crossing (**2.9x slower**)
  - `isKnownRoutePath`: `1,157 ns` → `69 ns` alone / `484 ns` w/ crossing (**2.4x faster**)
  - `getPathForTab`: `39 ns` → `30 ns` alone / `479 ns` w/ crossing (**12.3x slower**)
  - `getPathForTitle`: `92 ns` → `188 ns` alone / `673 ns` w/ crossing (**7.3x slower**)

---

## Follow-Up Step 3 — Final Summary, Binary Sizes & Risk Report

### Compiled Binary Sizes
| Artifact | Size | Status |
| --- | ---: | --- |
| `src/wasm/title-similarity/title_similarity_bg.wasm` | 103,842 B (~101 KB, gzip ~39 KB) | **Shipped live (lazy browser WASM)** |
| `rust/title-similarity-rs/title_similarity_rs.node` | 691,712 B | Gated PASS (3.4x scalar, 5.8x–23.0x batch) |
| `rust/app-update-policy-rs/app_update_policy_rs.node` | 655,872 B | Gated PASS (2.4x slower; JS kept live) |
| `rust/moviebox-core-rs/moviebox_core_rs.node` | 852,992 B | Gated PASS (**3.5x faster**; Workers pure JS kept live) |
| `rust/netmirror-url-rs/netmirror_url_rs.node` | 726,016 B | Gated PASS (**4.6x faster**; differential tested) |
| `rust/seo-core-rs/seo_core_rs.node` | 647,680 B | Gated PASS (3.0x slower; JS kept live) |
| `rust/episode-progression-rs/episode_progression_rs.node` | 465,408 B | **Skipped** (V8 `Date.parse` quirk + 3.0x slower) |

### Tools & Unverified Items (Honest Risk Report)
- **`cargo-audit 0.23.0` & `cargo-deny 0.22.3`:** Installed and verified 0 advisories across all gated crates (`app-update-policy-rs`, `moviebox-core-rs`, `netmirror-url-rs`, `seo-core-rs`).
- **Not available on this Windows stable toolchain:** `cargo-miri` (requires nightly; not available for `stable-x86_64-pc-windows-msvc`) and `cargo-fuzz` (Linux/macOS/nightly). Note: all handwritten `src/port.rs` files enforce `#![forbid(unsafe_code)]`; the 5 `unsafe` blocks reported by `gate` are generated `rust-anything` N-API wire-buffer helpers carrying `// SAFETY:` comments.
- **Unverified at runtime:** No live Cloudflare deploy was run (per user instruction). Browser lazy WASM loading should be manually smoke-tested on a local dev server (`npm run dev` -> Search page typo fallback) before deploying.
- **Still in JS:** All Group B (React UI, DOM utils, Firebase SDK, configs, Android Kotlin shell) and all Group C (`apiHandlers.mjs`, `firebaseAuthVerifier.mjs`, `worker/index.mjs`, `server/index.mjs`, `relay/server.mjs`, `sponsoredSlides.js`), plus `convertSrtToVtt`, `rewriteNetMirrorHtml`/`Css`/`Js`, and `episodeProgression.js`.
- **Skipped scratch files pending cleanup permission:** `rust/episode-progression-rs/` and `src/utils/episodeProgressionCore.js`.
