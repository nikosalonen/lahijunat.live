# Departure Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the train cards into a phone-first departure board, and give every station page a board of its own.

**Architecture:** The logic inside `TrainCard` moves into hooks. A pure function turns a train into a flat row model, one `BoardRow` component draws it, and two boards (`RouteBoard`, `StationBoard`) share it. Both boards load data through one `useLiveTrains` hook, which also knows when the last refresh failed.

**Tech Stack:** Astro 7, Preact, TypeScript, Tailwind 4 with daisyUI, Vitest (jsdom), Workbox `generateSW`.

**Spec:** `docs/superpowers/specs/2026-12-22-departure-board-design.md`, with the mockup `2026-12-22-departure-board-mockup.html` beside it. Read both first. The mockup's CSS holds the exact sizes, gaps and column widths.

## Global Constraints

- Three stacked branches from up-to-date `main`: `feat/board-1-hooks` (Tasks 1–2), `feat/board-2-route` (Tasks 3–8), `feat/board-3-station` (Tasks 9–11). Pushing and opening pull requests needs the owner's yes; use the `github-stacked-prs` skill then.
- Biome: tabs, double quotes. Conventional commits. **No `Co-Authored-By` trailer.** Stage files by name; never add `sub.json` or `.claude/`.
- Before each commit, `pnpm run lint:check`, `pnpm run typecheck` and `pnpm run test` all pass. They don't depend on each other, so start them together in one call. `lint:check` has one old warning about `.station-option` in `global.css`; leave it.
- Colours, dark / light. Add them to `@theme` in `global.css` with the light value and override them under `.dark`:

| Token | Dark | Light |
|---|---|---|
| `--color-board` | `#0b1220` | `#ffffff` |
| `--color-board-ink` | `#ffffff` | `#111827` |
| `--color-board-dim` | `#a9b4c9` | `#5b6474` |
| `--color-board-line` | `#26314a` | `#dfe3ea` |
| `--color-board-open` | `#141d30` | `#f4f5f8` |
| `--color-board-warn` | `#ffd34d` | `#8a5a00` |
| `--color-board-on-warn` | `#0b1220` | `#ffffff` |
| `--color-board-bad` | `#ff8f8f` | `#b42318` |
| `--color-board-fav` | `#2a1830` | `#f6eef8` |
| `--color-board-fav-bar` | `#b388ff` | `#8c4799` |

- Purple is `bg-primary` (`#8c4799`) with white text. Never purple text on the dark board.
- Every control has a tap area of at least 44 × 44 px. No sideways scrolling from 320 px up. Station names wrap and are never cut off.
- New texts go in all three languages in `translations.ts`. Times go through `formatTime`; station names through `getLocalizedStationName`.

## Review Focus

1. **The app wakes after an hour in the background.** Trains that left meanwhile must disappear at once, before the refresh finishes. Test in Task 3 (`marks a train departed from the clock alone`) and Task 7 (`hides long-gone trains before the refresh returns`).
2. **A ring line train leaves Pasila twice.** Two rows with different destinations, and no row for the departure that already happened. Tests in Task 9.
3. **The station feed is cut at 30 trains.** A ring train's second departure can be later than trains the feed left out, which would hide a gap. Rows after the last complete point are dropped. Test in Task 9 (`drops rows past the end of a full feed`).
4. **Signal lost with the app open.** Old trains stay, the warning line shows, and it goes away on the next good refresh. Tests in Tasks 5 and 7.
5. **A track that changes twice.** 1 → 4 → 2 must read "1 → 2", and going back to 1 clears the mark. Test in Task 4.

---

## Branch 1: `feat/board-1-hooks` (nothing changes on screen)

### Task 1: Data hooks out of `TrainCard`

**Files:**
- Create: `src/hooks/useTrainFavorite.ts`, `src/hooks/useTrackChange.ts`, `src/hooks/useAnnouncementArrival.ts`
- Modify: `src/components/TrainCard.tsx:378-763`
- Test: `src/hooks/__tests__/useTrainFavorite.test.ts`, `src/hooks/__tests__/useAnnouncementArrival.test.ts`

