# Departure board UI: design

**Date:** 2026-12-22
**Status:** Approved 2026-12-22
**Mockup:** [2026-12-22-departure-board-mockup.html](2026-12-22-departure-board-mockup.html) (sample data)

## Summary

The train list becomes a departure board that looks like a modern station screen:
one row per train, fixed columns, and colour only where it means
something. The station page (`/hki/`), which shows no trains today, becomes a board
of every commuter departure. Both are designed for the installed app on a phone
first. HSL's commuter train purple `#8c4799` is the main brand colour.

## Why

- The owner wants the site to look like a departure display and picked the "modern
  station screen" look over a split-flap one.
- Most people use the site as an installed app (PWA) on a phone.
- On a 390 × 844 phone today, the first train starts 356 px down the screen and 4
  trains fit. In the mockup it starts at 187 px and 11 rows fit.
- `/hki/` is titled "Lähtevät lähijunat asemalta Helsinki" but lists no departures
  until the reader picks a destination.

## Goals

- At 390 × 844: the first train starts within 200 px of the top of the page, or 215 px
  with a one-line notice showing, and at least 9 trains are fully visible. The notice
  and the refresh area under it are both 44 px high. The iPhone status
  bar is not counted: the installed app's page starts below it (see `Layout.astro`).
- No sideways scrolling and no cut-off station names from 320 px up. Long names wrap.
- Every control has a tap area of at least 44 × 44 px.
- Text contrast is at least 4.5:1 in both themes.
- Favourites, swipe, push alerts, announcements and track-change notices keep working.

## Non-goals

- A full-screen wall display. The manifest locks the app to portrait, so this needs
  its own design.
- Favourites on the station board. A favourite and its push alert need a destination.
- Long-distance trains. The site stays commuter only.
- Scrolling text or split-flap styling.

## Anti-goals

- A board that looks live when its data is old.
- Hiding when a train arrives. This is a trip planner as well as a board.
- A station board that uses more mobile data per hour than the route board.

## Approaches

1. **Restyle `TrainCard` in place.** Smallest diff. But the file has 1,291 lines and
   needs a destination, so the station board would need a second copy of the row.
2. **One new row component, used by both boards (chosen).** The row only draws. The
   favourite, track-memory and announcement logic moves from `TrainCard` into hooks.
   More work up front, but there is one row to maintain and test.
3. **An optional "board mode" beside the cards.** Safe to release, but it leaves two
   interfaces to maintain.

The owner chose the look. The choice of approach 2 is a proposal in this document.

## The screen on a phone

From top to bottom:

1. **Nav bar**, as today, in purple. The board header has the same purple and no
   shadow between them, so the status bar, nav and header read as one block.
2. **Board header**, purple. Left: "Helsinki → Kerava ▾", which is the page's `h1`
   and opens the station picker. Right: the swap button. It replaces today's heading
   and picker box, which show the same names twice. There is no clock: the phone
   already shows one.
3. **Refresh bar**, 3 px. Tapping it or the column labels refreshes the list.
4. **Notices** for the whole route, in one line that opens on tap. Only when there
   are any.
5. **Column labels:** Lähtö, Määränpää, Raide, Lähtee.
6. **Rows.**
7. **"Näytä lisää"**, then the route info panel. It moves below the trains because
   the trains are what people open the app for.

The picker panel opens under the header and pushes the board down, as it does today.
The "Piilota hitaat" filter moves into that panel. When it hides trains, a line
under the rows says how many. The page keeps `env(safe-area-inset-bottom)` free at
the bottom, and toasts stay above it.

From 640 px up, the same board is centred at the current page width, with the
pickers always open above it.

## A row

| Column | Shows |
|---|---|
| Lähtö | Departure time. If late: the old time struck through, the new one in the warning colour |
| Line | The line letter, white on purple |
| Määränpää | The train's final destination. Under it: "Perillä 11.35 · 34 min", the arrival at the reader's destination and the travel time. The travel time is green on a fast train and red on a slow one |
| Raide | Departure track. After a change: a filled warning chip |
| Lähtee | Minutes left, for 30 minutes or less. A purple chip for 5 minutes or less, the same size for every number |

- **Alignment:** track numbers share one right edge, and so do the minutes, with or
  without a chip. The chip grows outwards around the text and never moves it.
- **Late:** the rules in `TimeRow` and `DelayBadge` stay. An unknown delay shows
  "Myöhässä" on the second line.
- **Track change:** the chip stays until the train has left. Today the mark disappears
  as soon as the card redraws, because the app forgets the old track at once.
- **Cancelled:** time and destination struck through, grey line badge, and "Peruttu"
  in red across the last two columns.
- **Favourite:** pinned to the top as today, with a purple tint, a bar on the left
  edge and a heart.
- **Departed:** a train past its time stays, with 0 minutes left, until Digitraffic
  reports that it has left. Then it fades out as today. Without a report it goes after
  2 minutes, or after 2 hours when it is late by an unknown time.
- **Announcement for one train:** a warning icon on the second line. The text is in
  the opened row. A new one still pulses, and still shows a toast for a favourite.

