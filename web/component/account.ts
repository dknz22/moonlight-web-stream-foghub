import { buildUrl } from "../config_"
import { accountLabels as t } from "../locales/account"
import { postFogHub } from "../foghubRequest"
import { money } from "../money"
import style from "../styles/account.css"
import { MemberView } from "./member"

type Page = "login" | "confirm" | "register" | "restore" | "reset"
type Profile = { id: number, login: string, balance: number }
type Reply = { user?: Profile, challenge?: boolean, expires_in?: number, field?: string, status?: number }
const headings = { login: t.title, confirm: t.second, register: t.register, restore: t.restore, reset: t.reset }
const actions = { login: t.signIn, confirm: t.confirm, register: t.signup, restore: t.send, reset: t.reset }

async function request(action: Page | "logout" | "me", fields: Record<string, unknown> = {}) {
    const response = action === "me"
        ? await fetch(buildUrl("/api/foghub/me"), { cache: "no-store", redirect: "error" })
        : await postFogHub("auth", { ...fields, action })
    const data: Reply = await response.json().catch(() => ({}))
    return { status: response.status, data }
}

function passwordToken(text: string) {
    if (!/^https?:/i.test(text)) return text
    try { return new URL(text).searchParams.get("token")?.trim() } catch { return null }
}

function field(name: string, label: string, attributes = "", required = true) {
    return `<label class="fa-field">${label}<input name="${name}" ${attributes} ${required ? "required" : ""}></label>`
}

function fields(page: Page) {
    const login = field("login", t.login, 'autocomplete="username" autocapitalize="none" spellcheck="false"')
    const password = field("password", page === "reset" ? t.newPassword : t.password,
        `type="password" autocomplete="${page === "login" ? "current" : "new"}-password"`) +
        `<button type="button" class="fa-reveal">${t.show}</button>`
    switch (page) {
        case "login": return login + password
        case "confirm": return `<p>${t.sent}</p>` + field("code",t.code,'inputmode="numeric" pattern="[0-9]+" autocomplete="one-time-code"')
        case "restore": return `<p>${t.delivery}</p>` + login
        case "reset": return field("token", t.token, 'autocomplete="off" spellcheck="false"') + password + `<small>${t.length}</small>`
        case "register": return login + password + `<small>${t.length}</small>
            <details><summary>${t.optional}</summary>
            ${field("referral",t.referral,"",false)}${field("region",t.region,'type="number" step="1"',false)}
            <label><input type="checkbox" name="only_fh"> ${t.only}</label></details>
            <a href="https://foghub.ru/site/reg#user-align" target="_blank" rel="noopener noreferrer">${t.terms}</a>
            <label class="fa-agree"><input type="checkbox" name="align" required> ${t.agree}</label>`
    }
}

export class Account {
    private panel = document.getElementById("fh-profile")!
    private timer?: number
    private loginName = ""
    private initialized = false
    private user?: Profile
    private view = new MemberView(this.panel, () => this.restore(), () => this.logoutButton())
    private channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(buildUrl("/foghub/session")) : null

    constructor(private button: HTMLButtonElement, private signedIn: () => Promise<void>) {
        style.use()
        button.onclick = () => { location.hash = "/profile" }
        if (this.channel) this.channel.onmessage = () => location.reload()
        this.panel.textContent = t.wait
    }

    async restore() {
        try {
            const { status, data } = await request("me")
            if (status === 401) {
                if (this.user) this.leave()
                else this.form("login")
                return
            }
            if (!data.user) return this.failure(status)
            if (this.user && this.user.id !== data.user.id) return location.reload()
            await this.activate(data.user)
        } catch { this.failure(0) }
    }

    hide() {
        this.view.hide()
    }

    show() {
        if (this.user) this.view.show(this.user)
    }

    private async activate(user: Profile) {
        this.profile(user)
        if (!this.initialized) {
            try {
                await this.signedIn()
                this.initialized = true
            } catch {
                this.failure(0)
            }
        }
    }

    private leave() {
        this.channel?.postMessage("changed")
        history.replaceState(null, "", "#/profile")
        location.reload()
    }

    private failure(status: number) {
        this.view.hide()
        this.panel.innerHTML = `<p role="alert">${status === 403 ? t.denied : t.unavailable}</p>
            <button type="button" class="fa-main">${t.retry}</button>`
        this.panel.querySelector("button")!.onclick = () => this.restore()
        this.panel.append(this.logoutButton())
    }

    private logoutButton() {
        const logout = document.createElement("button")
        logout.className = "fa-logout"
        logout.textContent = t.logout
        logout.onclick = async () => {
            logout.disabled = true
            try {
                if ((await request("logout")).status === 200) return this.leave()
            } catch { /* Keep the account open if the server could not log out. */ }
            logout.disabled = false
            logout.textContent = t.unavailable + " " + t.logout
        }
        return logout
    }

