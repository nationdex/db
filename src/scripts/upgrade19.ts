import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs"
import { dirname, join, resolve, sep } from "node:path"
import { PGlite as Legacy } from "pglite18"
import { PGlite } from "@electric-sql/pglite"
import { pgDump } from "@electric-sql/pglite-tools/pg_dump"

// Only open a private snapshot with the old engine. Keep the source usable for rollback.
export async function upgrade19(input: string, output: string) {
    const source = realpathSync(input)
    const target = resolve(output)
    const parent = realpathSync(dirname(target))
    if (parent === source || parent.startsWith(source + sep) || existsSync(target))
        throw Error("Choose a new sibling directory")
    if (readFileSync(join(source, "PG_VERSION"), "utf8").trim() !== "18")
        throw Error("Expected a PostgreSQL 18 directory")
    const offline = () => {
        if (process.platform === "linux") {
            // A legacy process can keep WAL files open after a lost PID file.
            const probe = Bun.spawnSync(["lsof", "-t", "+D", source], { stdout: "pipe", stderr: "pipe" })
            if (probe.exitCode !== 1 || probe.stdout.length)
                throw Error("Cannot confirm offline database. Stop all writers and check lsof.")
        }
        if (existsSync(join(source, "postmaster.pid"))) throw Error("Stop all database users before upgrading")
    }
    offline()
    const work = mkdtempSync(join(parent, ".pnd-upgrade-"))
    const snapshot = join(work, "old")
    const result = join(work, "new")
    try {
        cpSync(source, snapshot, {
            recursive: true,
            filter(path) {
                if (realpathSync(path) !== path) throw Error("Database symlinks are unsupported")
                return true
            },
        })
        offline()
        const old = new Legacy(snapshot)
        const fresh = new PGlite(result)
        try {
            await old.waitReady
            await fresh.waitReady
            const schema = async (section: string) => {
                // pg_dump 19 supports older servers. The clients have distinct private TS members.
                const file = await pgDump({
                    pg: old as unknown as PGlite,
                    args: ["--schema-only", "--section=" + section, "--no-owner", "--no-privileges"],
                })
                await fresh.exec(await file.text())
            }
            const other = await old.query(
                "SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('public','pg_catalog','information_schema') LIMIT 1",
            )
            if (other.rows.length) throw Error("Custom schemas need a separate migration")
            await schema("pre-data")
            const objects = await old.query<{ name: string; kind: string }>(`
                SELECT format('%I.%I', n.nspname,c.relname) AS name, c.relkind AS kind
                FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE n.nspname='public' AND c.relkind IN ('r','S') ORDER BY 1`)
            if (!objects.rows.some((r) => r.name === "public.record")) throw Error("Missing Nationdex record table")
            for (const { name, kind } of objects.rows) {
                if (kind === "S") {
                    const {
                        rows: [seq],
                    } = await old.query<{ v: string; called: boolean }>(
                        `SELECT last_value::text v,is_called called FROM ${name}`,
                    )
                    await fresh.query("SELECT pg_catalog.setval($1::regclass,$2::bigint,$3)", [name, seq.v, seq.called])
                    continue
                }
                // Text keeps bigint IDs, timestamps and JSON out of JS numeric conversions.
                let copied = 0
                await old.transaction(async (tx) => {
                    await tx.exec(
                        `DECLARE batch NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS data FROM ${name} t`,
                    )
                    for (;;) {
                        const { rows } = await tx.query<{ data: string }>("FETCH 512 FROM batch")
                        if (!rows.length) break
                        await fresh.query(
                            `INSERT INTO ${name} SELECT * FROM json_populate_recordset(NULL::${name},$1::json)`,
                            ["[" + rows.map((r) => r.data).join(",") + "]"],
                        )
                        copied += rows.length
                    }
                })
                const count = await fresh.query<{ n: string }>(`SELECT count(*)::text n FROM ${name}`)
                if (Number(count.rows[0].n) !== copied) throw Error("Row count mismatch in " + name)
                console.log(name, copied)
            }
            await schema("post-data")
            await fresh.exec("ANALYZE")
        } finally {
            await Promise.all([old.close(), fresh.close()])
        }
        offline()
        if (existsSync(target)) throw Error("Destination already exists")
        renameSync(result, target)
        console.log("Verified PostgreSQL 19 database:", target)
    } finally {
        rmSync(work, { recursive: true, force: true })
    }
}

if (import.meta.main) {
    const [, , input, output] = Bun.argv
    if (!input || !output) throw Error("Usage: bun run upgrade:19 SOURCE NEW_DIRECTORY")
    await upgrade19(input, output)
}
