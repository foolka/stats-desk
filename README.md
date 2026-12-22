# Stats Desk

Windows app for a Twitch broadcaster's local statistics and role management, with customizable OBS summaries. Free public release under GPL-2.0-or-later.

**0.5.4: Command rankings and OBS templates.** Track uses or the first numeric result per viewer and stream. Add rankings to summaries, reorder blocks, and preview custom HTML/CSS for streaks, commands and summaries. Your OBS source stays the same.

## Start

1. Open **Подключение** and sign in as the channel owner. The public Twitch Client ID is included; no client secret is used.
2. Keep Stats Desk running while collecting. **Обзор** and other data tabs use the selected stream or all-time period. Date filters select streams by their start date.
3. In **Оверлей OBS**, check the blocks, choose the period and press **Показать в OBS**. Add the URL as a Browser Source at **1920 × 1080**. **Скрыть** makes the source completely transparent.
4. Enable OBS WebSocket in OBS and use **Подключить OBS** to enable recovery of this app's source. The app never changes unrelated sources.

## Collected Statistics

- Per-user message counts and approximate time connected to chat, not verified video watch time.
- Popular words, excluding configurable Russian/Ukrainian/English greetings and common words, links, mentions and optionally commands.
- Top five native Twitch emotes and Unicode emoji. Third-party 7TV/BTTV/FFZ text emotes are not resolved in this version.
- Incoming and outgoing raids, count and viewers. Outgoing means raids sent by the connected broadcaster, regardless of whether the destination uses Stats Desk.
- New followers with avatars and dates, gifted subscription counts and anonymous gift totals.
- Separate stream sessions. Confirmed interruptions strictly shorter than 30 minutes merge into one session; a 30-minute gap starts a new one.
- All-time data means all observed events since this local database began. Twitch does not supply a complete historical chat or gift ledger. Missed EventSub events during app/network downtime cannot be replayed. Unknown gaps are not fabricated as viewing time or exact stream end times.
- Presence accrues only between consecutive successful complete chatter snapshots, at most 90 seconds apart. Snapshot intervals are 60 seconds. Chatters are not the same as viewers.

## Roles

Current VIP and moderator lists, explicit grants/removals, and a local change journal. Dates from a live role event or successful in-app action are recorded. Existing role dates are unknown; enter a number of days manually to annotate them. Manual dates are visibly marked. Changes discovered after downtime have no guessed grant date.

Role actions require the broadcaster's authorization. The app does not automatically remove another role to work around Twitch restrictions. Moderators cannot also be VIPs; VIP capacity and Twitch rate limits still apply.

The Roles tab counts occupied VIP slots from the full current role list, independently of filters. Set the total capacity manually to see remaining slots: Twitch's API does not provide the channel's capacity. An unknown capacity stays blank, zero stays zero, and the last complete synchronization date is shown. This manual value does not override Twitch's actual grant restrictions.

## OBS

Three cards per page. Cards enter at 0, 3 and 6 seconds, stay together for five seconds, then the next page starts without an extra blank pause. Empty gift, follower and raid blocks are skipped. Choose the block order in the app. After the final page, the editable thank-you screen stays visible until hidden. Pixel-mask entrance and faster fine-pixel exit include blur. Reduced-motion preference removes transition animation.

The top button shows or hides summaries for the current stream. A separate customizable streak panel shows the latest Twitch milestones shared by viewers; it is not a complete Twitch watch-history leaderboard. Follower snapshots record confirmed unfollows and returns; very brief changes between polls can be missed.

The shown report is a snapshot taken when **Показать в OBS** is pressed. Press it again to refresh the report. Source version negotiation reloads old executing JavaScript after updates. Recovery can refresh this URL through OBS WebSocket; it cannot resurrect a browser OBS has deliberately unloaded without OBS cooperation.

## Data and Safety

- Installer and portable use `%APPDATA%\StatsDesk\stats.sqlite` with WAL, transactions, durable event-ID deduplication and online backups.
- The app refuses to silently create a new database when an existing profile's database is missing, renamed, ambiguous, redirected or corrupted.
- Twitch tokens and OBS passwords are encrypted with Windows safe storage. They are not exported. Chat message bodies are not retained; counts and word/emote aggregates are stored instead.
- The browser source is read-only, bound to loopback and protected by a secret URL fragment. Keep this URL private. Only selected aggregated blocks are exposed, not the database or credentials.
- **Демо** opens a separate `%APPDATA%\StatsDeskDemo` profile. It cannot authorize Twitch, change roles or configure live OBS.
- **Резервная копия** writes an SQLite snapshot. JSON export includes the selected report; CSV exports participant counts with spreadsheet-formula protection.
- Closing can quit or minimize to tray. Taskbar pinning uses Windows confirmation and reports its actual result.

## Development

Node.js 24, Windows x64, Electron. `npm ci`, `npm run assets`, `npm run styles`, `npm test`, `npm run test:ui`, `npm run build`.

`STATS_TEST_EXE` tests a packaged executable; test mode always requires a separate `STATS_DESK_TEST_DATA` directory. All automated tests are signed out and never send Twitch messages. Build the installer with `ISCC_EXE` pointing to Inno Setup 6.

The pinned Twurple delivery adapter captures notification IDs for durable gift/raid deduplication. Its SDK contract has a test; recheck it before upgrading Twurple.

Official references: [Chatters](https://dev.twitch.tv/docs/api/reference/chat#get-chatters), [channel events](https://dev.twitch.tv/docs/eventsub/reference/channel), [roles](https://dev.twitch.tv/docs/api/reference/moderation), [WebSocket gaps](https://dev.twitch.tv/docs/eventsub/handling-websocket-events).