**Interfaces, produced:**

```ts
interface JourneyArgs { train: Train; stationCode: string; destinationCode: string }

useTrainFavorite(args: JourneyArgs & { now: Date; fromName?: string; toName?: string }):
	{ isFavorite: boolean; toggleFavorite: () => void }
useTrackChange(args: JourneyArgs & { isFavorite: boolean }):
	{ changed: boolean; changedSide: "departure" | "arrival" | null }
useAnnouncementArrival(args: { train: Train; stationCode: string; messages?: ActiveMessage[]; isFavorite: boolean }):
	{ justArrived: boolean }
```

`useTrackChange` owns the "track changed" toast, `useAnnouncementArrival` the "new announcement" toast.

- [ ] **Step 1:** Commit the spec, mockup and this plan: `docs: add departure board design and plan`.
- [ ] **Step 2: Write failing hook tests** with `renderHook`, moving the mocks from `TrainCard.test.tsx:17-107`:
  - `useTrainFavorite`: `toggleFavorite saves the favorite and registers the alert target`, `still saves when buildAlertTarget throws`, `toggling off unsubscribes with the saved target`, `reverts isFavorite when saving fails`, `drops an expired favorite`. The first four carry the assertions of `TrainCard.test.tsx:684-786`; the last those of `:270-314`.
  - `useAnnouncementArrival`: `toasts a new announcement on a favorite`, `no toast for other trains`, `justArrived turns false after 2000 ms`, with the assertions of `:407-467`.
- [ ] **Step 3:** Run `pnpm exec vitest run src/hooks`. Expected: FAIL, modules not found.
- [ ] **Step 4:** Move the code into the hooks unchanged and call them from `TrainCard`.
- [ ] **Step 5:** Run `pnpm run test`. Expected: PASS, with `TrainCard.test.tsx` and its snapshots **unedited**.
- [ ] **Step 6:** Commit `refactor: move favorite, track and announcement logic into hooks`.

### Task 2: Gesture and fade hooks out of `TrainCard`

**Files:**
- Create: `src/hooks/useSwipeAction.ts`, `src/hooks/useDepartureFade.ts`
- Modify: `src/components/TrainCard.tsx:187-203, 306-376, 765-857`
- Test: `src/hooks/__tests__/useSwipeAction.test.ts`, `src/hooks/__tests__/useDepartureFade.test.ts`

**Interfaces, produced:**

```ts
useSwipeAction(onSwipe: () => void): {
	offset: number;            // already multiplied by SWIPE_RESISTANCE
	direction: "left" | "right" | null;   // set once the finger moved more than 20 px
	isSettling: boolean;
	handlers: { onTouchStart; onTouchMove; onTouchEnd; onTouchCancel };
}
useDepartureFade(args: { departed: boolean; onDepart?: () => void; onReappear?: () => void }): {
	hasDeparted: boolean; isFading: boolean;
	onTransitionEnd: (e: TransitionEvent) => void;
}
```

- [ ] **Step 1: Write failing tests.** Swipe: `60 px sideways calls onSwipe once`, `59 px does not`, `a vertical drag never starts a swipe`, `touchcancel does not call onSwipe`. Fade (fake timers): `starts fading 2000 ms after departing`, `calls onDepart after 3200 ms when no transitionend comes`, `calls onReappear and stops fading when departed turns false`.
- [ ] **Step 2:** Run `pnpm exec vitest run src/hooks`. Expected: FAIL.
- [ ] **Step 3:** Move the code and call the hooks from `TrainCard`.
- [ ] **Step 4:** Run `pnpm run test`. Expected: PASS, `TrainCard.test.tsx` unedited.
- [ ] **Step 5:** Commit `refactor: move swipe and departure fade into hooks`.

---

## Branch 2: `feat/board-2-route`

### Task 3: The row model

**Files:**
- Create: `src/utils/boardRow.ts`
- Test: `src/utils/__tests__/boardRow.test.ts`

