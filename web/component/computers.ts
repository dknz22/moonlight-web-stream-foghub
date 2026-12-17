import { bookmark, Computer, computers, gameDetails, library, SessionRequired } from "../catalog"
import { pcLabels as l } from "../locales/computers"
import { fogLabels } from "../locales/foghub"
import { element as el, button } from "./foghubUi"
import { cover, genres } from "./catalog"
import { icon } from "./foghub"
import style from "../styles/computers.css"
import { rentalLabels } from "../locales/rental"

const t = fogLabels()
const paths = {
    pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    refresh: "M21 4v6h-6M3 20v-6h6M4 9a9 9 0 0 1 17 1M3 14a9 9 0 0 0 17 1",
    filters: "M2 5h12m4 0h4M16 3v4M2 12h4m4 0h12M8 10v4M2 19h12m4 0h4M16 17v4",
    mark: "M6 3h12v18l-6-4-6 4z", mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6",
    apps: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    calendar: "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18"
}
function symbol(key: keyof typeof paths, title = "") {
    const node = el("span", "pc-icon " + key)
    node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`
    node.title = title
    if (title) node.setAttribute("aria-label", title)
    return node
}
function tool(key: keyof typeof paths, title: string, run: () => void) {
    const node = button("", run, "pc-" + key)
    node.title = title
    node.setAttribute("aria-label", title)
    node.append(symbol(key))
    return node
}
function search(label: string, run: () => void) {
    const box = el("label", "pc-search")
    box.innerHTML = icon("search")
    const input = el("input")
    input.type = "search"
    input.placeholder = label
    input.setAttribute("aria-label", label)
    input.oninput = run
    box.append(input)
    return { box, input }
}
function price(pc: Computer) {
    return pc.price == null ? "—" : (pc.price / 100).toLocaleString(document.documentElement.lang) + " ₽" + t.hourly
}
function modes(pc: Computer) {
    return (pc.resolution_text || "").replace(/FULLHD/gi, "FHD") + (pc.virtual_display ? "|*" : "")
}
function state(pc: Computer) {
    return el("small", pc.status === 1 ? "pc-online" : "pc-offline",
        pc.status === 1 ? t.online : pc.status === 5 ? l.busy : pc.status_text || t.offline)
}
function message(label: string, retry?: () => void) {
    const box = el("div", "pc-message", label)
    box.setAttribute("role", "status")
    if (retry) box.append(button(t.retry, retry))
    return box
}
function login() {
    const box = message(l.login)
    const link = el("a", "pc-primary", t.login)
    link.href = "#/profile"
    box.append(link)
    return box
}

function row(pc: Computer, url: string, saved: boolean, edit: () => void) {
    const line = el("div", "pc-row")
    const link = el("a", "pc-columns")
    link.href = url
    const name = el("span", "pc-name")
    name.innerHTML = icon("computers")
    const identity = el("span")
    const title = el("strong", "", pc.name)
    if (pc.merchant) title.append(el("small", "pc-merchant", " · " + pc.merchant))
    identity.append(title, state(pc))
    name.append(identity)
    const region = el("span", "pc-region", pc.region_name || "—")
    const gpu = el("span", "pc-gpu", pc.gpu || "—")
    gpu.append(el("small", "", modes(pc)))
    const features = el("span", "pc-features")
    if (pc.microphone && pc.streaming_microphone) features.append(symbol("mic", l.mic))
    if (pc.booking?.enabled) features.append(symbol("calendar", l.booking))
    if (pc.launcher) features.append(symbol("apps", pc.launcher))
    const ping = pc.ping == null ? "—" : pc.ping + " " + l.ms
    const rating = pc.rating_total == null ? "—" : "★  " + pc.rating_total.toLocaleString(document.documentElement.lang)
    link.append(name, region, gpu, el("span", "pc-cpu", pc.cpu || "—"), features,
        el("span", "pc-ping", ping), el("span", "pc-rating", rating), el("strong", "pc-price", price(pc)))
    for (const cell of link.children) if (cell !== features) (cell as HTMLElement).title = cell.textContent || ""
    const mark = tool("mark", l.saved + " · " + pc.name, edit)
    mark.setAttribute("aria-pressed", String(saved))
    line.append(link, mark)
    return line
}

function choices(labels: string[], selected: number) {
    const select = el("select")
    labels.forEach((name, i) => select.add(new Option(name, String(i))))
    select.selectedIndex = selected
    return select
}

export class Computers {
    private root = document.getElementById("fh-pcs")!
    private list = el("div", "pc-list")
    private detail = el("div", "pc-detail")
    private rows = el("div", "pc-rows")
    private count = el("span", "pc-count")
    private banner = el("a", "pc-banner")
    private header = el("div", "pc-columns pc-header")
    private query = search(l.search, () => this.render())
    private all = button(l.all, () => this.switchTab(false))
    private favorites = button(l.saved, () => this.switchTab(true))
    private region = button("", () => this.regions(), "pc-place")
    private filters = tool("filters", l.filters, () => this.options())
    private dialog = el("dialog")
    private data: Computer[] = []
    private saved?: Computer[]
    private savedError = false
    private onlySaved = false
    private signed = false
    private game = -1
    private pc = 0
    private origin = ""
    private active = false
    private loading = false
    private regionId = 0
    private limits = ["", "", ""]
    private order = 0
    private controller?: AbortController
    private detailRequest?: AbortController
    private last?: HTMLElement
    private libraryId = 0
    private libraryQuery = ""
    private libraryScroll = 0
    private libraryFocus = ""

    constructor() {
        style.use()
        const heading = el("div", "pc-heading")
        this.count.dataset.unit = l.total
        heading.append(el("h1", "", t.computers), this.count)
        const bar = el("div", "pc-bar")
        const tabs = el("div", "pc-tabs")
        tabs.append(this.all, this.favorites)
        bar.append(tabs, this.query.box, this.region, this.filters, tool("refresh", l.refresh, () => this.load()))
        l.columns.forEach(label => this.header.append(el("span", "", label)))
        this.rows.onclick = event => {
            this.last = (event.target as Element).closest("a,button") ?? undefined
        }
        this.list.append(heading, this.banner, bar, this.header, this.rows)
        this.root.append(this.list, this.detail, this.dialog)
        this.dialog.onclick = e => { if (e.target === this.dialog) this.dialog.close() }
    }

    hide() {
        const wasActive = this.active
        if (wasActive && this.pc) {
            this.libraryScroll = this.detail.querySelector(".pc-installed")?.scrollTop || 0
            this.libraryQuery = this.detail.querySelector("input")?.value || ""
        }
        this.active = false
        this.detailRequest?.abort()
        this.dialog.close()
        return wasActive
    }

    show(game: number, pc: number, signed: boolean) {
        this.active = true
        const changed = game !== this.game || signed !== this.signed
        this.signed = signed
        this.pc = pc
        this.origin = game ? "#/games/" + game + "/computers" : "#/computers"
        this.top(t.computers, pc ? this.origin : "#/games/" + game)
        this.root.classList.toggle("nested", !!game || !!pc)
        this.list.hidden = !!pc
        this.detail.hidden = !pc
        this.dialog.close()
        this.detailRequest?.abort()
        if (game !== this.game) {
            this.game = game
            this.query.input.value = ""
            this.onlySaved = false
            this.reset()
            this.last = undefined
        }
        if (changed) this.load()
        if (pc) {
            if (pc !== this.libraryId) {
                this.libraryId = pc
                this.libraryQuery = this.libraryFocus = ""
                this.libraryScroll = 0
            }
            this.openLibrary()
        }
        else if (this.last?.isConnected) this.last.focus({ preventScroll: true })
        else if (matchMedia("(min-width: 761px)").matches) this.query.input.focus()
    }

    private async load() {
        const scroll = this.rows.scrollTop
        const focus = this.rows.contains(document.activeElement) ? this.last?.closest(".pc-row")?.querySelector("a")?.hash : null
        this.controller?.abort()
        this.controller = new AbortController()
        const { signal } = this.controller
        this.loading = true
        this.saved = undefined
        this.savedError = false
        this.data = []
        this.banner.hidden = true
        this.controls()
        this.count.textContent = ""
        this.rows.replaceChildren(message(t.loading))
        try {
            const [data, game, saved] = await Promise.all([
                computers(this.game, false, signal),
                this.game ? gameDetails(this.game, signal) : undefined,
                this.signed ? computers(this.game, true, signal).catch(() => undefined) : undefined
            ])
            if (signal.aborted) return
            this.data = data
            this.saved = saved
            this.savedError = this.signed && !saved
            if (game) {
                this.banner.hidden = false
                this.banner.href = "#/games/" + game.id
                const title = el("span")
                title.append(el("strong", "", game.name), el("small", "", genres(game).join(", ")))
                this.banner.replaceChildren(cover(game), title, "›")
            }
            this.loading = false
            this.render()
            this.rows.scrollTop = scroll
            if (focus && this.active && !this.pc) this.rows.querySelector<HTMLButtonElement>(`a[href="${focus}"] + button`)?.focus({ preventScroll: true })
        } catch {
            if (!signal.aborted) this.rows.replaceChildren(message(t.catalogError, () => this.load()))
        }
    }

    private switchTab(saved: boolean) {
        this.onlySaved = saved
        this.render()
    }

    private reset() {
        this.limits = ["", "", ""]
        this.order = this.regionId = 0
    }

    private regionList() {
        const names = new Map<number, string>()
        for (const pc of this.data.concat(this.saved || [])) if (pc.region && pc.region_name) names.set(pc.region, pc.region_name)
        const list = Array.from(names).sort((a,b) => a[1].localeCompare(b[1]))
        list.unshift([0, l.regions])
        return list
    }

    private controls() {
        this.all.setAttribute("aria-pressed", String(!this.onlySaved))
        this.favorites.setAttribute("aria-pressed", String(this.onlySaved))
        this.region.replaceChildren(symbol("pin"), this.regionList().find(([id]) => id === this.regionId)?.[1] || l.regions)
        const n = this.limits.filter(Boolean).length + Number(!!this.order) + Number(!!this.regionId)
        this.filters.replaceChildren(symbol("filters"), el("span", "", l.filters + (n ? " (" + n + ")" : "")))
        this.filters.classList.toggle("filtered", !!n)
    }

    private render() {
        this.controls()
        if (this.loading) return
        this.rows.scrollTop = 0
        this.count.textContent = ""
        if (this.onlySaved && !this.signed) return this.rows.replaceChildren(login())
        if (this.onlySaved && this.savedError) return this.rows.replaceChildren(message(l.unavailable, () => this.load()))
        const query = this.query.input.value.trim().toLowerCase()
        const [ping, cost, rating] = this.limits
        const list = (this.onlySaved ? this.saved || [] : this.data).filter(pc =>
            (!query || pc.name.toLowerCase().includes(query)) &&
            (!this.regionId || pc.region === this.regionId) &&
            (!ping || (pc.ping != null && pc.ping <= Number(ping))) &&
            (!cost || (pc.price != null && pc.price <= Math.round(Number(cost) * 100))) &&
            (!rating || (pc.rating_total != null && pc.rating_total >= Number(rating))))
        const rank = (pc: Computer) => [0, pc.ping ?? Infinity, pc.price ?? Infinity, -(pc.rating_total ?? -1)][this.order]
        if (this.order) list.sort((a,b) => rank(a) - rank(b))
        this.count.textContent = String(list.length)
        const marks = new Set(this.saved?.map(pc => pc.id))
        this.rows.replaceChildren(...list.map(pc => row(pc, this.origin + "/" + pc.id, marks.has(pc.id), () => this.edit(pc))))
        if (this.savedError) this.rows.prepend(message(l.unavailable, () => this.load()))
        if (!list.length) {
            const empty = message(this.onlySaved && !this.saved?.length ? l.none : l.empty)
            empty.append(button(t.reset, () => {
                this.query.input.value = ""
                this.reset()
                this.render()
                this.query.input.focus()
            }))
            this.rows.append(empty)
        }
    }

    private modal(title: string) {
        const panel = el("div", "pc-panel")
        const head = el("div", "pc-dialog-title")
        const close = button("×", () => this.dialog.close())
        close.setAttribute("aria-label", l.cancel)
        head.append(el("strong", "", title), close)
        panel.append(head)
        this.dialog.replaceChildren(panel)
        this.dialog.setAttribute("aria-label", title)
        if (!this.dialog.open) this.dialog.showModal()
        return panel
    }

    private regions() {
        const panel = this.modal(l.columns[1])
        for (const [id,label] of this.regionList()) {
            const option = button(label, () => {
                this.regionId = id
                this.dialog.close()
                this.render()
            })
            option.setAttribute("aria-pressed", String(this.regionId === id))
            panel.append(option)
        }
    }

    private options() {
        const panel = this.modal(l.title)
        const regions = this.regionList()
        const region = choices(regions.map(r => r[1]), Math.max(0, regions.findIndex(r => r[0] === this.regionId)))
        region.setAttribute("aria-label", l.columns[1])
        panel.append(region)
        const presets = [[5,10,20,30,50,100], [20,30,40,50,70,100], [3,3.5,4,4.5,4.8,5]]
        const inputs = l.limits.map((label,i) => {
            const field = el("label", "", label)
            const input = el("input")
            input.type = "number"
            input.min = "0"
            input.max = i === 2 ? "5" : "2147483647"
            input.step = i === 0 ? "1" : "0.01"
            input.value = this.limits[i]
            input.placeholder = l.any
            const values = el("datalist")
            values.id = "pc-options-" + i
            input.setAttribute("list", values.id)
            presets[i].forEach(value => values.append(new Option(String(value))))
            field.append(input, values)
            panel.append(field)
            return input
        })
        const label = el("label", "", l.sort)
        const order = choices(l.orders, this.order)
        label.append(order)
        const actions = el("div", "pc-actions")
        actions.append(button(l.reset, () => {
            this.reset()
            this.dialog.close()
            this.render()
        }), button(l.apply, () => {
            if (inputs.some(input => !input.reportValidity())) return
            this.regionId = regions[region.selectedIndex][0]
            this.order = order.selectedIndex
            this.limits = inputs.map(input => input.value)
            this.dialog.close()
            this.render()
        }, "pc-primary"))
        panel.append(label, actions)
        region.focus()
    }

    private async edit(pc: Computer) {
        const panel = this.modal(l.saved + " · " + pc.name)
        if (!this.signed) return panel.append(login())
        const wait = message(t.loading)
        panel.append(wait)
        try {
            const initial = await bookmark(pc.id)
            if (!panel.isConnected) return
            wait.remove()
            const label = el("label", "", l.note)
            const note = el("textarea")
            note.value = initial.note
            const count = el("small")
            note.oninput = () => { count.textContent = Array.from(note.value).length + " / 200" }
            note.dispatchEvent(new Event("input"))
            label.append(note, count)
            const save = async (value: string | null) => {
                if (value && Array.from(value).length > 200) return note.focus()
                const controls = panel.querySelectorAll("button,textarea")
                controls.forEach(node => node.setAttribute("disabled", ""))
                const refresh = button(l.refresh, () => this.edit(pc))
                try {
                    const current = await bookmark(pc.id)
                    if (!this.dialog.open || !panel.isConnected) return
                    if (current.saved !== initial.saved || current.note !== initial.note) {
                        panel.append(l.conflict, refresh)
                        return
                    }
                    const result = await bookmark(pc.id, value)
                    if (result.saved !== (value !== null) || (result.saved && result.note !== value)) throw new Error()
                    if (panel.isConnected) this.dialog.close()
                    this.load()
                } catch {
                    panel.append(l.failed, refresh)
                } finally {
                    panel.querySelector("button")?.removeAttribute("disabled")
                }
            }
            panel.append(label, button(initial.saved ? l.save : l.add, () => save(note.value.trim()), "pc-primary"))
            if (initial.saved) panel.append(button(l.remove, () => save(null)))
            panel.append(button(l.cancel, () => this.dialog.close()))
            note.focus()
        } catch (error) {
            wait.replaceWith(error instanceof SessionRequired ? login() : message(l.unavailable, () => this.edit(pc)))
        }
    }

    private async openLibrary() {
        this.detailRequest?.abort()
        this.detailRequest = new AbortController()
        const { signal } = this.detailRequest
        this.detail.replaceChildren(message(t.loading))
        try {
            const pc = await library(this.pc, signal)
            if (signal.aborted) return
            const summary = el("aside")
            const meta = state(pc)
            meta.append(" · " + (pc.region_name || "—"))
            summary.append(el("strong", "", pc.name), meta, el("span", "", pc.gpu), el("span", "pc-modes", modes(pc)), el("b", "", price(pc)))
            const actions = el("div", "pc-rental")
            actions.onclick = event => {
                this.libraryFocus = (event.target as Element).closest("a")?.hash || ""
            }
            const terms = el("a", "pc-primary", rentalLabels.terms)
            terms.href = this.origin + "/" + pc.id + "/rent"
            actions.append(terms)
            if (pc.booking?.enabled) {
                const schedule = el("a", "", rentalLabels.schedule)
                schedule.href = this.origin + "/" + pc.id + "/schedule"
                schedule.prepend(symbol("calendar"))
                actions.append(schedule)
            }
            summary.append(actions)
            const body = el("div", "pc-games")
            const title = el("div", "pc-heading")
            const count = el("span")
            title.append(el("h1", "", l.library), count)
            const games = el("div", "pc-installed")
            const field = search(l.find, render)
            field.input.value = this.libraryQuery
            games.onclick = event => {
                this.libraryFocus = (event.target as Element).closest("a")?.hash || ""
            }
            function render() {
                const query = field.input.value.trim().toLowerCase()
                const matches = pc.games.filter(g => g.name?.toLowerCase().includes(query))
                count.textContent = String(matches.length)
                games.replaceChildren(...matches.map(g => {
                    const item = el("a")
                    item.href = "#/games/" + g.game_id
                    const info = el("span", "", g.name)
                    info.append(el("small", "", g.launcher_type))
                    item.append(cover({ ...g, id: g.game_id }), info)
                    return item
                }))
                if (!matches.length) games.append(message(t.noGames))
                games.scrollTop = 0
            }
            render()
            body.append(title, field.box, games)
            this.detail.replaceChildren(summary, body)
            this.top(pc.name, this.origin, true)
            games.scrollTop = this.libraryScroll
            if (this.libraryFocus) this.detail.querySelector<HTMLAnchorElement>(`a[href="${this.libraryFocus}"]`)?.focus({ preventScroll: true })
            else if (matchMedia("(min-width:761px)").matches) field.input.focus({ preventScroll: true })
        } catch {
            if (!signal.aborted) this.detail.replaceChildren(message(t.catalogError, () => this.openLibrary()))
        }
    }

    private top(title: string, href: string, refresh = false) {
        const bar = el("div", "pc-top")
        const back = el("a")
        back.href = href
        back.setAttribute("aria-label", t.back)
        back.innerHTML = icon("back")
        bar.append(back, el("span", "", title))
        if (refresh) bar.append(tool("refresh", l.refresh, () => this.openLibrary()))
        this.root.querySelector(".pc-top")?.remove()
        this.root.prepend(bar)
    }
}
