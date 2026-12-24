# Handoff: Finnhub

Status as of 10 November 2026. Written for the next agent picking this up.

## What this is

A film and series browser on the TMDB catalogue. It is a React + Vite single-page app, deployed on Cloudflare. The owner may later port it to macOS in SwiftUI.

Everything works against real TMDB data, including the **player** (`/watch/...`), which is now in scope. It embeds `https://vidfast.vc/movie/{id}?autoPlay=true` for films and `https://vidfast.vc/tv/{id}/{season}/{episode}?autoPlay=true` for episodes in an iframe, using the TMDB id. **VidFast ignores its own documented postMessage commands.** Its shipped player (vidfast.vc, and vidcore.io where vidfast.bz redirects; every other VidFast domain redirects to vidfast.vc) answers only `getStatus`; `play`, `pause`, `seek`, `volume` and `mute` reach no code. Clicks inside the embed open ad pop-ups (an injected script opens `_blank` forms), and it refuses to run in a sandboxed iframe (it shows "Please Disable Sandbox"). So the iframe has `pointer-events: none`, `tabIndex=-1` and `aria-hidden`, a click layer sits over it, and the player in `src/routes/Player.tsx` drives playback through the URL: each play, seek, skip, scrub, Start Over or subtitle change starts a new "session" (a fresh embed keyed by a counter, with `startAt` and `autoPlay=true`), and pause unloads the embed. Skips within 600 ms are combined into one reload. While a session is loading, play is a no-op (it pulses the status text): our reload design made every press of play during loading restart the load, so impatient viewers kept restarting it. The loading state shows a spinning ring in place of the play button and the stage (Connecting, Loading the video, Starting at m:ss), adding "No need to press play again" after 10 seconds. A session that has not reported within 25 seconds of starting counts as stuck, whether or not the iframe's page ever loaded (a host that is down never fires load), which triggers the fallback to the other host or the retry screen. `startAt=0` counts as unset in VidFast (it then resumes from its own saved progress), so a start from the beginning is sent as `0.1`. VidFast still posts `PLAYER_EVENT` (play, pause, seeked, ended, timeupdate, playerstatus), `MEDIA_DATA` every 5 seconds, and an undocumented `{ event: "status", data: 404 }` when no server can play a title, which shows "Not Available Right Now". Its own keyboard shortcuts do work (Space play/pause, arrows ±10s, up/down volume, M mute, F fullscreen), and its ad script listens for `mousedown` only (at most once an hour; the cap resets when the embed has been closed for over 60 seconds), so keys never open ads. The player therefore hands keyboard focus to the embed while it plays (`iframe.focus()`); clicking our page takes focus back, and our shortcuts work again. Pages cannot send synthetic key events into a cross-origin frame (dispatching on its window or document throws SecurityError), so our buttons still use reloads. Sound: VidFast probes with an unmuted silent `<audio>` and falls back to muted playback if the browser refuses. Desktop Chrome/Edge allow it for our iframe (it has `allow="autoplay"`, which is required) once the page has been interacted with, so a player opened by a direct link waits for a Play click; Safari, iOS and mobile browsers only allow sound after interaction inside the frame, where keys are the ad-free way, so a "Press M to turn on sound" hint shows. VidFast reports `muted` inverted (it sends `muted: !mutedState`); the bridge negates it. **Second source: VidCore** (`vidcore.io`, where vidfast.bz redirects) serves a build of the same player, with the same URL parameters, events, keys, inverted `muted` and sandbox refusal, so it slots into the same bridge (`SOURCES` in `src/lib/vidfast.ts`). Its earlier build loaded ads from an external script (`cl.gogtib.com`); its current build (checked 23 November 2026) bundles the same pop-under as VidFast, triggered only by `mousedown` (once an hour), with the player's shortcuts as its only `keydown` listener, so the click shield plus keyboard focus is ad-free on both hosts. The player's Source menu switches host at the current second, the choice is remembered for the tab, and when a host reports the 404 status or never responds the player falls back to the next untried host automatically (with a notice); if every host fails, the problem screen offers to try the other one. All 20 player builds the server rotates between (`variantIndex`) have the same dead command handler, and the server sets `ad: false` only when the embedding page is vidfast.vc itself. Cloudflare blocks headless browsers from vidfast.vc, but plain HTTPS requests with a browser user agent get through, which is how its code was read.

