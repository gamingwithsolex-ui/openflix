# CINOVA Interaction Engine — Phase 0: Apple Motion Study

**Date:** 2026-12-23  
**Phase:** 0 (Study only — no code modified; approved with `snappy` bounce updated to `0` — bounce only on momentum drag/flick)

## Sources Consulted & Access Method

Every source below was fetched directly from `developer.apple.com` on 2026-12-23:

| Source | URL | How Loaded |
| :--- | :--- | :--- |
| **Apple HIG: Motion** | https://developer.apple.com/design/human-interface-guidelines/motion | Official DocC JSON (`/tutorials/data/design/human-interface-guidelines/motion.json`, 31 KB; HTML shell is JS-rendered) |
| **Apple HIG: Gestures** | https://developer.apple.com/design/human-interface-guidelines/gestures | Official DocC JSON (`/tutorials/data/design/human-interface-guidelines/gestures.json`, 69.8 KB) |
| **Apple HIG: Feedback** | https://developer.apple.com/design/human-interface-guidelines/feedback | Official DocC JSON (`/tutorials/data/design/human-interface-guidelines/feedback.json`, 19.5 KB) |
| **Apple HIG: Loading** | https://developer.apple.com/design/human-interface-guidelines/loading | Official DocC JSON (`/tutorials/data/design/human-interface-guidelines/loading.json`, 16.4 KB) |
| **Apple HIG: Playing haptics** | https://developer.apple.com/design/human-interface-guidelines/playing-haptics | Official DocC JSON (`/tutorials/data/design/human-interface-guidelines/playing-haptics.json`, 51.5 KB) |
| **WWDC 2018 — Session 803: Designing Fluid Interfaces** | https://developer.apple.com/videos/play/wwdc2018/803/ | Official page HTML + full timed transcript (2,120 segments) |
| **WWDC 2023 — Session 10158: Animate with springs** | https://developer.apple.com/videos/play/wwdc2023/10158/ | Official page HTML + full timed transcript (406 segments) |

> **Verification note:** Video slides and code overlays are not included in the HTML transcripts. Where a specific numeric constant or equation appears on a slide (such as `0.998` deceleration rate or the `duration`/`bounce` → `stiffness`/`damping` formulas) or in a SwiftUI preset name (`.smooth`/`.snappy`/`.bouncy`), it is explicitly labeled as **slide/API reference (not spoken verbatim in transcript)**.

---

## Core Principles

### 1. Respond on press, not only after release
- **What Apple says:** Perceived latency makes an interface feel disconnected, like it is no longer an extension of you. Apple urges checking every interaction — not just swipes, but taps, presses, and timers that quietly creep in — and delivering immediate feedback as soon as a gesture or press begins so the UI feels alive and responsive.
- **Source:** WWDC 2018 Session 803 (`06:00–07:00`, transcript `[360s–420s]`); HIG Gestures (*Best practices*: respond as immediately as possible and give feedback that previews the result); WWDC 2018 Session 803 (`16:38`, `[998s]`: taps too must respond satisfyingly to show the interface understood you).
- **Where it applies in CINOVA:**
  - All buttons, links, filter pills, nav items, player controls, and card taps (press scale on `pointerdown` within `100ms`, not waiting for `click`).
  - Watchlist button (immediate press + pending state).
  - Search input open (focus immediately inside the user gesture handler, especially on iOS).
  - Cancel press state if the pointer leaves or scroll starts.
- **How to verify:**
  - Record interaction timing in Chrome DevTools Performance panel (or Playwright `pointerdown` timestamp vs computed `transform` frame) confirming visual change begins in `<= 100ms`.
  - Test touch drag starting on a `MovieCard` to confirm scroll cancels the press state cleanly without firing a false press/open.

---

