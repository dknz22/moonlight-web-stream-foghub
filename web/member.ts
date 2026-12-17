import { postFogHub } from "./foghubRequest"
import { accountLabels as a } from "./locales/account"

export interface Session {
    id: number
    pc_id: number
    pc_name: string
    game_id?: number
    game_name?: string
    status: number
    status_text: string
    date_start: string
    date_end?: string
    income_gamer?: number
    has_review?: boolean
}
export interface Operation {
    date_in: string
    type_text: string
    value: number
    description?: string
}
export interface Plan { id: number, price: number, bonus: number }
export interface Review { rating?: number, message?: string, answer?: string }
export interface Checkout { provider: string, url: string, amount: number }
export type Preferences = Record<string, boolean | string | number | null>
export interface Page<T> { items: T[], meta: { currentPage: number, pageCount: number, totalCount: number } }
type Data = {
    settings: Preferences, notifications: Preferences, operations: Page<Operation>, history: Page<Session>,
    choices: Page<Pick<Session, "pc_id" | "pc_name" | "game_id" | "game_name">>,
    plans: Page<Plan>, pay: Checkout, session: Session, review: Review, rate: Review
}

export async function member<K extends keyof Data>(action: K, fields: object, signal?: AbortSignal): Promise<Data[K]> {
    const response = await postFogHub("member", { ...fields, action }, signal)
    if (!response.ok) {
        const status = response.status
        throw new Error(status === 401 ? a.session : status === 403 ? a.denied : status === 429 ? a.limit :
            status === 400 || status === 422 ? a.invalid : a.unavailable)
    }
    return response.json()
}