**Interfaces, produced:**

```ts
/** Only primitives, so two models can be compared field by field. */
export interface BoardRowModel {
	key: string;                    // `${trainNumber}-${scheduled departure ISO}`
	line: string;
	scheduledTime: string;          // ISO
	newTime: string | null;         // ISO live estimate, only when more than 1 minute late
	unknownDelay: boolean;
	arrivalTime: string | null;     // ISO; live when more than 1 minute late
	finalStop: string;              // station short code
	track: string;
	arrivalTrack: string | null;
	cancelled: boolean;
	departed: boolean;
	minutesLeft: number | null;     // 0..30, otherwise null
	leavingSoon: boolean;           // minutesLeft is 0..5
	durationMinutes: number | null;
	speed: DurationSpeedType;
}
export function getFinalStop(rows: TimeTableRow[]): string | null;
export function buildBoardRow(train: Train, stationCode: string, destinationCode: string | null, now: Date, routeDurations?: number[]): BoardRowModel | null;
export function isSameRow(a: BoardRowModel, b: BoardRowModel): boolean;
```

`getFinalStop` returns `"LEN"` if a row after the first has that code; otherwise the last `ARRIVAL` row with `commercialStop && trainStopping`. Reuse `getDepartureDate`, `calculateDuration` and `classifyDuration`. Speed uses scheduled times, as in `TrainCard.tsx:262-275`.

- [ ] **Step 1: Write failing tests**, with `now = 2026-12-22T09:00:00Z`:

```ts
expect(getFinalStop(rows("HKI", "TKL", "LEN", "MYR", "HKI"))).toBe("LEN");
expect(getFinalStop(rows("LEN", "MYR", "HKI"))).toBe("HKI");
expect(getFinalStop(rows("HKI", "KE", "RI"))).toBe("RI");
```

  Then: `ignores a last stop without passengers`; `minutesLeft` is 2 at 09:02:59, 0 at 09:00:30, 30 at 09:30:30, null at 09:31:00; `leavingSoon` true at 5, false at 6; `newTime` null when 1 minute late, set when 2; cancelled gives `minutesLeft` null; `marks a train departed from the clock alone` (departure 08:59:58, no `actualTime`, `isDeparted` false → `departed` true); `null when the station is not in the timetable`; `isSameRow is false when only the track differs`.
- [ ] **Step 2:** Run `pnpm exec vitest run src/utils/__tests__/boardRow.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the three functions.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add departure board row model`.

### Task 4: Track changes that stay visible

Today the mark disappears on the next redraw: the effect stores the new track, so old and new match again.

**Files:**
- Modify: `src/hooks/useTrackChange.ts`, `src/components/TrainCard.tsx`, `src/utils/api.ts:1074-1145`, `src/utils/api.test.ts`, `src/components/__tests__/TrainCard.test.tsx` (the track tests)
- Test: `src/hooks/__tests__/useTrackChange.test.ts`

**Interfaces, produced:**

```ts
useTrackChange(args: { journeyKey: string; track: string | undefined; line: string; isFavorite: boolean }):
	{ previousTrack: string | null }   // null when nothing changed
```

- The caller passes the track of the departure row it shows. Today `getRelevantTrackInfo` picks the *last* departure of an I or P train, so at Pasila it watches the track of the return trip and not the one on screen. Delete `getRelevantTrackInfo` and its tests; nothing else uses it.
- `journeyKey` is `${trainNumber}-${stationCode}-${scheduled departure ISO}`, so a ring line train's two Pasila departures don't mix.
- `localStorage.trackMemory` entries become `{ track: string; timestamp: number; originalTrack?: string }`. Entries without `originalTrack` stay valid.
- `timestamp` means "last seen". Renew it when the entry is more than 10 minutes old, so that the 1 hour limit never drops a train that is still on the board.

