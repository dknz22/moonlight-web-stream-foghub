import { postFogHub } from "./foghubRequest"
import { buildUrl } from "./config_"

export interface Game {
    id: number
    name: string
    url_image?: string
    url_capsule_image?: string
    tags?: (string | { name: string })[]
    fh_count?: number
    description?: string
}

export interface Computer {
    id: number
    name: string
    region_name?: string
    status_text?: string
    gpu?: string
    cpu?: string
    price?: number
    merchant?: string
    status?: number
    region?: number
    ping?: number
    rating_total?: number
    resolution_text?: string
    virtual_display?: boolean
    microphone?: boolean
    streaming_microphone?: boolean
    booking?: { enabled: boolean }
    launcher?: string
}

async function request(params: Record<string, string>, signal: AbortSignal) {
    const response = await fetch(buildUrl("/api/foghub/catalog?") + new URLSearchParams(params), { signal })
    if (!response.ok) throw new Error("Catalog unavailable")
    return response.json()
}

export async function gameDetails(id: number, signal: AbortSignal): Promise<Game> {
    const { game } = await request({ kind: "game", id: String(id) }, signal)
    if (game?.id !== id || !game.name) throw new Error("Invalid game")
    return game
}

export async function catalogPage(params: Record<string, string>, page: number, signal: AbortSignal) {
    const { items, pagination, _meta } = await request({ ...params, page: String(page) }, signal)
    const more = pagination?.more ?? (_meta?.currentPage === page && Number.isInteger(_meta.pageCount)
        ? page < _meta.pageCount : undefined)
    if (typeof more !== "boolean" || !Array.isArray(items) ||
        items.some(item => !Number.isSafeInteger(item?.id) || item.id <= 0 || !item.name)) {
        throw new Error("Invalid catalog page")
    }
    return { items: items as Game[], more }
}

export async function library(id: number, signal: AbortSignal) {
    const pc = await request({ kind: "library", id: String(id) }, signal)
    if (pc?.id !== id || !Array.isArray(pc.games)) throw new Error("Invalid library")
    return pc as Computer & { games: { game_id: number, name: string, url_capsule_image?: string, launcher_type?: string }[] }
}

export class SessionRequired extends Error {}

async function favorite(body: object, signal?: AbortSignal) {
    const response = await postFogHub("favorite", body, signal)
    if (response.status === 401) throw new SessionRequired()
    if (!response.ok) throw new Error("Favorite unavailable")
    return response.json()
}

export function bookmark(id: number, note?: string | null): Promise<{ saved: boolean, note: string }> {
    return favorite({ action: note === undefined ? "read" : note === null ? "remove" : "save", id, comment: note })
}

// FogHub can move a PC between pages while its availability changes.
export async function computers(game: number, saved: boolean, signal: AbortSignal, stable = false): Promise<Computer[]> {
    const rows = new Map<number, Computer>()
    let total: number | undefined
    let changed = false
    for (let page = 1; ; page++) {
        const { items, _meta } = saved
            ? await favorite({ action: "list", game, page, stable }, signal)
            : await request({ kind: "computers", id: String(game), page: String(page), mode: stable ? "1" : "0" }, signal)
        if (!Array.isArray(items) || !Number.isInteger(_meta?.pageCount) || _meta.currentPage !== page ||
            items.some(pc => !Number.isSafeInteger(pc?.id) || !pc.name)) throw new Error("Invalid PC page")
        if (total !== undefined && total !== _meta.totalCount) changed = true
        total = _meta.totalCount
        for (const pc of items) {
            if (rows.has(pc.id)) changed = true
            if (pc.ping != null) pc.ping = Math.max(4, pc.ping)
            rows.set(pc.id, pc)
        }
        if (page >= _meta.pageCount) {
            if (changed || (total != null && total !== rows.size)) {
                if (stable) throw new Error("Catalog changed")
                const current = await computers(game, saved, signal, true)
                const ids = new Set(current.map(pc => pc.id))
                for (const pc of current) rows.set(pc.id, pc)
                return Array.from(rows.values()).filter(pc => ids.has(pc.id))
            }
            return Array.from(rows.values())
        }
    }
}