### 2. Motion can be interrupted and reversed from its current position
- **What Apple says:** Timed animations lock the user out in a linear "call and response" loop until frames finish playing. Fluid interfaces instead use continuous dynamic behaviors so human thought and gesture happen in parallel: you can interrupt, reverse, or redirect a motion mid-flight, and the spring seamlessly inherits its current velocity toward the new target without jumping or stalling.
- **Source:** WWDC 2018 Session 803 (`07:02–11:41`, `[422s–701s]`; `23:50–25:10`, `[1430s–1510s]`); WWDC 2023 Session 10158 (`02:14–06:10`, `[134s–370s]`; `14:36–15:10`, `[876s–910s]`: retargeting preserves velocity); HIG Motion (*Providing feedback*: never make people wait for an animation to complete before acting).
- **Where it applies in CINOVA:**
  - Overlays and drawers (`MovieDetailsModal`, `AuthModal`, `AccountSecurityModal`, `PersonDetailsModal`, mobile drawer): reopening mid-exit reverses smoothly with no stuck backdrop or lost scroll lock.
  - Route transitions (`App.jsx` tab/route switches): browser Back/Forward always wins immediately without waiting for exit animation.
  - Sliding indicators (`Navbar` active pill, `MovieDetailsModal` season tabs): clicking a different tab mid-transition redirects cleanly.
  - Bottom sheet drag: grabbing the sheet while it is springing back or dismissing interrupts and tracks the finger again.
- **How to verify:**
  - Automated/browser test opening and closing each overlay 10× rapidly: confirm no stuck backdrop, scroll lock, or lost focus.
  - Click tab A → immediately tab B → browser Back mid-transition: confirm final active route and DOM match URL state.

---

### 3. Things leave the way they came in
- **What Apple says:** Objects should move along symmetric, spatially consistent paths between resting states (e.g., a view revealed by sliding down from the top should dismiss back upward; a pushed screen coming from the right returns to the right). Mismatched enter/exit directions feel like you are sending the item somewhere unrelated and disorient the user.
- **Source:** WWDC 2018 Session 803 (`12:20–13:20`, `[740s–800s]`, *spatial consistency*); HIG Motion (*Providing feedback*: follow realistic paths matching how a view was revealed).
- **Where it applies in CINOVA:**
  - Mobile drawer enters from its edge and exits back to that same edge.
  - Mobile bottom sheet slides up from bottom and dismisses downward.
  - Desktop modals scale `0.96 -> 1` with `12px` upward offset on enter, and reverse (`1 -> 0.96` + `12px` downward) on exit (`200ms`).
  - Context/player menus (`Volume`, `Settings`) enter/exit with `4px` offset from their trigger edge.
- **How to verify:**
  - Frame-by-frame capture or CSS inspection confirming exit transform reverses the enter transform axis and sign for modals, sheets, mobile drawer, and player menus.

---

### 4. Gestures track the finger 1:1 and keep release velocity
- **What Apple says:** During continuous manipulation (drag/swipe), content must stay locked 1:1 to the finger or pointer; breaking 1:1 tracking signals a boundary (rubber-banding). When the gesture ends, passing the gesture's velocity into a spring prevents a jarring stop, and projecting the resting position using familiar scroll deceleration picks the endpoint the user intended with a lightweight flick.
- **Source:** WWDC 2018 Session 803 (`15:05–17:15`, `[905s–1035s]` lightness/amplification & rubber-banding; `44:50–47:35`, `[2690s–2855s]` FaceTime PiP projection with `UIScrollView.DecelerationRate`; `52:45–53:35`, `[3165s–3215s]` 1:1 tracking); WWDC 2023 Session 10158 (`04:38–06:10`, `[278s–370s]`; `14:05–14:36`, `[845s–876s]`).
- **Slide/API note (not spoken verbatim in transcript):** The exact projection constant `0.998` (`UIScrollView.DecelerationRate.normal` = `0.998` per ms) and formula `end = y + (v / 1000) * 0.998 / (1 - 0.998)` come from the WWDC 2018/803 slide/API and the CINOVA spec.
- **Where it applies in CINOVA:**
  - Mobile details bottom sheet (`MovieDetailsModal`): 1:1 vertical drag from handle or when scrolled to top; dismiss when projected endpoint exceeds 50% of sheet height, otherwise spring back.
  - Video player seek bar (`VideoPlayer.jsx`): thumb tracks finger/pointer with zero easing while scrubbing.
  - Standard touch interactions keep alternative button controls (Close button, Play/Pause, etc.) per HIG Gestures (*Best practices*: always offer more than one way to interact).
- **How to verify:**
  - Unit test the projection math with slow drag, fast downward flick, and upward cancel flick.
  - Browser pointer-drag test confirming seek thumb and bottom sheet follow pointer delta 1:1 with no transition lag during active drag.