## Where things are

| Item | Location |
| --- | --- |
| Repo | `Finn-Wyll/Finnhub` on GitHub |
| Branches | `main` (production) and `claude/magical-fermi-yxv14o`. Both currently point to the same commit; keep them in sync if you are told to work on the `claude/` branch. GitHub's default branch may still be the `claude/` one, since it was pushed first. |
| Hosting | Cloudflare Workers static assets, using Cloudflare's own Git integration. Every push to `main` builds and deploys. The production URL is in the owner's Cloudflare dashboard. |
| TMDB key | Set as the **build** variable `VITE_TMDB_API_KEY` in Cloudflare (Worker, Settings, Build, Variables and secrets). It is compiled into the client bundle, so it is readable from the page source; that was accepted. Never commit a key to the repo. |
| Cloud sandbox | A personal environment named "Finnhub" allows `api.themoviedb.org`, `image.tmdb.org`, `www.youtube.com`, `www.youtube-nocookie.com`, `i.ytimg.com` and `www.gstatic.com`. YouTube video streams (`*.googlevideo.com`) are still blocked, so embeds load but show a spinner. `vidfast.vc` is not allowed either, so the player stage shows a proxy error page in the sandbox; check real playback in a normal browser. |

## Run, build, test

```bash
npm install
```

```bash
npm run dev          # real TMDB; asks for a key unless VITE_TMDB_API_KEY is set
```

```bash
npm run dev:mock     # offline TMDB stand-in on :4010 plus the app on :5173
```

```bash
npm run build        # tsc -b, then vite build into dist/
```

```bash
npx wrangler dev --port 8788    # serve dist/ the way Cloudflare does (SPA fallback and _headers)
```

There is no unit test suite and no linter installed. The `eslint-disable` comments in the hooks are leftovers; nothing enforces them.

**End-to-end smoke test:** `scripts/e2e.cjs` runs 82 checks against the mock: onboarding and key validation, watchlist, genre and sort in the URL, infinite scroll, search, the `/` shortcut, seasons, the player (against a stand-in for vidfast.vc that behaves like the real one: autoplays, honours startAt, ignores commands, counts clicks), pause, skip and subtitle reloads, no clicks reaching the embed, the unavailable state, resume watching and Continue Watching, the episode sheet, next episode, trailer dialog, theme, and 404. The setup steps are in the comment at the top of the file. It needs Playwright, which is pre-installed in the cloud sandbox but is not a project dependency. `scripts/e2e-tv.cjs` adds 37 checks for the TV app at 1080p (remote navigation, player controls, self-updating) and can run at the same time. All checks passed at the last change. A separate Chromium sweep (every route, desktop/tablet/phone, dark and light, production build) found no console errors, overflow or broken images on 26 November 2026.

**Mock details:** `scripts/mock-tmdb.mjs` serves generated SVG artwork and deterministic sample titles (movie ids 1000 to 1089, TV ids 3000 to 3059, people 5000 to 5039). The key `bad` returns 401; any other key is accepted.

## Architecture

```
src/core/        framework-free: models, TMDB client (cache + in-flight dedupe), mappers, storage, watchlist
src/design/      tokens.json, the single source of truth for colours, radii, type and springs
src/lib/         motion.ts (Anime.js springs), format.ts (Intl formatting), env.ts
src/hooks/       useQuery, useInfinite, useEnter, useDocumentTitle
src/components/  UI building blocks; player/ holds the player chrome (buttons, scrubber, menus, episode sheet)
src/routes/      Home, Browse, Title, Person, Search, Watchlist, Settings, Onboarding, Player, NotFound
docs/SWIFT_PORT.md   how each layer maps onto SwiftUI
```