- [ ] **Step 1: Write failing tests** that render the hook: `keeps previousTrack after a re-render` (1 → 4, rerender twice, still `"1"`), `1 → 4 → 2 gives "1"`, `1 → 4 → 1 gives null`, `reads a change back after a remount`, `keeps the change for a train watched for 90 minutes`, `accepts an old entry without originalTrack`, `toasts once per change on a favorite`, `no toast for other trains`.
- [ ] **Step 2:** Run it. Expected: FAIL on the first test.
- [ ] **Step 3:** Implement. Keep the 1 hour and 1000 entry limits. In `TrainCard`, treat a non-null `previousTrack` as a departure-side change until Task 7 removes the card.
- [ ] **Step 4:** Run `pnpm run test`. Expected: PASS.
- [ ] **Step 5:** Commit `fix: keep a changed track marked until the train leaves`.

### Task 5: Shared loading, and knowing when data is old

**Files:**
- Create: `src/hooks/useLiveTrains.ts`
- Modify: `src/utils/api.ts:796-920` (`fetchTrains`), `src/components/TrainList.tsx`, `workbox-config.cjs`, `src/utils/api.test.ts`
- Test: `src/hooks/__tests__/useLiveTrains.test.ts`, `src/__tests__/workboxConfig.test.ts`

**Interfaces, produced:**

```ts
// api.ts
export interface TrainsResult { trains: Train[]; fetchedAt: number; isFallback: boolean }
export async function fetchTrains(stationCode?: string, destinationCode?: string): Promise<TrainsResult>;

// useLiveTrains.ts
export const OLD_DATA_MS = 120_000;
useLiveTrains(args: {
	load: () => Promise<TrainsResult>;                       // a new function loads at once, keeps the trains on screen until the answer comes
	getInterval: (trains: Train[], now: Date) => number;
	refreshSignal: number;                                   // a new value refreshes now
}): {
	trains: Train[]; now: Date; status: "loading" | "ready" | "error"; error: LoadError | null;
	fetchedAt: number | null; isOld: boolean;
	refreshStartedAt: number; intervalMs: number; isPageVisible: boolean; refresh: () => void;
}
```

`fetchedAt` is the time of the last good network answer. `isFallback` is true when `fetchTrains` returns its expired copy after an error. `isOld` = the last refresh threw or was a fallback, **and** `now - fetchedAt > OLD_DATA_MS`. `LoadError` and the error mapping come from `TrainList.tsx:264-303`. Move the polling, visibility and one-second clock from `TrainList` as they are. The boards get a `key` with their station codes in `StationManager`, so a new station starts from an empty board without help from this hook. Until Task 7, `TrainList` passes `refreshSignal: 0` and its own refresh button calls `refresh`.

- [ ] **Step 1: Write failing tests.** Hook (fake timers): `not old when the copy is 3 minutes old but the refresh worked`, `old when the refresh failed and the data is 2 min 1 s old`, `not old again after a good refresh`, `keeps the trains when a later refresh throws`, `stops polling while the page is hidden and loads on return`, `a new refreshSignal loads at once`, `a slow answer for the previous load function is ignored`, `a new load function loads at once, also while another load is running, and keeps the old trains meanwhile`. API: `returns isFallback true and the original fetchedAt after a network error`.
- [ ] **Step 2: Write the service worker test.** Load `workbox-config.cjs` with `createRequire`, find the `api-digitraffic` rule and assert:

```ts
expect(matches("https://rata.digitraffic.fi/api/v1/live-trains/station/HKI/KE")).toBe(false);
expect(matches("https://rata.digitraffic.fi/api/v1/metadata/stations")).toBe(true);
expect(matches("https://rata.digitraffic.fi/api/v1/passenger-information/active")).toBe(true);
```

- [ ] **Step 3:** Run both files. Expected: FAIL.
- [ ] **Step 4:** Implement, exclude `/api/v1/live-trains` from that rule, and use the hook in `TrainList`.
- [ ] **Step 5:** Run `pnpm run test`. Expected: PASS.
- [ ] **Step 6:** Commit `feat: track the age of live train data`.

### Task 6: The row

