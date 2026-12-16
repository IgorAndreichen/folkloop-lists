# folkloop-lists

Builds and signs the public lists that the Folkloop extension reads at `https://folkloop.app/lists/{markets,defi,games}.json`:

- `markets`: the most popular open prediction markets (Polymarket, Kalshi);
- `defi`: what moves in DeFi (hacks of the last days, TVL against the market, depegs; DeFiLlama);
- `games`: what is played, sold, watched, released and free (Steam, Epic, Apple, with keys also Twitch, IGDB, PandaScore).

Only public facts (names, dates, ranks, numbers) are kept. Each file is signed (ECDSA P-256 / SHA-256) with a key that lives in the repository secrets; the extension checks the signature and ignores a file that does not verify or is too old.
This repository is public so that the Actions minutes are free; nothing secret is stored here.

How it runs: an outside timer starts each workflow every 15 minutes through the GitHub API (`workflow_dispatch`); the workflows' own `schedule` is a second chance; a run that finds the list fresh ends in seconds.
`watchdog` opens an issue when a list is stale, turns paused workflows back on and makes one commit a month.
