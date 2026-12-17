import { element, button as action } from "./foghubUi"
import { catalogPage, Game, gameDetails } from "../catalog"
import { fogLabels } from "../locales/foghub"
import { icon } from "./foghub"
import style from "../styles/catalog.css"

const t = fogLabels()

export function cover(game: Game) {
    const box = element("div", "gc-cover")
    const img = element("img")
    img.alt = ""
    img.loading = "lazy"
    img.referrerPolicy = "no-referrer"
    const urls = [game.url_image, game.url_capsule_image].filter(url => url && /^(https:\/\/|\/)/i.test(url))
    function load() {
        const url = urls.shift()
        if (!url) return img.remove()
        try {
            img.src = new URL(url, "https://foghub.ru").href
        } catch {
            load()
        }
    }
    img.onerror = load
    box.innerHTML = icon("games")
    box.append(img)
    load()
    return box
}

export function genres(game: Game) {
    return (game.tags || []).map(tag => typeof tag === "string" ? tag : tag.name).filter(Boolean)
}

function availability(game: Game) {
    const line = element("span", "gc-count")
    if (game.fh_count != null) {
        line.innerHTML = icon("computers")
        line.append(element("span", "gc-wide", t.pcs + " · " + game.fh_count),
            element("span", "gc-small", t.available(game.fh_count)))
    }
    return line
}

function gameTile(game: Game) {
    const card = element("a", "gc-tile")
    card.href = "#/games/" + game.id
    const tags = genres(game)
    card.append(cover(game), element("strong", "", game.name),
        element("span", "gc-wide", tags.join(", ")), element("span", "gc-small", tags[0]), availability(game))
    return card
}

function status() {
    const node = element("div", "gc-status")
    node.setAttribute("role", "status")
    return node
}

// Each list owns its pagination and can be discarded during an in-flight request.
class Results {
    readonly root = element("div", "gc-results")
    private grid = element("div", "gc-grid")
    private footer = status()
    private request = new AbortController()
    private observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) this.footer.querySelector<HTMLButtonElement>(".gc-more")?.click()
    }, { root: this.root, rootMargin: "200px" })

    constructor() {
        this.root.append(this.grid, this.footer)
    }

    clear() {
        this.observer.disconnect()
        this.request.abort()
        this.request = new AbortController()
        this.grid.replaceChildren()
        this.footer.replaceChildren()
        this.root.scrollTop = 0
    }

    start(params: Record<string, string>, reset?: () => void) {
        this.clear()
        const { signal } = this.request
        const seen = new Set<number>()
        let page = 1
        const load = async () => {
            this.observer.disconnect()
            const focusNext = this.footer.contains(document.activeElement)
            this.footer.textContent = t.loading
            try {
                const { items, more } = await catalogPage(params, page, signal)
                if (signal.aborted) return
                const cards = items.filter(item => !seen.has(item.id)).map(item => {
                    seen.add(item.id)
                    return gameTile(item)
                })
                this.grid.append(...cards)
                this.footer.replaceChildren()
                if (!seen.size) {
                    this.footer.append(t.noGames)
                    if (reset) this.footer.append(action(t.reset, reset))
                } else if (more && items.length) {
                    page++
                    const button = action(t.more, load)
                    button.className = "gc-more"
                    this.footer.append(button)
                    this.observer.observe(button)
                }
                if (focusNext) cards[0]?.focus()
            } catch {
                if (!signal.aborted) this.footer.replaceChildren(t.catalogError, action(t.retry, load))
            }
        }
        void load()
    }

    hint() {
        this.clear()
        this.footer.textContent = t.shortQuery
    }
}

export class GameCatalog {
    private root = document.getElementById("fh-games")!
    private list = element("div", "gc-list")
    private detail = element("div", "gc-detail")
    private results = new Results()
    private search = element("input")
    private modes = element("div", "gc-modes")
    private mode = 0
    private timer = 0
    private started = false
    private selected?: HTMLElement
    private request?: AbortController
    private back = document.querySelector<HTMLAnchorElement>(".fh-back")!

    constructor() {
        style.use()
        const header = element("div", "gc-header")
        const field = element("label", "gc-search")
        field.innerHTML = icon("search")
        this.search.type = "search"
        this.search.maxLength = 128
        this.search.placeholder = t.searchGames
        this.search.setAttribute("aria-label", t.searchGames)
        this.search.oninput = () => {
            clearTimeout(this.timer)
            this.results.clear()
            this.timer = window.setTimeout(() => this.filter(), 300)
        }
        field.append(this.search)
        header.append(element("h1", "", t.games), field)
        t.modes.forEach((name, index) => {
            const button = action(name, () => {
                if (this.mode === index) return
                this.mode = index
                button.scrollIntoView({ block: "nearest", inline: "nearest" })
                this.filter()
            })
            this.modes.append(button)
        })
        this.results.root.addEventListener("click", event => {
            this.selected = (event.target as Element).closest("a") ?? undefined
        })
        this.list.append(header, this.modes, this.results.root)
        this.root.append(this.list, this.detail)
    }

    private filter() {
        clearTimeout(this.timer)
        this.selected = undefined
        Array.from(this.modes.children).forEach((button, index) => button.setAttribute("aria-pressed", String(this.mode === index)))
        const q = this.search.value.trim()
        if (!this.mode && q && Array.from(q).length < 3) return this.results.hint()
        this.results.start({ kind: "games", mode: String(this.mode), q }, () => {
            this.search.value = ""
            this.mode = 0
            this.modes.scrollLeft = 0
            this.filter()
            this.search.focus()
        })
    }

    hide() {
        this.request?.abort()
        this.back.href = "#/home"
    }

    show(id: number, returning: boolean) {
        this.hide()
        this.list.hidden = !!id
        this.detail.hidden = !id
        if (!id) {
            this.detail.replaceChildren()
            if (!this.started) this.filter()
            this.started = true
            if (!this.selected && this.back.offsetWidth) this.search.focus({ preventScroll: true })
            this.selected?.focus({ preventScroll: true })
            this.selected?.scrollIntoView({ block: "nearest" })
            return
        }
        this.request = new AbortController()
        const { signal } = this.request
        this.back.href = "#/games"
        const link = element("a", "gc-return")
        link.href = this.back.href
        link.innerHTML = icon("back")
        link.append(t.gameDetails)
        const message = status()
        this.detail.replaceChildren(link, message)
        this.detail.scrollTop = 0
        const back = link.offsetWidth ? link : this.back
        back.focus({ preventScroll: true })
        const load = async () => {
            message.textContent = t.loading
            try {
                const game = await gameDetails(id, signal)
                if (signal.aborted) return
                message.replaceWith(this.info(game))
                if (returning && document.activeElement === back) this.detail.querySelector<HTMLAnchorElement>('.gc-find')?.focus()
            } catch {
                if (!signal.aborted) message.replaceChildren(t.catalogError, action(t.retry, load))
            }
        }
        void load()
    }

    private info(game: Game) {
        const card = element("article", "gc-info")
        const body = element("div", "gc-body")
        const tags = element("div", "gc-tags")
        tags.append(...genres(game).map(name => element("span", "", name)))
        const find = element("a", "gc-find", t.findPCs)
        find.href = "#/games/" + game.id + "/computers"
        body.append(element("h1", "", game.name), tags, availability(game), find, element("div", "gc-description", game.description))
        card.append(cover(game), body)
        return card
    }
}