**Files:**
- Create: `src/components/BoardRow.tsx`, `src/components/FlipText.tsx`, `src/components/BoardSkeleton.tsx`
- Modify: `src/styles/global.css` (tokens, `--animate-flip`: `rotateX(90deg)` to none, 300 ms), `src/utils/translations.ts`
- Test: `src/components/__tests__/BoardRow.test.tsx`, `src/components/__tests__/FlipText.test.tsx`

**Interfaces**
- Consumes: `BoardRowModel`, `isSameRow` (Task 3), the hooks from Tasks 1, 2 and 4, and `TrainAnnouncements`.
- Produces:

```ts
interface RouteRowProps { row: BoardRowModel; train: Train; stationCode: string; destinationCode: string;
	messages?: ActiveMessage[]; isOpen: boolean; onToggle: (key: string) => void;
	onDepart: (key: string) => void; onReappear: (key: string) => void; fromName?: string; toName?: string }
export const BoardRow: memo'd component, compared with areRowPropsEqual
export function areRowPropsEqual(a: RouteRowProps, b: RouteRowProps): boolean;
export function BoardRowCells(props: { row: BoardRowModel; previousTrack: string | null; isFavorite: boolean; hasMessages: boolean }): JSX.Element;
export function boardRowLabel(row: BoardRowModel): string;   // the screen reader sentence
export default function FlipText(props: { text: string }): JSX.Element;
```

`areRowPropsEqual` uses `isSameRow` for `row`, compares `messages` by id and text, and everything else with `===`. The list makes a new `messages` array each second, so identity would never match. A refresh brings new `train` objects, so rows also redraw then; the hooks need the new data. `BoardRow` calls `useLanguageChange` itself, because `memo` blocks the redraw from its parent. `BoardRowCells` is the five-column grid that the station board reuses.

Structure: an `<li data-journey-key data-train-number>`. The line badge is a favourite button. A second button, stretched over the row with `after:absolute after:inset-0`, has `aria-expanded` and opens the details; the badge sits above it, with an `after:` tap area of 44 × 44 px. Swiping the row toggles the favourite (`useSwipeAction`), and a departed row fades with `useDepartureFade`. `useTrainFavorite` gets `now` from `useMemo(() => new Date(), [train])`.

New texts:

| Key | fi | en | sv |
|---|---|---|---|
| `boardDeparts` | Lähtö | Time | Tid |
| `boardDestination` | Määränpää | Destination | Destination |
| `boardLeavesIn` | Lähtee | Leaves | Avgår |
| `boardArrives` | Perillä {time} | Arrives {time} | Framme {time} |
| `boardTrackChanged` | Raide vaihtunut: {from} → {to} | Track changed: {from} → {to} | Spår ändrat: {from} → {to} |
| `boardTravelTime` | matka-aika {duration} | travel time {duration} | restid {duration} |
| `boardFast` / `boardSlow` | nopea / hidas | fast / slow | snabb / långsam |
| `boardOldData` | Ei yhteyttä. Tiedot klo {time}. | No connection. Data from {time}. | Ingen anslutning. Uppgifter från {time}. |
| `boardSlowHidden` | {count} hidasta junaa piilotettu | {count} slow trains hidden | {count} långsamma tåg dolda |

- [ ] **Step 1: Write failing tests.** `shows the final destination, not the reader's stop`; `shows "Perillä 11.35"`; `late: old time struck through, new time shown`; `unknown delay shows "Myöhässä"`; `cancelled: "Peruttu", no track, no minutes`; `leaving soon: the minutes sit in a bg-primary chip`; `track change: chip with the new track, and "1 → 4" when open`; `slow train reads "matka-aika 34 min, hidas" when open`; `tapping the badge toggles the favorite and does not open the row`; `a favorite has the tint, the edge bar and a heart`; `swiping toggles the favorite`; `the announcement text is only in the open row, its icon always`; `a new announcement pulses the icon`; `redraws when the language changes`; `the sr-only status region is always there` (from `TrainCard.test.tsx:383`); `renders once when only now changed` (spy on a child, rerender with an equal row and a new but equal `messages` array). `FlipText`: `no animation at first`, `11.10 → 11.16 animates only the last character`.
- [ ] **Step 2:** Run both files. Expected: FAIL.
- [ ] **Step 3:** Implement with the mockup's sizes: columns `50px 32px minmax(0,1fr) 34px 50px`, gap 10 px, side padding 14 px, row at least 58 px high; under 360 px `44px 28px minmax(0,1fr) 35px 52px`, gap 5 px, padding 10 px, 15 px text. Chips use negative right margins equal to their padding, so numbers line up with or without a chip. The favourite button is 28 px high with an `after:-inset-y-2` tap area. Destinations use `hyphens-auto wrap-anywhere`.
- [ ] **Step 4:** Run them again. Expected: PASS.
- [ ] **Step 5:** Commit `feat: add departure board row`.