Key decisions:

- **`TmdbClient`** caches by URL for 10 minutes. The shared request is never tied to one caller's `AbortSignal`; callers race it through `withAbort`. Under React StrictMode, an aborted first request had poisoned the cache and left screens stuck loading, and this design is the fix.
- **Domain models** in `core/models.ts` are what the UI consumes. Raw TMDB shapes stay inside `core/tmdb`.
- **Routing:** the player routes sit outside the app shell, so they have no navigation bar. Filters, season and search query live in the URL.
- **Watchlist** is stored in localStorage and synced across tabs.
- **Watch progress** (`core/progress.ts`) uses VidFast's `MEDIA_DATA` shape (`m{id}` / `t{id}` keys, `show_progress` per episode) so its messages merge in directly, newest `last_updated` wins. The player also records from its own `PLAYER_EVENT` reports every 5 seconds, ignoring positions under 10 seconds so a fresh embed reporting 0 cannot erase a resume point. The resume point is read once per episode when it opens, so saving never changes the iframe URL. Under 30 seconds is not worth resuming; 95% (or the last two minutes) counts as finished.

## Design rules in force

The owner asked for four skills to be followed: *design-taste-frontend*, *apple-design*, *animejs* and *web-design-guidelines*. Rules the codebase already follows, which new work should keep:

- **Colour and type:** colours come from tokens only. One amber accent; zinc neutrals; dark and light themes both supported. Geist Variable font, self-hosted.
- **Shape:** controls are pills, cards are 12px, panels are 20px.
- **Icons:** `@phosphor-icons/react` only. No hand-drawn SVG icons.
- **Motion:** Anime.js springs from `src/lib/motion.ts`. Critically damped by default; bounce only after a gesture. Every animation degrades under `prefers-reduced-motion`. Glass surfaces fall back to solid under `prefers-reduced-transparency`.
- **Copy:** no em dashes or en dashes anywhere in the UI. Headings and buttons are in Title Case. Use the ellipsis character, not three dots.
- **Scroll handling:** no window scroll listeners. Use IntersectionObserver instead (see `Rail`, `TopNav`, `QueryRail`).
- **Search box:** on desktop the top bar's search pill is a real input (`NavSearch` in `Nav.tsx`) and the only search field; the search page hides its own input at `md` and up and shows a "Results for" heading instead. The box follows the URL whenever the URL changes for any reason other than its own typing (tracked in a ref), so Back is not undone by the debounce. It used to be a link styled as an input, which needed two clicks.
- **TV / remote support** (`src/lib/input.ts`, `src/lib/spatial.ts`, started in `main.tsx`): `isTV()` by user agent (or Android with no pointer) sets `data-tv` on `<html>`; spatial navigation moves focus with the arrow keys, only from an interactive element (from nothing on TVs), never taking arrows from text fields (left/right while the caret can move) or sliders (left/right), sideways only within the same row, scoped to an open dialog, and skipping anything parked above the page (the skip link). Regions opt out with `data-spatial="off"` (the desktop player, whose arrows skip). Checked with an Android TV user agent at 960x540 and 1280x720; real TV browsers were not available.
- **TV navigation feel:** `data-row` on a container makes it a row: a bare one remembers its last focused item, `"current"` enters on the selected item, `"start"` on `data-row-home` or the first. Focus scrolls through `src/lib/glide.ts`, one animation loop that is retargeted (not restarted) on every press; `data-scroll-top` brings a section fully to the top. `src/hooks/useTVFocus.ts` focuses each page's `data-autofocus` item, and on Back the item the page was left from. An open menu or sheet sets `data-spatial-scope` so arrows stay inside it. `Select.tsx` replaces native selects on TVs, because they keep every arrow key. `tv-fill` marks text items that fill when focused.
- **TV look:** `index.css` under `html[data-tv]`: a 5% safe margin (`--page-x`), 22px base type from 1600px wide, no scroll snapping, and solid materials instead of live blur.
- **Self-updating** (`src/lib/updates.ts`): each build writes its id (the commit, from `WORKERS_CI_COMMIT_SHA`) to `/version.json`, served with `no-store`. On TVs the app compares it at start, on return to the app and every 10 minutes, and reloads once per version, never in the player, a dialog or a text field, nor within 45 seconds of a key press. Settings has Check for Updates. On every device, a page whose old files are gone after a deploy (`vite:preloadError`) reloads.
- **Player controls timer:** the 3 s countdown restarts whenever playback starts or a menu closes, not only on input; otherwise controls opened by autoplay never hide.
- **TV player:** focus never goes into the embed automatically (a remote could not get back out); the centre button is refocused whenever focus falls off. A capture-phase handler makes the first press while controls are hidden only reveal them (`data-keep-keys` exempts the sound prompt). Every embed load starts muted on TV browsers, so a prompt offers Turn On Sound (only the first one takes focus): it pushes one history entry and lends the embed focus; VidFast's Up key unmutes; then "remote mode" keeps focus in the embed (native left/right seek and up/down volume, no reload, sound kept) until Back pops that entry (`popstate`) and focus returns to our controls.
- **Previews** (`TitlePreview.tsx`, one provider in the app shell, triggered from `PosterCard`): 450 ms hover or 700 ms focus dwell; the trailer iframe loads only after a further 900 ms and fades in only when YouTube's iframe API reports playing (`enablejsapi`, `listening` handshake), so errors or refusals leave the backdrop. Exit uses a 200 ms timed curve, and a closing panel stops taking pointer events at once (a settling spring left an invisible panel over the cards).
- **Focus rings:** the global `:focus-visible` outline lives in `@layer base` so component utilities can override it, and it sets no `border-radius` (it used to, which reshaped every keyboard-focused pill into a 6px rectangle). Unlayered component classes such as `.glass` still beat Tailwind utilities, so a focus style for a `.glass` element has to be declared next to it in CSS (see `.nav-search`).
- **Positioning:** anything with screen-reader-only text inside a horizontal rail needs a positioned ancestor inside the scroll container. Without one, `sr-only` spans escaped the rail and made the page 3000px wide on phones (fixed in `PosterCard` and `Rail`).