    private profile(user: Profile) {
        if (!this.user) this.panel.replaceChildren()
        this.user = user
        this.loginName = ""
        this.button.querySelector("span")!.textContent = user.login
        const amount = this.button.querySelector("strong") ?? document.createElement("strong")
        amount.textContent = money(user.balance, true)
        this.button.append(amount)
        if (this.initialized && location.hash.startsWith("#/profile")) this.show()
    }

    private form(page: Page, notice = "") {
        clearTimeout(this.timer)
        this.panel.innerHTML = `<form>
            <h2>${headings[page]}</h2>
            <p class="fa-note" role="status"></p>
            ${fields(page)}
            <p class="fa-error" role="alert"></p>
            <button class="fa-main" type="submit">${actions[page]}</button>
            ${page === "login" ? `<button type="button" data-go="restore">${t.forgot}</button>
                <button type="button" data-go="register">${t.signup}</button>` :
                `${page === "restore" ? `<button type="button" data-go="reset">${t.have}</button>` : ""}
                 <button type="button" data-go="login">${t.back}</button>`}
        </form>`
        const form = this.panel.querySelector("form")!
        form.querySelector(".fa-note")!.textContent = notice
        const input = (name:string) => form.elements.namedItem(name) as HTMLInputElement | null
        const username = input("login")
        if (username) username.value = this.loginName
        for (const link of form.querySelectorAll<HTMLButtonElement>("[data-go]")) {
            link.onclick = () => {
                if (username) this.loginName = username.value.trim()
                this.form(link.dataset.go as Page)
            }
        }
        const reveal = form.querySelector<HTMLButtonElement>(".fa-reveal")
        if (reveal) reveal.onclick = () => {
            const pwd = input("password")!
            pwd.type = pwd.type === "password" ? "text" : "password"
            reveal.textContent = pwd.type === "password" ? t.show : t.hide
        }

        form.onsubmit = async event => {
            event.preventDefault()
            const submit = form.querySelector<HTMLButtonElement>("[type=submit]")!
            if (submit.disabled) return
            const error = (text: string, name?: string) => {
                form.querySelector(".fa-error")!.textContent = text
                if (name) {
                    const target = input(name)
                    const details = target?.closest("details")
                    if (details) details.open = true
                    target?.focus()
                }
            }
            const values: Record<string, unknown> = {}
            for (const [key,value] of new FormData(form)) {
                if (typeof value !== "string") continue
                if (key === "align" || key === "only_fh") values[key] = true
                else if (key === "region") {
                    if (value) values.region = Number(value)
                } else values[key] = key === "password" ? value : value.trim()
            }
            if (username) this.loginName = username.value.trim()
            if (page === "register") values.only_fh ??= false
            if (page === "register" || page === "reset") {
                const length = Array.from(input("password")!.value).length
                if (length < 8 || length > 20) return error(t.length, "password")
            }
            if (page === "reset") {
                values.token = passwordToken(String(values.token))
                if (!values.token) return error(t.invalid, "token")
            }
            error("")
            for (const button of form.querySelectorAll("button")) button.disabled = true
            submit.textContent = t.wait
            try {
                const {status, data} = await request(page, values)
                if (status === 410 || (status === 429 && page === "confirm")) return this.form("login", status === 410 ? t.expired : t.limit)
                if (status === 429) return error(t.limit)
                if (page === "login") {
                    if (status === 401) return error(t.credentials, "password")
                    if (status === 403) return error(t.denied)
                    if (status === 400 || status === 422) {
                        const code = data.status ?? status
                        const message = data.field === "password" ? t.checkPassword :
                            data.field === "login" ? t.checkLogin : t.rejected
                        return error(message + " (" + code + ")", data.field)
                    }
                }
                if (status === 422 || status === 400) {
                    return error(page === "confirm" ? t.incorrect : t.invalid, data.field)
                }
                if (status !== 200) return error(t.unavailable)
                if (data.challenge) {
                    this.form("confirm")
                    this.timer = window.setTimeout(() => this.form("login", t.expired), (data.expires_in ?? 300) * 1000)
                } else if (data.user) {
                    clearTimeout(this.timer)
                    this.channel?.postMessage("changed")
                    await this.activate(data.user)
                } else if (page === "restore") this.form("reset", t.check)
                else if (page === "reset") this.form("login", t.changed)
                else if (page === "register") this.form("login", t.registered)
                else error(t.unavailable)
            } catch { error(t.unavailable) }
            finally {
                for (const button of form.querySelectorAll("button")) button.disabled = false
                submit.textContent = actions[page]
            }
        }
    }
}
