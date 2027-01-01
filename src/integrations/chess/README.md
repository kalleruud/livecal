# Chess Integration

## Overview

Fetches the FIDE World Rapid & Blitz Championships from the [Lichess Broadcast API](https://lichess.org/api#tag/broadcasts) and exposes a webcal endpoint. The API is free and needs no key. For the 2026 championships, early pairings come from FIDE.

**Endpoint:** `webcal://<origin>/api/chess/calendar.ics`

## Features

- Covers every part of the World Rapid & Blitz Championships: rapid and blitz, open and women, Swiss rounds and knockouts
- One event per round, or per game once the games are announced
- Filters by time control, nationality and player
- Results are added as games finish, and finished rounds or games are marked with ✅

## Query Parameters

All parameters are optional. Separate multiple values with commas.

| Parameter       | Type | Default | Description                                          |
| --------------- | ---- | ------- | ---------------------------------------------------- |
| `showGames`     | bool | `false` | Replace each round with its games once announced     |
| `timeControls`  | list | all     | `rapid`, `blitz`                                     |
| `nationalities` | list | all     | FIDE federation codes, e.g. `NOR`                    |
| `players`       | list | all     | [FIDE IDs](https://ratings.fide.com), e.g. `1503014` |

`nationalities` and `players` add together: a game matches when either player has a selected nationality **or** is a selected player. `timeControls` then narrows the result.

> **Note:** `showGames=true` without a nationality or player creates an event for every game, which can be thousands.

The older `groupBy=game` still works and means `showGames=true`.

### Example Requests

```bash
# Every round with a Norwegian player, plus Caruana
curl "http://localhost:6699/api/chess/calendar.ics?nationalities=NOR&players=2020009"

# Carlsen's games, rapid and blitz only
curl "http://localhost:6699/api/chess/calendar.ics?players=1503014&timeControls=rapid,blitz&showGames=true"
```

## Behavior

- **Other tournaments** are left out, including the separate team and youth championships. Lichess has no organiser field, so `isWorldRapidBlitz()` in `api.ts` goes by the tournament name. If Lichess words the name in a new way, the pattern must be updated.
- **Between championships** the calendar is empty, apart from rounds of the last 90 days. The player list offers the players of saved tournaments, so it is empty too once those expire, until Lichess publishes the next participants.
- **Pairings** are often published only an hour or so before play. Until then, the round event lists the expected players. With `showGames`, the games replace the round as soon as a matching game is announced, even if other selected players still wait for theirs.
- **Early pairings** come from FIDE's result pages when Lichess has no games for a round yet, or only placeholders. They cover the Swiss rounds of the World Rapid & Blitz Championships 2026, not the knockouts. Lichess takes over as soon as it publishes the round, which replaces the events when `showGames` is on. Players are matched by name. Someone whose name does not match is listed in the round event, but has no game event.
- **Rounds are skipped** when they have no start time, or when the pairings show that nobody selected is playing.
- **Upcoming tournaments** are often published before their participants. Until those are known, all rounds are included, whatever the nationality or player filter. Rounds without a match then disappear. The player list in the web UI only has published participants.
- **Split events** are merged. Lichess publishes large events as separate board ranges, such as "Boards 1-30" and "Boards 31+", and may list the same player in both. If only some sections have pairings, the round event lists the players still waiting for one.
- **Finished tournaments** stay in subscriptions for 90 days after their last scheduled round. Livecal saves the latest schedule and games it fetched in `CACHE_DIR/chess.sqlite`. Once Lichess stops listing a tournament, only past rounds are shown, with the last known results. The 2026 championships ended before this history existed, so `recovery.ts` fetches them by ID once. That takes about 110 requests, or a minute. Other missed tournaments are not recovered.
- **Placeholder pairings** are ignored. Organisers sometimes fill the next round with a copy of the current one until the real pairings are ready.
- **Late rounds** are moved in rapid and blitz events. Lichess only publishes the planned start, so the real one is calculated from the clocks: backwards from now for games in progress, or from the end of the round for the longest game. This needs clocks and a clear time control, and one game per player in the round. A delay of 5 minutes or more carries over to the remaining rounds of the session, and the description says how late the round is. Classical events keep the planned time.
- **Planned times** come from Lichess and can include the broadcast delay, typically 2 to 15 minutes after the official start.
- **Updates:** the schedule, and rounds that are in progress, start within two hours or still lack results, are fetched again after 5 minutes. Everything else follows the server's cache schedule (`CACHE_CRON`, hourly by default). Your calendar app decides how often it asks for updates. Results of finished rounds are kept in memory until restart, so later corrections do not show.
- **End times** of finished games and rounds show the time really spent, taken from the clocks. A round lasts as long as its longest game or match, and is finished once every game has a result. If most games lack clocks, the time when Lichess closed the round is used, unless that is implausibly late. This also applies to tiebreaks, because their time control is unknown.
- **Expected end times** come from the time control and never pass the start of the next round. Games get the median length and rounds the median of the longest game, measured on about 4,000 games:

| Time control   | Game     | Round    |
| -------------- | -------- | -------- |
| 90+30, then 30 | 3 h 45 m | 5 h 25 m |
| 90+30          | 3 h      | 4 h 20 m |
| 15+10          | 45 m     | 1 h 5 m  |
| 3+2            | 10 m     | 15 m     |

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
