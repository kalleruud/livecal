# Chess Integration

## Overview

Fetches over-the-board tournaments from the [Lichess Broadcast API](https://lichess.org/api#tag/broadcasts) and exposes a webcal endpoint. The API is free and needs no key. For the World Rapid & Blitz Championships 2026, early pairings come from FIDE.

**Endpoint:** `webcal://<origin>/api/chess/calendar.ics`

## Features

- Covers the two highest Lichess tiers (4 and 5): world championships, elite events, strong opens and national leagues
- One event per round or one per game
- Filters by time control, nationality and player
- Results are added as games finish, and finished rounds or games are marked with ✅

## Query Parameters

All parameters are optional. Separate multiple values with commas.

| Parameter       | Type   | Default | Description                                          |
| --------------- | ------ | ------- | ---------------------------------------------------- |
| `groupBy`       | string | `round` | `round` or `game`                                    |
| `timeControls`  | list   | all     | `classical`, `rapid`, `blitz`                        |
| `nationalities` | list   | all     | FIDE federation codes, e.g. `NOR`                    |
| `players`       | list   | all     | [FIDE IDs](https://ratings.fide.com), e.g. `1503014` |

`nationalities` and `players` add together: a game matches when either player has a selected nationality **or** is a selected player. `timeControls` then narrows the result.

> **Note:** `groupBy=game` without a nationality or player creates an event for every game, which can be thousands.

### Example Requests

```bash
# Every round with a Norwegian player, plus Caruana
curl "http://localhost:6699/api/chess/calendar.ics?nationalities=NOR&players=2020009"

# One event per Carlsen game, rapid and blitz only
curl "http://localhost:6699/api/chess/calendar.ics?players=1503014&timeControls=rapid,blitz&groupBy=game"
```

## Behavior

- **Pairings** are often published only an hour or so before play. Until then, the round event lists the expected players. This also applies to `groupBy=game`, where game events replace the round event once pairings exist.
- **Early pairings** come from FIDE's result pages when Lichess has no games for a round yet, or only placeholders. They cover the Swiss rounds of the World Rapid & Blitz Championships 2026, not the knockouts. Lichess takes over as soon as it publishes the round, which replaces the events when `groupBy=game`. Players are matched by name, and the round event stays for anyone whose name does not match.
- **Rounds are skipped** when they have no start time, or when the pairings show that nobody selected is playing.
- **Upcoming tournaments** cannot match a nationality or player until Lichess publishes the participants. The player list in the web UI has the same limit.
- **Split events** are merged. Lichess publishes large events as separate board ranges, such as "Boards 1-30" and "Boards 31+", and may list the same player in both. If only some sections have pairings, the round event stays for the players still waiting for one.
- **Finished tournaments** disappear from the calendar, because Lichess only lists active ones.
- **Placeholder pairings** are ignored. Organisers sometimes fill the next round with a copy of the current one until the real pairings are ready.
- **Late rounds** are moved in rapid and blitz events. Lichess only publishes the planned start, so the real one is calculated from the clocks: backwards from now for games in progress, or from the end of the round for the longest game. This needs clocks and a clear time control, and one game per player in the round. A delay of 5 minutes or more carries over to the remaining rounds of the session, and the description says how late the round is. Classical events keep the planned time.
- **Planned times** come from Lichess and can include the broadcast delay, typically 2 to 15 minutes after the official start.
- **Updates:** the schedule, and rounds that are in progress, start within two hours or still lack results, are fetched again after 5 minutes. Everything else follows the server's cache schedule (`CACHE_CRON`, hourly by default). Your calendar app decides how often it asks for updates. Results of finished rounds are kept in memory until restart, so later corrections do not show.
- **End times** are estimates from the time control, and never pass the start of the next round.

### Time Control

Lichess often labels rapid and blitz events as `standard`. The category is therefore taken from the time control text: a stated category first, otherwise the FIDE limits (base minutes plus increment seconds). The tournament name and then the Lichess label are fallbacks.

| Category  | Minutes per player |
| --------- | ------------------ |
| Classical | 60 or more         |
| Rapid     | More than 10       |
| Blitz     | 10 or less         |

## Rate Limiting

Lichess allows one request at a time. Requests are queued with 300 ms between them, and paused for one minute after a `429` response or a network error. A cold cache can therefore take up to a minute without filters.

If a request fails, the previous content is used. Without any, the whole calendar request fails, because a partial calendar would make calendar apps delete events. Completed requests stay cached, so the next attempt continues where the last one stopped.

Lichess asks API clients to identify themselves. Set `LICHESS_USER_AGENT` to your website URL or application name.

FIDE is optional. If it fails, the previous pairings are used, or the calendar continues without early pairings. FIDE is then left alone for 5 minutes.

### FIDE Feeds

The feeds in `fide-pairings.ts` are undocumented and belong to one championship. A new championship needs a new address and new Lichess tournament IDs. Until it starts, a feed can hold the previous championship, so a round is ignored when most of its games already have results.
