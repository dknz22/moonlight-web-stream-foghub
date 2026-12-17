import "./polyfill/index"
import { Api, apiPostHost, FetchError, apiGetHost, apiGetRole } from "./api"
import { AddHostModal } from "./component/host/add_modal"
import { HostList } from "./component/host/list"
import { showNotification } from "./component/notification"
import { showModal } from "./component/modal/index"
import { setContextMenu } from "./component/context_menu"
import { GameList } from "./component/game/list"
import { DetailedRole } from "./api_bindings"
import { getLocalStreamSettings, setLocalStreamSettings, StreamSettingsComponent } from "./component/settings_menu"
import { getCurrentLanguage, getTranslations } from "./i18n"
import { setTouchContextMenuEnabled } from "./polyfill/ios_right_click"
import { buildUrl } from "./config_"
import { setStyle as setPageStyle } from "./styles/index"
import { Account } from "./component/account"
import { FogHub } from "./component/foghub"
import { GameCatalog } from "./component/catalog"
import { Computers } from "./component/computers"
import { Rentals } from "./component/rental"

setTouchContextMenuEnabled(true)
const shell = new FogHub()
const catalog = new GameCatalog()
const pcs = new Computers()
const t = shell.labels
const I = getTranslations(getCurrentLanguage())
let app: MainApp | null = null
let account: Account
const rentals = new Rentals(() => account.restore())

function route() {
    const path = location.hash.slice(2)
    account.hide()
    rentals.hide()
    const rental = /^(?:(?:games\/([1-9]\d*)\/)?computers\/([1-9]\d*)\/(schedule|rent)|rental)$/.exec(path)
    if (rental) {
        catalog.hide()
        pcs.hide()
        shell.show("computers", true)
        document.getElementById("fh-pcs")!.hidden = true
        rentals.show(Number(rental[2] || 0), Number(rental[1] || 0), rental[3] === "schedule", !!app)
        return
    }
    const computer = /^(?:games\/([1-9]\d*)\/)?computers(?:\/([1-9]\d*))?$/.exec(path)
    if (computer) {
        catalog.hide()
        shell.show("computers", true)
        pcs.show(Number(computer[1] || 0), Number(computer[2] || 0), !!app)
        return
    }
    const returning = pcs.hide()
    const game = /^games(?:\/([1-9]\d*))?$/.exec(path)
    if (game) {
        shell.show("games", true)
        catalog.show(Number(game[1] || 0), returning)
        return
    }
    catalog.hide()
    if (/^profile(?:\/(?:settings|notifications|balance|plans|history(?:\/[1-9]\d*(?:\/review)?)?))?$/.test(path)) {
        shell.show("profile")
        if (app && path === "profile/balance") void account.restore()
        else account.show()
        return
    }

    const host = /^host\/(\d+)$/.exec(path)
    if (app && (path === "settings" || host)) {
        shell.show("detail")
        app.openDetail(host ? Number(host[1]) : null)
    } else {
        shell.show("home")
        if (app) rentals.home()
    }
}

async function startApp() {
    const api: Api = { host_url: buildUrl("/api"), bearer: null, user: null, role: null }
    let next: "add" | "settings" | null = null
    account = new Account(shell.account, async () => {
        const { role } = await apiGetRole(api, { id: null })
        app = new MainApp(api, role)
        await app.forceFetch(role)
        const action = next
        next = null
        if (action && location.hash === "#/profile") {
            location.hash = action === "settings" ? "/settings" : "/home"
            if (action === "add") shell.add.click()
        } else if (location.hash === "#/profile" && rentals.returnTo) {
            location.hash = rentals.returnTo
            rentals.returnTo = ""
        } else route()
    })
    shell.add.onclick = () => { next = "add"; location.hash = "/profile" }
    shell.settings.onclick = () => { next = "settings"; location.hash = "/profile" }
    window.addEventListener("hashchange", () => {
        if (location.hash !== "#/profile") next = null
        if (location.hash !== "#/profile") rentals.returnTo = ""
        route()
    })
    route()
    await account.restore()
    shell.ready()
}

