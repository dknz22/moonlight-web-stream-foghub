import { buildUrl } from "./config_"

// Keep status handling in each API. In particular, never retry a paid POST here.
export function postFogHub(endpoint: "auth" | "favorite" | "member" | "rental", body: object, signal?: AbortSignal) {
    return fetch(buildUrl("/api/foghub/" + endpoint), {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal,
        headers: { "Content-Type": "application/json", "X-FogHub-Request": "1" },
        body: JSON.stringify(body)
    })
}
