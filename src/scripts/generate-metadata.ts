import { ArgType, type NativeFunction } from "@tryforge/forgescript"
import { functions } from "../functions"
import { events } from "../events"
import { SortType, DataType, VariableType } from "../util/types"
import { mkdir } from "node:fs/promises"

const enums = { SortType, DataType, VariableType }
const enumToArray = (value: object) => Object.keys(value).filter((key) => Number.isNaN(Number(key)))
const descriptions = (functions as NativeFunction[]).map((fn) => ({
    ...fn.data,
    execute: undefined,
    category: fn.name.includes("Suggestion") ? "suggestion" : undefined,
    output:
        fn.data.output === undefined
            ? undefined
            : (Array.isArray(fn.data.output) ? fn.data.output : [fn.data.output]).map((value) =>
                  typeof value === "number" ? ArgType[value] : value,
              ),
    args: fn.data.args?.map((arg) => ({
        ...arg,
        type: ArgType[arg.type],
        enum: undefined,
        enumName: Object.entries(enums).find(([, value]) => value === arg.enum)?.[0],
    })),
}))
await mkdir("metadata", { recursive: true })
for (const [name, value] of Object.entries({
    functions: descriptions,
    events: events.map((event) => ({ ...event.data, listener: undefined })),
    enums: Object.fromEntries(Object.entries(enums).map(([name, value]) => [name, enumToArray(value)])),
    paths: { functions: "src/functions", events: "src/events" },
})) {
    await Bun.write(`metadata/${name}.json`, JSON.stringify(value))
}