class MainApp {
    private hostList: HostList
    private gameList: GameList | null = null
    private settings: StreamSettingsComponent

    constructor(private api: Api, role: DetailedRole) {
        shell.add.disabled = !role.permissions.allow_add_hosts
        shell.add.title = shell.add.disabled ? t.denied : t.add
        shell.add.onclick = () => this.addHost()
        shell.settings.onclick = () => { location.hash = "/settings" }

        this.hostList = new HostList(api)
        this.hostList.addHostOpenListener(event => {
            location.hash = "/host/" + event.component.getHostId()
        })
        this.hostList.mount(shell.hosts)
        const settings = getLocalStreamSettings(role.default_settings)
        settings.language = getCurrentLanguage()
        this.settings = new StreamSettingsComponent(role.permissions, settings)
        this.settings.addChangeListener(this.onSettingsChange.bind(this))

        shell.root.addEventListener("contextmenu", event => {
            if (shell.root.dataset.page === "home" || (shell.root.dataset.page === "detail" && this.gameList)) {
                setContextMenu(event, { elements: [{ name: I.index.reload, callback: () => this.forceFetch() }] })
            }
        })
    }

    openDetail(hostId: number | null) {
        const parent = shell.detail
        const actions = document.createElement("div")
        actions.className = "fh-heading"
        const back = document.createElement("a")
        back.href = "#/home"
        back.textContent = "← " + t.home
        actions.append(back)
        parent.replaceChildren(actions)
        if (hostId == null) {
            this.gameList = null
            this.settings.mount(parent)
        } else {
            const settings = document.createElement("a")
            settings.href = "#/settings"
            settings.textContent = t.settings
            actions.append(settings)
            this.gameList = new GameList(this.api, hostId, null)
            this.gameList.addForceReloadListener(() => this.forceFetch())
            this.gameList.mount(parent)
            this.refreshGameListActiveGame()
        }
        back.focus()
    }

    async forceFetch(initialRole?: DetailedRole) {
        const [{ role }] = await Promise.all([
            initialRole ? { role: initialRole } : apiGetRole(this.api, { id: null }),
            this.hostList.forceFetch(),
            this.gameList?.forceFetch()
        ])
        shell.add.disabled = !role.permissions.allow_add_hosts
        shell.add.title = shell.add.disabled ? t.denied : t.add
        if (this.gameList && !this.hostList.getHost(this.gameList.getHostId())) {
            if (location.hash.startsWith("#/host/")) location.hash = "/home"
            this.gameList = null
        }
        await this.refreshGameListActiveGame()
    }

    private async addHost() {
        const modal = new AddHostModal()

        let host = await showModal(modal);

        if (host) {
            let newHost
            try {
                newHost = await apiPostHost(this.api, host)
            } catch (e) {
                if (e instanceof FetchError) {
                    const response = e.getResponse()
                    if (response && response.status == 404) {
                        showNotification(I.index.addHostUnreachable(host.address))
                        return
                    }
                }
                throw e
            }

            this.hostList.insertList(newHost.host_id, newHost)
        }
    }

    private onSettingsChange() {
        const previousLanguage = getCurrentLanguage()
        const newSettings = this.settings.getStreamSettings()

        // store settings in localStorage
        setLocalStreamSettings(newSettings)
        // apply style
        setPageStyle(newSettings.pageStyle)

        if (previousLanguage !== newSettings.language) {
            window.location.reload()
        }
    }

    private async refreshGameListActiveGame() {
        const gameList = this.gameList
        const hostId = gameList?.getHostId()
        if (!gameList || hostId == null) {
            return
        }

        const host = this.hostList.getHost(hostId)

        let currentGame = null
        if (host != null) {
            currentGame = await host.getCurrentGame()
        } else {
            const host = await apiGetHost(this.api, { host_id: hostId })
            if (host.current_game != 0) {
                currentGame = host.current_game
            }
        }

        if (gameList === this.gameList) gameList.setActiveGame(currentGame)
    }
}

startApp()