---

### 5. Feedback is brief, precise and honest
- **What Apple says:** Feedback should be lightweight, brief, and precisely tied to the action that triggered it. Match interruption level to importance (passive inline status for routine updates; alerts only for critical/actionable issues). Confirm significant completions honestly, explain *why* an action cannot succeed, and show placeholders/progress honestly while loading instead of blank screens or premature success.
- **Source:** HIG Motion (*Providing feedback*: brevity and precision); HIG Feedback (*Best practices*: status near item, match interruption level, confirm significant tasks, explain failures); HIG Loading (*Best practices* & *Showing progress*: show something quickly, determinate vs indeterminate indicators); WWDC 2023 Session 10158 (`16:35–17:10`, `[995s–1030s]`: settling duration vs perceptual duration — don't stall UI changes on invisible spring tails).
- **Where it applies in CINOVA:**
  - Watchlist toggle: never mark confirmed before async/sync succeeds (or verify optimistic rollback if already optimistic); show brief toast + restore state + Retry on failure.
  - Buttons with async actions: fixed width, label cross-fades to spinner, `aria-busy`, block duplicate submits.
  - Search: loading spinner only after `200ms` delay; distinct `idle`, `loading`, `results`, `no results`, `error`, and `offline` states.
  - Video player: distinct real-event states (`initial load`, `buffering` after `300ms`, `seeking`, `switching`, `error` with Retry/Back); fullscreen follows `fullscreenchange` event rather than assuming success.
  - Single toast at a time (merged if repeated), announced via `aria-live`.
- **How to verify:**
  - Simulate slow network / failed requests / offline mode: confirm no premature success state, error stays visible until dismissed/resolved, Retry recovers cleanly.
  - Verify player fullscreen icon reflects `document.fullscreenElement` changes.

---

### 6. Frequent actions get the least motion
- **What Apple says:** Devices are tools — avoid putting unnecessary motion in the way of routine, repeated interactions. Avoid making users watch ornamental animation every time they perform a frequent task.
- **Source:** HIG Motion (*Providing feedback*: avoid adding motion to UI interactions that occur frequently); WWDC 2018 Session 803 (`35:30–36:30`, `[2130s–2190s]`: start simple, tools must stay out of the way).
- **Where it applies in CINOVA:**
  - No staggered entrance animations on home rows on every visit.
  - No per-letter or per-result stagger in Search.
  - Typing in Search is never delayed by animation.
  - Player controls use quick `150ms` fade in / `300ms` fade out; frequent micro-actions (mute/play/pause/fullscreen icons) use `150ms` cross-fade.
  - Hero text does not fly in; artwork simply cross-fades once loaded.
- **How to verify:**
  - Navigate Home → Movies → Home and type rapidly in Search: confirm zero staggered row/result animations and immediate input rendering.

---

### 7. Motion is never the only signal
- **What Apple says:** Make motion optional and never rely on it as the sole channel for important information. Support accessibility preferences (such as Reduced Motion) and reinforce feedback across multiple modalities (text, color/contrast, icons, sound, and optional haptics) so everyone can perceive state changes clearly.
- **Source:** HIG Motion (*Best practices*: make motion optional, don't rely solely on motion); HIG Feedback (*Best practices*: accessible feedback using multiple cues); HIG Gestures (*Best practices*: clearly distinguish unavailable states and provide keyboard/button alternatives); HIG Playing haptics (*Best practices*: optional, complementary to visual feedback).
- **Where it applies in CINOVA:**
  - `@media (prefers-reduced-motion: reduce)`: disable movement, scale, parallax, and autoplaying previews; use opacity transitions `<= 150ms`; preserve understandable spinners/progress.
  - Clear focus-visible ring never hidden by hover/press/selected states.
  - Disabled controls visually distinct and beat hover/press.
  - Watchlist, errors, loading, and playback states always include readable text/icon/ARIA semantics (`aria-live`, `aria-busy`, labels), not animation alone.
  - Optional `navigator.vibrate(10)` helper (feature-detected, Android/supported browsers only; no-op on iOS).
- **How to verify:**
  - Enable `prefers-reduced-motion: reduce` in DevTools/Playwright: verify zero `translate`/`scale` motion transitions and `<= 150ms` opacity changes across all views.
  - Full keyboard-only pass (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, arrow keys) confirming focus rings remain visible and all actions remain reachable.

---

### 8. Bounce only when a gesture carried momentum
- **What Apple says:** A spring does not need to bounce — start with 100% damping (`bounce = 0`, critically damped / "smooth") for calm, purposeful motion. Reserve overshoot/bounce for gestures that carried momentum (so stopping doesn't feel abrupt/broken) or brief playful/tactile hints. Caution against bounce above ~0.4 as it feels exaggerated for UI elements.
- **Source:** WWDC 2018 Session 803 (`35:30–38:15`, `[2130s–2295s]`: Music minibar tap has no momentum → no bounce, while a flicked gesture rewards momentum with overshoot; Flashlight tap hints tactilely); WWDC 2023 Session 10158 (`06:28–06:55`, `[388s–415s]`; `10:22–10:55`, `[622s–655s]`: bouncy/smooth/flattened; `20:50–21:35`, `[1250s–1295s]`: `bounce: 0` = smooth, `~0.15` = brisk tail without feeling overly bouncy, `>0.4` = exaggerated).
- **Slide/API note (not spoken verbatim in transcript):** The spring parameter conversion formulas (`mass = 1`, `stiffness = (2π / duration)^2`, `damping = 4π * (1 - bounce) / duration`) and preset names (`.smooth`, `.snappy`, `.bouncy`) come from WWDC 2023/10158 slides/SwiftUI API reference.
- **Approved CINOVA decision (Phase 0 review):** **`snappy` bounce is set to `0`** (critically damped, zero overshoot) for all discrete taps, toggles, watchlist icon changes, and button releases. Bounce (`> 0`) is reserved **only** when a drag or flick gesture carried real momentum.
- **Where it applies in CINOVA:**
  - `snappy` (`0.25s / 0` bounce): discrete toggles, watchlist plus→check morph, button release (fast, critically damped, zero overshoot).
  - `smooth` (`0.35s / 0` bounce): modals, menus, panels (no momentum, calm settle).
  - `sheet` (`0.45s / 0` bounce): drawers, mobile bottom sheets (clean settle without jitter).
  - Momentum-driven drag/flick release only (e.g., bottom sheet flick): bounce permitted solely when release velocity carries momentum.
  - Progress bars and spinners use `linear` timing only.
- **How to verify:**
  - Inspect generated `linear()` spring curves: confirm `snappy`, `smooth`, and `sheet` never exceed `1.0` (zero overshoot) on non-momentum transitions.
  - Check settling duration calculation exceeds perceptual duration without blocking input.

---

## Secondary Apple Guidance Mapped to CINOVA

| Guideline | Key Takeaway | CINOVA Spec Link |
| :--- | :--- | :--- |
| **HIG Loading** | Avoid blank screens; match placeholder/skeleton layout to loaded content; let users interact while loading; use determinate progress when duration is known, indeterminate when unknown. | Phase 3.C (image skeletons + `200ms` fade), Phase 3.E (search `200ms` delayed spinner + keep old results dimmed), Phase 3.H (skeletons match final layout). |
| **HIG Playing haptics** | Match haptic sharpness/intensity to discrete events; stay consistent and optional; avoid continuous/frequent buzzing; never disrupt other device UX. | Phase 3.I (single `navigator.vibrate(10)` helper, only on confirmed watchlist change & sheet dismiss; no hacks on iOS). |
| **HIG Gestures (Touch & Desktop)** | Keep tap targets generous even when visual icons are small; don't conflict with OS edge gestures; support keyboard/pointer equivalents for every touch gesture. | Phase 3.A (`>= 44×44` CSS px hit areas), Phase 3.G (`44px` seek bar touch target), Phase 3.D (Close button + Escape alongside sheet drag). |
| **HIG Motion (visionOS note, transferable to large web surfaces)** | Moving large/high-contrast surfaces can cause discomfort; fades can replace long-distance travel when movement conveys no meaning. | Phase 3.B (route cross-fade + small `8px` rise), Phase 3.C (no hero fly-in), Phase 3.J (reduced-motion opacity fallback). |
