import { getCurrentLanguage } from "../i18n"
import { fogLabels } from "../locales/foghub"
import { showMessage } from "./modal"
import style from "../styles/foghub.css"

const paths = {
    home: "M3 10 12 3l9 7v11h-7v-7h-4v7H3z",
    games: "M8 6h8q4 0 5 7l1 5q-1 4-6-2H8q-5 6-6 2l1-5q1-7 5-7ZM6 11h4m-2-2v4m7-1h.1m2-2h.1",
    computers: "M2 4h20v13H2zM12 17v4m-5 0h10",
    profile: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21q0-7 8-7t8 7Z",
    back: "M20 12H4m7-7-7 7 7 7",
    search: "M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 15l6 6",
    add: "M12 4v16M4 12h16"
}

export function icon(key: keyof typeof paths) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`
}

const tabs = ["games", "computers", "profile"] as const
type CatalogTab = typeof tabs[number]

export class FogHub {
    readonly labels = fogLabels()
    readonly root = document.getElementById("root")!
    readonly hosts: HTMLElement
    readonly detail: HTMLElement
    readonly add: HTMLButtonElement
    readonly account: HTMLButtonElement
    readonly settings: HTMLButtonElement
    private lastFocus: HTMLElement | null = null

    constructor() {
        style.use()
        const t = this.labels
        document.documentElement.lang = getCurrentLanguage()
        const link = (tab: CatalogTab | "home") =>
            `<a href="#/${tab}" data-tab="${tab}">${icon(tab)}${t[tab]}</a>`
        this.root.innerHTML = `
            <header class="fh-bar">
                <a class="fh-brand" href="#/home" aria-label="FogHub · ${t.home}"><i></i>FogHub</a>
                <a class="fh-launch" href="#/games">${t.catalog}</a>
                <button id="fh-account">${icon("profile")}<span>${t.login}</span></button>
                <button id="fh-book" aria-label="${t.about}" title="${t.about}"></button>
                <button id="fh-settings" aria-label="${t.settings}" title="${t.settings}"></button>
            </header>
            <nav class="fh-nav" aria-label="FogHub">
                <a class="fh-back" href="#/home" aria-label="${t.back}">${icon("back")}</a>
                ${link("home")}${tabs.map(link).join("")}
            </nav>
            <main class="fh-home">
                <section id="fh-active" class="rh" hidden></section>
                <div class="fh-heading"><h1>${t.mine}</h1>
                    <button id="fh-add" class="fh-primary">${icon("add")}${t.add}</button>
                </div>
                <div id="fh-hosts"></div>
                <section class="fh-empty">
                    <div class="fh-art"></div>
                    <h2>FogHub Cloud Play</h2>
                    <a class="fh-primary" href="#/computers">${t.cloud}</a>
                    <p>${t.hint}</p>
                </section>
                <p id="fh-progress" role="status">${t.loading}</p>
            </main>
            <main class="fh-catalog">
                <h1 tabindex="-1"></h1>
                <section id="fh-games" hidden></section>
                <section id="fh-pcs" hidden></section>
                <section id="fh-rental" class="rh" hidden></section>
                <section id="fh-profile" hidden></section>
                <div class="fh-soon"><div></div>${t.soon}</div>
            </main>
            <main id="fh-detail"></main>`
        this.hosts = document.getElementById("fh-hosts")!
        this.detail = document.getElementById("fh-detail")!
        this.add = this.button("add")
        this.add.setAttribute("aria-label", t.add)
        this.account = this.button("account")
        this.settings = this.button("settings")
        this.button("book").onclick = () => showMessage(t.info)
        this.bindModalFocus()
        this.root.addEventListener("click", event => {
            const target = (event.target as Element).closest<HTMLElement>(".fh-home a, .fh-launch, .host-element>div, #fh-settings")
            if (target) this.lastFocus = target
        }, true)
    }

    // Keep focus inside Moonlight dialogs while the underlying navigation is visible.
    private bindModalFocus() {
        const overlay = document.getElementById("modal-overlay")!
        let opener: HTMLElement | null = null
        new MutationObserver(() => {
            const open = !overlay.classList.contains("modal-disabled")
            if (open && !this.root.inert) opener = document.activeElement as HTMLElement
            this.root.inert = open
            if (open) overlay.querySelector<HTMLElement>("input,button")?.focus()
            else opener?.focus({ preventScroll: true })
        }).observe(overlay, { attributes: true, attributeFilter: ["class"] })
        overlay.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                overlay.querySelector<HTMLButtonElement>("form > button:last-child, #modal-parent > button:only-of-type")?.click()
            }
        })
    }

    private button(id: string) {
        return document.getElementById("fh-" + id) as HTMLButtonElement
    }

    ready(error = false) {
        const progress = document.getElementById("fh-progress")!
        progress.hidden = !error
        if (error) progress.textContent = this.labels.error
    }

    show(page: "home" | "detail" | CatalogTab, gameView = false) {
        document.getElementById("fh-games")!.hidden = !gameView || page !== "games"
        document.getElementById("fh-pcs")!.hidden = page !== "computers"
        const catalog = page !== "home" && page !== "detail"
        this.root.dataset.page = catalog ? "catalog" : page
        for (const link of this.root.querySelectorAll<HTMLElement>("[data-tab]")) {
            if (link.dataset.tab === page) link.setAttribute("aria-current", "page")
            else link.removeAttribute("aria-current")
        }
        if (catalog) {
            const heading = this.root.querySelector<HTMLElement>(".fh-catalog h1")!
            heading.hidden = gameView
            heading.textContent = this.labels[page]
            document.getElementById("fh-profile")!.hidden = page !== "profile"
            this.root.querySelector<HTMLElement>(".fh-soon")!.hidden = gameView || page === "profile"
            this.root.querySelector(".fh-soon div")!.innerHTML = icon(page)
            heading.focus({ preventScroll: true })
        } else if (page === "home") {
            this.lastFocus?.focus({ preventScroll: true })
        }
    }
}