### Task 7: The route board

**Files:**
- Rename: `src/components/TrainList.tsx` → `src/components/RouteBoard.tsx`
- Create: `src/components/BoardFrame.tsx`, `src/hooks/usePassengerMessages.ts`, `src/hooks/useHideSlowTrains.ts`
- Modify: `src/components/PassengerInfoBanner.tsx`, `src/components/StationManager.tsx` (import and props)
- Delete: `TrainCard`, `TrainCardSkeleton`, `TrainListSkeleton`, `TimeDisplay`, `TimeRow`, `DelayBadge`, `ProgressCircle`, `ProgressVertical`, `LinearProgress`, with their tests (move the cases in `helsinkiTimeZone.foreign-tz.test.tsx` that use them to `BoardRow`), snapshot, and the `soft-blink*` and `train-card-lift` CSS
- Test: `src/components/__tests__/RouteBoard.test.tsx`

**Interfaces, produced:**

```ts
RouteBoard(props: { stationCode: string; destinationCode: string; stations: Station[]; refreshSignal: number; hideSlowTrains: boolean })
// Refresh bar or old-data line, notices, column labels, then the rows as an <ol>
BoardFrame(props: { live: ReturnType<typeof useLiveTrains>; notices: ActiveMessage[]; hasMore: boolean; onShowMore: () => void; hiddenSlowCount?: number; children: ComponentChildren })
usePassengerMessages(args: { stationCodes: string[]; trains: Train[]; stations: Station[]; now: Date; isPageVisible: boolean }):
	{ general: ActiveMessage[]; perTrain: Map<string, ActiveMessage[]> }
useHideSlowTrains(): { hideSlowTrains: boolean; toggleHideSlowTrains: () => void }   // same localStorage key as today
```

The refresh bar is 3 px high and animates with CSS over `intervalMs`, restarted by `key={refreshStartedAt}`, so it needs no redraws. Favourites first, the move animation, the 2 minute grace for departed trains and the "show more" steps of 15 stay as in `TrainList`; `row.key` is the key for all of them. `StationManager` calls `useHideSlowTrains` and passes the value; its checkbox and the tap to refresh come back in Task 8. The banner keeps its dismiss choices; closed, it becomes one line of `text-board-warn` at least 44 px high.

- [ ] **Step 1: Write failing tests** with `fetchTrains` mocked: `favorites come first, then by live departure time`; `opening a row closes the other one`; `hides long-gone trains before the refresh returns` (departed 60 min ago, `isDeparted` false); `shows "Ei yhteyttä. Tiedot klo 10.41." and no refresh bar when data is old`; `hides slow trains and says how many`; `shows the empty text when there are no trains`; `shows an error with a retry button when the first load fails`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement. Move every `TrainCard.test.tsx` case that has no equivalent yet in the hook, `BoardRow` or `RouteBoard` tests before deleting the file, and list the dropped ones in the commit body with the reason.
- [ ] **Step 4:** Run `pnpm run test` and `grep -rnE "TrainCard|TrainList|soft-blink" src`. Expected: PASS, and no matches outside translation keys.
- [ ] **Step 5:** Commit `feat: show trains as a departure board`.

### Task 8: Header, picker and page layout