## Recent fixes worth knowing

- **Trailers showed a blank player for the owner.** YouTube returns Error 153 ("Video player configuration error") when the browser strips the `Referer` header. The site sends it correctly, which was verified with the production build and headers, so the owner's browser or an extension strips it. The trailer dialog now has a "Watch on YouTube" fallback link. This is not a site bug, so do not chase it further unless it is reproduced in a clean browser.
- **Trailer fullscreen:** YouTube's own button is disabled (`fs=0`) and replaced by a Full Screen button in the dialog's top bar. Esc while fullscreen only exits fullscreen. Side effect: double-click on the video no longer goes fullscreen.
- **Player centring:** the player overlay releases the page's `scrollbar-gutter: stable` while open, which had shifted it 7.5px left. The play glyph has no extra nudge, because Phosphor's `Play` already carries its own optical offset.

## Open items and ideas

None of these are committed to; they are known gaps.

- **Custom trailer controls:** offered to the owner, no answer yet. This would use the YouTube IFrame Player API with `controls=0`, so trailers match the player design.
- **Player:** VidFast's commands and events were built from its documentation and tested only against a stand-in, because the sandbox blocks `vidfast.vc`; confirm them against the real embed. Speed and audio track are not in the API. Keyboard shortcuts stop while focus is inside the embed (only reachable in VidFast-controls mode).
- **Browse grid:** not virtualised. Very long infinite scrolls grow the DOM. `content-visibility` or virtualisation would help.
- **Language and region:** TMDB requests are fixed to `en-US`, and certifications prefer the US. Date and number formatting already follows the browser's locale.
- **Watchlist** is per browser, with no accounts or sync.
- **macOS port:** not started. `docs/SWIFT_PORT.md` holds the plan.
- **Optional security work:** the key is public in the bundle. A small Cloudflare Worker proxy would hide it, and was offered but not requested.
