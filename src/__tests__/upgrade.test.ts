import { test, expect } from "bun:test"
import { mkdtempSync, rmSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PGlite as Legacy } from "pglite18"
import { PGlite } from "@electric-sql/pglite"
import { upgrade19 } from "../scripts/upgrade19"

test("offline 18 to 19 upgrade preserves records, sequences and relations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pnd-upgrade-test-"))
    const input = join(dir, "source"),
        output = join(dir, "target")
    try {
        const old = new Legacy(input)
        try {
            await old.exec(`CREATE TABLE record (id serial primary key, value text);
   INSERT INTO record(value) SELECT 'hello' || i FROM generate_series(1,513) i;
   CREATE TABLE panel_users (id bigint primary key, ref int references record);
   INSERT INTO panel_users VALUES(9007199254740993,1);`)
            await expect(upgrade19(input, output)).rejects.toThrow()
        } finally {
            await old.close()
        }
        await upgrade19(input, output)
        expect(readFileSync(join(input, "PG_VERSION"), "utf8").trim()).toBe("18")
        await expect(upgrade19(input, output)).rejects.toThrow()
        const fresh = new PGlite(output)
        try {
            expect((await fresh.query("SHOW server_version")).rows[0]).toMatchObject({
                server_version: expect.stringMatching(/^19/),
            })
            expect(
                (await fresh.query("SELECT p.id::text, r.value FROM panel_users p JOIN record r ON r.id=p.ref")).rows,
            ).toEqual([{ id: "9007199254740993", value: "hello1" }])
            expect((await fresh.query("INSERT INTO record DEFAULT VALUES RETURNING id")).rows).toEqual([{ id: 514 }])
            await expect(fresh.exec("DELETE FROM record WHERE id=1")).rejects.toThrow()
        } finally {
            await fresh.close()
        }
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}, 60000)