**Tapping a row opens it.** It shows the arrival track, travel time with the speed as
a word ("34 min, hidas" or "nopea"), any track change
("1 → 4"), announcements in full, and a small favourite button, 28 px high with an
invisible 44 px tap area. This replaces the track badge that flips over. Swiping a
row and tapping the line badge still toggle the favourite. One row is open at a time.

**Motion:** when a time or track changes, only the changed characters flip, once. The
row of a train that leaves in 5 minutes or less pulses gently, once every 4 seconds
and in step with the other such rows. The reduced-motion rule in `global.css` still
applies: the pulse is off then, and the purple chip remains.

## Final destination

The app already receives each train's stops to the end of the line
(`src/utils/api.ts:969`), so this needs no new request.

The ring lines need a rule. On 2026-12-22, every I and P train in the feed started
and ended in Helsinki, so the last stop would show "Helsinki" on a train leaving
Helsinki. The rule: if the airport (`LEN`) is a later stop, show "Lentoasema".
Otherwise show the last stop where the train stops for passengers.

A ring line train also leaves Pasila twice, about 50 minutes apart. The station board
shows each departure as its own row: the first to "Lentoasema", the second to "Helsinki".

## Station board (`/hki/`)

- Same header, with one station name and no swap button. The page title and `h1`
  text stay the same for search engines.
- Rows have no arrival line and are 50 px high instead of 58.
- Tapping a row goes to the board for that train's destination, e.g. `/hki/ke/`.
- When the page loads with only a departure station, the picker stays closed so the
  board shows. When the reader picks a departure station in the open picker, the
  destination list still opens next, as today. Closing it leaves the station board.
- The station info panel moves below the rows. The hint about direct trains stays in
  the picker. The empty state with the locate button shows only when no departure
  station is chosen.
- **Data:** the same live-trains endpoint, asking only for the next 30 departures.
  That was 9–15 kB per request for Helsinki, Tikkurila and the airport. "Näytä lisää"
  asks for more.
- It refreshes every 30 seconds at most, and pauses while the app is hidden. Digitraffic
  tells browsers to reuse a response for 30 seconds, so asking sooner gains nothing. At
  Helsinki that is about 1 MB per hour of open screen.
- Error states follow the route board.

## Old data

Old trains on a board that looks live are misleading, and phones lose signal on trains. When
the last refresh failed and the shown data is more than 2 minutes old, a warning line
replaces the refresh bar: "Päivitys ei onnistu. Tiedot klo 10.41." It names no cause,
because Digitraffic can fail while the phone's own connection works. Age alone is not
enough: the app reuses its own copy for up to 2 minutes when no train is about to leave.

A refresh that the reader asked for also shows a short message when it fails.

The browser cannot tell the app how old a response is: Digitraffic does not let web
pages read the `Date` header (checked 2026-12-22). So live-train requests stop using
the service worker's saved copies, which can be 5 minutes old, and the app records the
time of each successful fetch itself. When a fetch fails, the app keeps showing the
trains it has in memory. The cost: opening the app with no signal shows an error
instead of trains up to 5 minutes old.

## Colours

| Use | Dark | Light |
|---|---|---|
| Header, line badges, "leaving soon" chip, main buttons | `#8c4799`, white text (6.0:1) | same |
| Board background | `#0b1220` | `#ffffff` |
| Main text | `#ffffff` | `#111827` |
| Secondary text | `#a9b4c9` (9.0:1) | `#5b6474` (6.0:1) |
| Late, track change, notices | `#ffd34d` (13.1:1) | `#8a5a00` (5.9:1) |
| Cancelled, slow | `#ff8f8f` (8.5:1) | `#b42318` (6.6:1) |
| Fast | `#6fdc9a` (11.0:1) | `#146c38` (6.5:1) |
| "Leaving soon" pulse at its peak; text on it is at least 4.5:1 | `#43285a` | `#f1dff8` |
| Favourite row, edge bar | `#2a1830`, `#b388ff` | `#f6eef8`, `#8c4799` |

Purple is never used for text on the dark board: it reaches only 3.1:1. Every colour
signal also has a second cue: strike-through, a filled chip, a word or an icon.

## Performance

`TrainList` passes a new time and new callbacks to every card each second, so `memo`
never skips a card. In the new version a row receives the minutes left as a number. A row redraws only when something it shows changes.

## Delivery

Three stacked pull requests, from an up-to-date `main`:

1. Move the favourite, track-memory and announcement logic out of `TrainCard` into
   hooks. Nothing changes on screen.
2. The board header, the rows, the old-data line, the service worker change and the
   skeleton for the route page. `TrainCard` is removed.
3. The station board.

## Checking it

- Unit tests for the ring line rule, each row state, the old-data line, and a row not
  redrawing when nothing changed. The existing `TrainCard` tests move with the logic.
- In the browser at 320, 360, 390 and 430 px, both themes, all three languages, with
  "Hanko-Pohjoinen" and "Malminkartano" as station names.
- In the iOS Simulator as an app on the Home Screen: status bar colour, bottom safe
  area, swipe, and coming back from the background.

## Left to the builder

Names and file layout of the hooks and components, the HTML structure and labels for
screen readers, how the changed characters are found and flipped, and the English and
Swedish texts.
