# @nationdex/db

Bun database extension for Project Nationdex 2026. It stores persistent data (variables, leaderboards, cooldowns, and suggestions) in an embedded [PGlite](https://pglite.dev) instance — full Postgres compiled to WASM, running in-process. No database server, no native driver package, no extra install step.

[![discord](https://img.shields.io/discord/1321001945738971167?color=5865F2&label=Discord&logo=discord)](https://discord.com/invite/WCdk6CSKKz)
[![License](https://img.shields.io/github/license/nationdex/db)](https://github.com/nationdex/db/blob/main/LICENSE)

---

## Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Options](#options)
- [Shutdown](#shutdown)
- [How It Works](#how-it-works)
- [License](#license)

---

## Installation

```bash
bun add github:nationdex/db#main
```

Use Bun 1.5.0 or newer with the ForgeScript version supplied by Project Nationdex 2026.

---

## Quick Start

Import `DB` from `@nationdex/db` and add it to your `ForgeClient` extensions:

```ts
import { ForgeClient } from "@tryforge/forgescript";
import { DB } from "@nationdex/db";

const db = new DB({
    folder: "database", // where PGlite persists its data
    events: ["connect", "variableCreate", "variableUpdate", "variableDelete"]
});

const client = new ForgeClient({
    events: ["clientReady"],
    extensions: [db]
});

client.login("YOUR_BOT_TOKEN");
```

---

## Options

```ts
new DB({
    folder?: string   // directory PGlite persists to (default: "database")
    memory?: boolean  // run fully in-memory, no persistence (useful for tests)
    events?: Array<"connect" | "variableCreate" | "variableUpdate" | "variableDelete">
})
```

There is no `type` option anymore — PGlite is the only backend.

---

## Shutdown

PGlite persists to disk, so an ungraceful exit can lose whatever hasn't been flushed yet. If your process handles its own shutdown (SIGINT/SIGTERM, a PM2/systemd stop, etc.), call `DataBase.close()` from it before exiting:

```ts

process.on("SIGINT", async () => {
    await client.db.close();
    process.exit(0);
});
```

This isn't wired up automatically — installing process-wide signal handlers is the host application's call, not something this extension should do on your behalf.

---

## How It Works

`DataBase` (`src/util/database.ts`) wraps a single `PGlite` instance and stores variables, cooldowns, suggestions, and votes. All ~70 ForgeScript functions in `src/functions/` go through this one static facade, so nothing outside `database.ts` needs to know that Postgres — not a remote server, a WASM build running inside your own process — is what's underneath.

---

## License

This project is licensed under the [GPL-3.0 License](LICENSE).

## Editor metadata

Run `bun run metadata` after changing ForgeScript functions or events. The generator reads the current extension definitions and writes the JSON served from this repository.

- In TryForge ForgeVSC, add `github:nationdex/db#main` to `forgevsc.workspace.additionalPackages`.
- In EdexLabs ForgeVSC, add `github:nationdex/db#main` to `extensions` in `forgeconfig.json`.

## PND26 database helpers

Use `$getGlobalVar[config;;prefix]` for a nested configuration value and `$getSuggestionStats[userId]` for a submitter's open count and latest submission timestamp. The timestamp is in milliseconds and is `null` if the submitter has no suggestions.

## PostgreSQL 19

New databases use PGlite 0.6. PostgreSQL 18 directories require one offline conversion. Never start a second engine on a live database. The Linux upgrade check requires lsof and visibility into the bot's processes.

1. Arrange a backup and stop the bot cleanly, including any restart supervisor. Confirm no other process has the database open.
2. From this repository, run `bun install --frozen-lockfile` and then `bun run upgrade:19 /path/to/database /path/to/database.pg19`. Use a new sibling path. Allow space for the snapshot and the new cluster.
3. The command copies the stopped database, uses PostgreSQL 18 only on that snapshot, restores the standard Nationdex public schema, copies rows in batches, checks counts, restores sequences and constraints, and publishes the result only after both engines close. Custom schemas, roles and grants are outside its scope.
4. Point PND26's DATABASE_FOLDER at the new directory. Validate the offline catalog before starting one bot instance. Keep the old directory and the old application build for rollback. Any writes after switching need reconciliation before rollback.

If a lock or checkpoint error appears, stop. Do not remove lock files or reset WAL. Preserve both directories and recover from a known-good backup before retrying.