**Files:**
- Create: `src/components/BoardHeader.tsx`, `src/components/BoardClock.tsx`
- Modify: `src/components/StationManager.tsx:628-1041`, `src/layouts/Layout.astro:281`, `src/pages/index.astro:14`, `src/pages/[...stations].astro:137`
- Test: `src/components/__tests__/BoardHeader.test.tsx`, `src/components/__tests__/BoardClock.test.tsx`, `src/components/__tests__/StationManager.test.tsx`

**Interfaces, produced:**

```ts
BoardClock(props: { onRefresh: () => void })   // a button labelled t("tapToRefresh"); redraws itself once a minute
BoardHeader(props: { prefix: string; title: string; isPickerOpen: boolean; onTogglePicker: () => void;
	onRefresh: () => void; onSwap?: () => void; isSwapping: boolean; swapRotation: number })
```

- The `h1` holds the small prefix and the title as plain text, so its text is the same as today. On phones a transparent button covers it and opens the picker (`aria-expanded`, `aria-controls="station-selector"`, `sm:hidden`).
- The clock renders `--.--` until it has mounted, so the server's build time never shows. It uses Helsinki time.
- Phone order: header, picker panel, board, route info. From `sm` up: picker (always open), header, board, route info, at most `max-w-3xl`, with rounded header corners.
- On phones the header runs edge to edge right under the nav: page wrappers `py-4 sm:py-8` → `sm:py-8`, the container's `px-2` moves to the picker and route info, and the nav's `shadow-lg` becomes `sm:shadow-lg`.
- "Piilota hitaat junat" is a checkbox in the picker panel, shown when a destination is chosen.
- The board area ends with `pb-[max(1rem,env(safe-area-inset-bottom))]`.

