# Game Community

What players need before they may meet: a checked player name (`/player-names`), friends, blocking and reporting (`/social`), warnings and bans (`/sanctions`), a daily streak (`/streaks`) and news with gifts (`/news`, with `/grants`).

## Wire it up

1. `createGameSocial({ isPlayer, reportReasons })`. `isPlayer` looks the id up in the player entity (`src/players.ts`): someone who never chose a name or checked in cannot be asked, blocked or reported.
2. `createNameRules({ minLength, maxLength })`. The app creates the same rules. Store `checked.name`, never the sent string, in a column of `maxStoredLength` (`src/players.ts`).
3. `createGameSanctions({ dailyLimits })`. Count what is unusual with `sanctions.report`; the block only marks the day, a person decides.
4. Wrap your feature in `sanctions.restrictWrites`, each write handler in exactly one list, and mount the wrapped one.
5. `src/precheck.ts` marks each filed report in a job and, when every open report about that player is a clear violation, decides them all. It gets the functions it needs as an argument, so it does not import `feature.ts`. Refusals for the daily limit carry `retryAt`.
6. `report-name` reads the reported name on the server, so a client cannot invent evidence.
7. `advanceStreak` counts today from the server's clock; store the returned state with the player.
8. With `user-data-rights`, mount `gameSocialUserDataFeature`, `gameSanctionsUserDataFeature`, `gameGrantsUserDataFeature`, `gameNewsUserDataFeature` and `communityUserDataFeature` (`src/user-data.ts`): the last one puts name and streak into the data export and forgets them on account deletion.

## News with gifts

`createGameNews({ grants, languages, gift, extra })` sits on top of the grants. Staff write a draft (`write-news`) and approve it (`approve-news`); players see it from `publishAt` until `endsAt` (`news`), mark it read (`read-news`) and collect the gift once (`collect-news-gift`). The gift then waits in the grants: hand it out with `grants.claim` in your own handler.

## Don't skip

- App stores require reporting and blocking wherever players see each other's content.
- Your roles decide who may rule on reports and ban; here `Staff`. Give it to your staff only.

## What it does not do

The blocks have no handlers, screens, live events or notifications. They restrict nobody after a report: deciding (`social.decide`) and punishing are yours.

## Run the test

From the repo root; the test needs the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml samples/recipes/game-community
```

## License

MIT, see [LICENSE](../../../LICENSE).