- [ ] **Step 1: Write failing tests.** Header: `h1 text is "Lähijunat Helsinki → Kerava"`, `no swap button without onSwap`. Clock (fake timers): `shows --.-- on the server` (`preact-render-to-string` is not installed; assert the first render before effects), `shows 10.59 then 11.00`, `shows Helsinki time in another time zone` (in a `*.foreign-tz.test.tsx` file). `StationManager`: replace the "mobile route summary" block with `the header button opens and closes the picker`, `a station without a name shows its code`, `tapping the clock refreshes the board`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm run test`. Expected: PASS.
- [ ] **Step 5: Check in the browser** at `/hki/ke/`, 390 × 844: the first row's top is at most 200 px with a one-line notice, and at least 9 rows are fully visible. At 320, 360, 390 and 430 px: `document.documentElement.scrollWidth === innerWidth`. Both themes, all three languages. Every button's hit area is at least 44 × 44 px.
- [ ] **Step 6:** Commit `feat: add departure board header with clock`.

---

## Branch 3: `feat/board-3-station`

### Task 9: Station departures from the API

**Files:**
- Modify: `src/utils/api.ts`
- Create: `src/utils/stationDepartures.ts`
- Test: `src/utils/__tests__/stationDepartures.test.ts`, `src/utils/api.test.ts`

**Interfaces**
- Consumes: `TrainsResult` (Task 5).
- Produces:

```ts
export const STATION_BATCH = 30;
export function expandDepartures(trains: Train[], stationCode: string, now: number, limit: number): Train[];
export async function fetchStationDepartures(stationCode: string, limit?: number): Promise<TrainsResult>;
```

`expandDepartures` returns one entry per departure from the station, each with `timeTableRows` starting at that departure and `originDepartureTime` set as in `processTrainData`, sorted by live departure time. It leaves out departures more than 2 minutes in the past, and entries with no later stop. When the feed is full (`trains.length >= limit`), it drops entries later than the latest *first upcoming* departure of any train. The URL is `live-trains/station/{code}` with `arrived_trains=0&arriving_trains=0&departed_trains=0&departing_trains={limit}&include_nonstopping=false&train_categories=Commuter`. After an error it returns the last good answer for that station with `isFallback: true`, or throws.

- [ ] **Step 1: Write failing tests** from real data of 2026-12-22, `now = 2026-12-22T09:05:00Z`: train P 8648 at Pasila with departures 08:12 (already left) and 09:06 gives one entry whose final stop is `HKI`; P 8656 with 09:12 and 10:06 gives two entries, with final stops `LEN` and `HKI`; `drops rows past the end of a full feed` (limit 2: K at 09:10, P at 09:12 and 10:06 → two entries, no 10:06); `keeps them when the feed is not full`; `leaves out a train that ends at this station`; `asks for exactly 30 departing trains`; `falls back to the last good answer`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them again. Expected: PASS.
- [ ] **Step 5:** Commit `feat: fetch departures for one station`.

### Task 10: The station board

**Files:**
- Create: `src/components/StationBoard.tsx`
- Modify: `src/components/StationManager.tsx` (`:147-157`, `:177-215`, `:495-510`, `:1022-1039`), `src/components/EmptyState.tsx`
- Test: `src/components/__tests__/StationBoard.test.tsx`, `src/components/__tests__/StationManager.test.tsx`

**Interfaces**
- Consumes: `fetchStationDepartures`, `useLiveTrains`, `usePassengerMessages`, `useTrackChange`, `BoardFrame`, `BoardRowCells`, `buildBoardRow(train, stationCode, null, now)`.
- Produces: `StationBoard(props: { stationCode: string; stations: Station[]; refreshSignal: number; onSelectDestination: (code: string) => void })`

Rows are links to `buildRoutePath(stationCode, finalStop)`, at least 50 px high. A plain tap calls `onSelectDestination` and stops the page load; a modified click keeps the link. A final stop that is not in `stations`, or equals `stationCode`, gives a plain row. `getInterval` returns 30 000. "Show more" raises the limit by 30, which gives `useLiveTrains` a new `load`. The station's notices show as on the route board, and a train with its own announcement gets the icon. A changed track gets the chip, with `isFavorite: false`. `StationManager` gives the board `key={stationCode}`. A row whose model says `departed` is left out at once, with no fade.

- [ ] **Step 1: Write failing tests.** Board: `lists every departure with its final destination`, `a ring line train at Helsinki reads "Lentoasema" and links to /hki/len/`, `a tap selects the destination without a page load`, `an unknown final stop is not a link`, `a train that has left disappears without a refresh`, `polls every 30 seconds, also when a train leaves in 2 minutes`, `show more asks for 60`. `StationManager`: `a page with only a departure station keeps the picker closed and shows the board`, `picking a departure station in the picker opens the destination list`, `restoring only a departure station on PWA launch shows its board`, `locating the nearest station shows its board`, `without a departure station the empty state shows`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Only `handleOriginSelect` opens the destination list; remove the effect at `:147-157`. `EmptyState` loses `hasOrigin`.
- [ ] **Step 4:** Run `pnpm run test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat: show all departures on station pages`.

### Task 11: Check it as an installed phone app

**Files:** fixes only, in the files above. Update `CLAUDE.md` or `README.md` only where they name removed components.

- [ ] **Step 1:** `pnpm run build && pnpm run preview`. In the browser, load `/hki/ke/`, go offline and wait 3 minutes. Expected: trains stay, the warning line shows the time of the last good refresh. Go online. Expected: the line disappears on the next refresh.
- [ ] **Step 2:** Repeat Task 8's browser check on `/hki/`, `/psl/` and `/hki/hkp/` (Hanko-Pohjoinen), and on a cancelled, a late and a track-changed train, mocked through the API response if none is running.
- [ ] **Step 3:** In the iOS Simulator, add the preview to the Home Screen and open it from there. Check: the status bar matches the purple header, nothing sits under the home indicator, swiping a row sets a favourite without scrolling, and the board refreshes after a minute in the background.
- [ ] **Step 4:** Record rows with the performance panel for 10 seconds. Expected: no row redraws while no minute changes.
- [ ] **Step 5:** Send the owner screenshots of both boards in both themes. Then ask before pushing or opening pull requests.
