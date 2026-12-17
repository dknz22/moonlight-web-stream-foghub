import { element as el, button, link as anchor } from "./foghubUi"
import { money } from "../money"
import { icon } from "./foghub"
import { member, Session, Preferences, Operation, Checkout } from "../member"
import { getCurrentLanguage } from "../i18n"
import { memberLabels as t } from "../locales/member"
import { accountLabels as a } from "../locales/account"
import { pcLabels as pc } from "../locales/computers"
import { fogLabels } from "../locales/foghub"
import style from "../styles/member.css"
import { rentalLabels } from "../locales/rental"

const back = fogLabels().back
const lang = getCurrentLanguage()
const signs = {
    history: "M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M12 7v5l4 2",
    settings: "M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4",
    notifications: "M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0M12 1v2",
    refresh: "M21 4v6h-6M3 20v-6h6M4 9a9 9 0 0 1 17 1M3 14a9 9 0 0 0 17 1",
    logout: "M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
    filters: "M2 5h12m4 0h4M16 3v4M2 12h4m4 0h12M8 10v4M2 19h12m4 0h4M16 17v4"
}

function glyph(name: keyof typeof signs) {
    const node = el("span","mv-icon")
    node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${signs[name]}"/></svg>`
    return node
}
function link(path:string, label:string, cls="") {
    return anchor("#/profile" + (path ? "/" + path : ""), label, cls)
}
function field(name:string, type:string, label:string, value="") {
    const box = el("label","fa-field",label)
    const input = el("input")
    input.type = type
    input.name = name
    input.value = value
    box.append(input)
    return {box,input}
}
function select(label:string, name:string, options:string[]) {
    const box = el("label","fa-field",label)
    const node = el("select")
    node.name = name
    options.forEach((text,i)=>node.add(new Option(text,i ? String(i) : "")))
    box.append(node)
    return {box,node}
}
function balance(label:string, value:string) {
    const card = el("div","mv-money")
    const caption = el("div","",label)
    caption.append(el("strong","",value))
    card.append(caption)
    return card
}
function status(s:Session) {
    return t.statuses[s.status] || s.status_text || "—"
}
function date(value:string) {
    const [day,time] = (value || "").split(/[ T]/)
    const raw = day.includes(".") ? day.split(".").reverse().join("-") : day
    const stamp = new Date(raw + "T12:00:00")
    return { day: isNaN(stamp.getTime()) ? day : stamp.toLocaleDateString(lang,{day:"numeric",month:"long",year:"numeric"}), time }
}
function sessionLink(s:Session, recent=false) {
    const node = link("history/"+s.id,"","mv-row")
    const title = el("span","",s.pc_name || "—")
    if (!recent) {
        title.append(el("small","",s.game_name || "—"))
        const image = el("span","mv-round")
        image.innerHTML = icon("computers")
        title.prepend(image)
    }
    node.append(title,el("span","",recent ? s.date_start?.slice(0,16) : date(s.date_start).time),
        el("span",s.status===2 ? "mv-done" : "",status(s)),el("b","",money(s.income_gamer)))
    return node
}
function operation(op:Operation) {
    const row = el("div","mv-op")
    const picture = el("span","mv-round")
    if (op.value>0) picture.textContent = "↓"
    else picture.innerHTML = icon("games")
    const label = el("div","",op.type_text)
    label.append(el("small","",date(op.date_in).time))
    if (op.description && op.description!==op.type_text) label.append(el("small","",op.description))
    row.append(picture,label,el("b",op.value>0?"mv-credit":"",(op.value>0?"+":"")+money(op.value)))
    return row
}
function notice() {
    const box = el("p","mv-note")
    box.setAttribute("role","status")
    return box
}
function failure(e:unknown) {
    return e instanceof Error && [a.invalid,a.limit,a.session,a.denied].includes(e.message) ? e.message : a.unavailable
}

type User = { login:string, balance:number }
type ListKind = "history"|"operations"
type ListState = {page:number, filters:Record<string,string|number>, scroll:number, focus:string}
const emptyList = ():ListState=>({page:1,filters:{},scroll:0,focus:""})

export class MemberView {
    private request?: AbortController
    private path = ""
    private lists = { history:emptyList(), operations:emptyList() }
    private checkout?: Checkout
    private awaitingReturn = false
    private paying = false
    private uncertain = false
    private planId?: number
    private lastLink = ""
    private source = "history"

    constructor(private panel:HTMLElement, private refresh:()=>Promise<void>, private logout:()=>HTMLButtonElement) {
        style.use()
        window.addEventListener("focus",()=>{
            if (!this.awaitingReturn || !this.panel.classList.contains("mv")) return
            this.awaitingReturn = false
            this.checkout = undefined
            this.lists.operations = emptyList()
            if (this.path==="plans") location.hash="/profile/balance"
            else void this.refresh()
        })
        panel.addEventListener("click",event=>{
            const target = (event.target as Element).closest("a")
            if (!target) return
            if (this.path==="") this.lastLink = target.hash
            if (/^#\/profile\/history\/\d+$/.test(target.hash) && !this.path.includes("/")) {
                this.source = this.path
                this.lists.history.focus = target.hash
            }
        })
    }

    hide() {
        this.request?.abort()
        if (this.panel.classList.contains("mv")) {
            const list = this.panel.querySelector(".mv-scroll")
            if (list) this.lists[this.path==="balance" ? "operations":"history"].scroll = list.scrollTop
            this.panel.querySelector("dialog")?.close()
            this.panel.replaceChildren()
            this.panel.classList.remove("mv")
            delete this.panel.dataset.view
        }
    }

    async show(user:User) {
        this.hide()
        this.request = new AbortController()
        const {signal} = this.request
        const path = this.path = location.hash.slice("#/profile/".length)
        const [, number, review] = path.split("/")
        const id = Number(number)
        const view = review ? "review" : id ? "session" : path
        const panel = this.panel
        panel.replaceChildren()
        panel.classList.add("mv")
        panel.dataset.view = view || "home"
        const body = el("div","mv-body")
        if (view) {
            const title = view==="balance" ? a.balance : t[view as "settings"|"notifications"|"history"|"session"|"review"|"plans"]
            const parent = review ? "history/"+id : id ? this.source : view==="plans" ? "balance" : ""
            const bar = el("div","mv-bar")
            const previous = link(parent,"")
            previous.innerHTML = icon("back")
            previous.setAttribute("aria-label",back)
            const reload = button("",()=>this.refresh())
            reload.setAttribute("aria-label",pc.refresh)
            reload.append(glyph("refresh"))
            bar.append(previous,el("h3","",title),reload)
            panel.append(bar)
        }
        panel.append(body)
        body.append(notice())
        body.firstElementChild!.textContent = a.wait
        const retry = ()=>this.show(user)
        try {
            if (!view) return this.home(body,user,signal)
            if (view==="settings" || view==="notifications") await this.settings(body,view,signal)
            else if (view==="balance" || view==="history") await this.list(body,view==="balance"?"operations":"history",user,signal)
            else if (view==="plans") await this.plans(body,signal)
            else await this.detail(body,id,!!review,signal)
            if (signal.aborted) return
            const focus = view==="history" ? this.lists.history.focus : ""
            const target = focus ? body.querySelector<HTMLElement>(`a[href="${focus}"]`) : null
            target?.focus({preventScroll:true})
        } catch(e) {
            if (!signal.aborted) body.replaceChildren(failure(e),button(a.retry,retry))
        }
    }

    private home(body:HTMLElement,user:User,signal:AbortSignal) {
        const grid = el("div","mv-grid")
        const left = el("div")
        const wallet = link("balance","","mv-wallet")
        wallet.append(balance(a.balance,money(user.balance,true)))
        const menu = el("div","mv-menu")
        for (const key of ["history","settings","notifications"] as const) {
            const item = link(key,t[key],"mv-"+key)
            item.prepend(glyph(key))
            menu.append(item)
        }
        const refresh = button(a.refresh,()=>{refresh.disabled=true;void this.refresh()})
        refresh.prepend(glyph("refresh"))
        const logout = this.logout()
        logout.prepend(glyph("logout"))
        menu.append(refresh,logout)
        left.append(wallet,menu)
        const recent = el("section","mv-recent")
        const head = el("div","mv-heading")
        head.append(el("strong","",t.recent),link("history",t.all+"  ›"))
        const rows = el("div","",a.wait)
        recent.append(head,rows)
        grid.append(left,recent)
        body.replaceChildren(el("h2","",user.login),grid)
        const load = async()=>{
            try {
                const data = await member("history",{page:1},signal)
                rows.replaceChildren(...data.items.slice(0,3).map(s=>sessionLink(s,true)))
                if (!data.items.length) rows.textContent = t.empty
            } catch(e) {
                if (!signal.aborted) rows.replaceChildren(failure(e),button(a.retry,load))
            }
        }
        void load()
        if (this.lastLink) body.querySelector<HTMLElement>(`a[href="${this.lastLink}"]`)?.focus({preventScroll:true})
    }

    private async settings(body:HTMLElement,kind:"settings"|"notifications",signal:AbortSignal) {
        const data = await member(kind,{},signal)
        const form = el("form","mv-form")
        const group = el("div","mv-menu")
        const profile = kind==="settings"
        const keys = profile ? ["resume","only_fh","with_2fa"] :
            ["notify_favorite_pc","notify_favorite_game","notify_save","notify_cloud_save","notify_session","notify_pc_offline"]
        const captions = profile ? [t.resume,a.only,t.factor] : t.flags
        const region = field("region","number",a.region,String(data.region??""))
        const interval = field("interval","number",t.interval,String(data.interval??""))
        interval.input.required = true
        const password = field("password","password",a.newPassword+" ("+t.optional+")")
        password.input.autocomplete = "new-password"
        if (profile) form.append(region.box)
        let section = group
        const switches = keys.map((key,i)=>{
            if (!profile && i%2===0) {
                section = el("div","mv-menu")
                form.append(el("strong","",t.groups[i/2]),section)
            }
            const label = el("label","mv-toggle",captions[i])
            const input = el("input")
            input.type = "checkbox"
            input.name = key
            input.checked = !!data[key]
            label.append(input)
            section.append(label)
            return input
        })
        if (profile) form.append(group,interval.box,password.box)
        const note = notice()
        const save = el("button","mv-primary",t.save)
        form.append(note,save)
        body.replaceChildren(form)
        form.onsubmit = async event=>{
            event.preventDefault()
            if (save.disabled) return
            const changes:Preferences = {}
            switches.forEach(input=>{if(input.checked!==!!data[input.name])changes[input.name]=input.checked})
            if (profile) {
                for (const input of [region.input,interval.input]) {
                    if (input.value!==String(data[input.name]??"")) changes[input.name] = input.value ? Number(input.value) : null
                }
                const value = password.input.value
                if (value && (Array.from(value).length<8 || Array.from(value).length>20)) { note.textContent=a.length; return }
                if (value) changes.password = value
            }
            if (!Object.keys(changes).length) return
            save.disabled = true
            note.textContent = a.wait
            try {
                const updated = await member(kind,{changes})
                delete changes.password
                if (Object.keys(changes).some(key=>String(updated[key]??"")!==String(changes[key]??""))) throw new Error()
                Object.assign(data,updated)
                password.input.value = ""
                note.textContent = t.saved
                save.disabled = false
            } catch(e) {
                note.textContent = failure(e)===a.unavailable ? t.uncertain : failure(e)
                save.disabled = failure(e)===a.unavailable
            }
        }
    }

    private async list(body:HTMLElement,kind:ListKind,user:User,signal:AbortSignal) {
        const state = this.lists[kind]
        const history = kind==="history"
        const result = await member(kind,{page:state.page,...state.filters},signal)
        if (signal.aborted) return
        const {currentPage,pageCount,totalCount} = result.meta
        if (!Number.isInteger(currentPage) || !Number.isInteger(pageCount)) throw new Error()
        state.page = currentPage
        body.replaceChildren()
        if (!history) {
            const card = balance(t.available,money(user.balance,true))
            card.append(link("plans",t.topup,"mv-primary"))
            body.append(card)
        }
        const head = el("div","mv-heading")
        const n = Object.keys(state.filters).length
        const filters = button(pc.filters+(n?" ("+n+")":""),()=>this.filter(kind,user,signal))
        filters.prepend(glyph("filters"))
        head.append(el("strong","",history?t.history+" · "+totalCount:t.operations),filters)
        if (history) {
            const reload = button("",()=>this.show(user),"mv-history-refresh")
            reload.append(glyph("refresh"))
            reload.setAttribute("aria-label",pc.refresh)
            head.append(reload)
        }
        const scroll = el("div","mv-scroll")
        let day = ""
        for (const row of result.items) {
            const current = date("date_start" in row ? row.date_start : row.date_in).day
            if (current!==day) {
                day = current
                scroll.append(el("div","mv-date",day))
                if (history) {
                    const columns = el("div","mv-row mv-cols")
                    for (const label of [t.computer,t.time,t.status,t.cost]) columns.append(el("span","",label))
                    scroll.append(columns)
                }
            }
            scroll.append("date_start" in row ? sessionLink(row) : operation(row))
        }
        if (!result.items.length) scroll.append(el("p","",t.empty))
        const go = (page:number)=>{
            state.page = page
            state.focus = ""
            this.show(user)
            state.scroll = 0
        }
        const pager = el("div","mv-heading mv-pager")
        const prev = button(back,()=>go(currentPage-1))
        const next = button(t.next,()=>go(currentPage+1))
        prev.disabled = currentPage<=1
        next.disabled = currentPage>=pageCount
        pager.append(prev,t.page(currentPage,Math.max(pageCount,1)),next)
        body.append(head,scroll,pager)
        scroll.scrollTop = state.scroll
    }

    private filter(kind:ListKind,user:User,signal:AbortSignal) {
        const state = this.lists[kind]
        const dialog = el("dialog")
        const form = el("form","mv-form")
        const title = el("div","mv-heading")
        title.append(el("strong","",pc.filters),button(pc.cancel,()=>dialog.close()))
        form.append(title)
        const fill = (node:HTMLInputElement|HTMLSelectElement)=>node.value=String(state.filters[node.name]??"")
        let loadChoices: (()=>Promise<void>) | undefined
        if (kind==="history") {
            const status = select(t.status,"status",t.statuses)
            const start = field("date_start","date",t.from)
            const end = field("date_end","date",t.to)
            const machine = select(t.computer,"pc_id",[t.statuses[0]])
            const game = select(t.game,"game_id",[t.statuses[0]])
            form.append(status.box,start.box,end.box,machine.box,game.box)
            start.input.onchange = ()=>end.input.min = start.input.value
            end.input.onchange = ()=>start.input.max = end.input.value
            const load = async()=>{
                const loading = notice()
                machine.node.disabled = game.node.disabled = true
                loading.textContent = a.wait
                form.append(loading)
                const names = [new Map<number,string>(),new Map<number,string>()]
                try {
                    for (let page=1;dialog.open;page++) {
                        const data = await member("choices",{page},signal)
                        for (const s of data.items) {
                            if (s.pc_id) names[0].set(s.pc_id,s.pc_name)
                            if (s.game_id && s.game_name) names[1].set(s.game_id,s.game_name)
                        }
                        if (!Number.isInteger(data.meta.pageCount)) throw new Error()
                        if (page>=data.meta.pageCount) break
                    }
                    for (const [i,node] of [machine.node,game.node].entries()) {
                        Array.from(names[i]).sort((a,b)=>String(a[1]).localeCompare(b[1])).forEach(([id,label])=>node.add(new Option(label,String(id))))
                        fill(node)
                        node.disabled = false
                    }
                    loading.remove()
                } catch {
                    loading.replaceChildren(a.unavailable,button(a.retry,()=>{loading.remove();void load()}))
                }
            }
            loadChoices = load
        } else {
            form.append(select(t.type,"kind",t.types).box,field("date_in","date",t.date).box)
        }
        for(const node of form.querySelectorAll<HTMLInputElement|HTMLSelectElement>("input,select")) fill(node)
        const actions = el("div","mv-heading")
        const apply = (filters:ListState["filters"])=>{
            dialog.close()
            this.lists[kind] = {...emptyList(),filters}
            this.show(user)
        }
        actions.append(button(pc.reset,()=>apply({})),el("button","mv-primary",pc.apply))
        form.append(actions)
        form.onsubmit = event=>{
            event.preventDefault()
            const filters:ListState["filters"] = {}
            for (const key of ["pc_id","game_id"]) {
                if (state.filters[key] && form.querySelector(`select[name="${key}"]:disabled`)) filters[key]=state.filters[key]
            }
            for (const [key,value] of new FormData(form)) if (value) filters[key] = key.startsWith("date_") ? String(value) : Number(value)
            apply(filters)
        }
        dialog.append(form)
        this.panel.append(dialog)
        dialog.onclose = ()=>dialog.remove()
        dialog.showModal()
        void loadChoices?.()
    }

    private async detail(body:HTMLElement,id:number,review:boolean,signal:AbortSignal) {
        const s = await member("session",{id},signal)
        const card = el("section","mv-summary")
        card.append(el("strong","",s.pc_name),el("small","",s.game_name||""),el("span","",status(s)))
        body.replaceChildren(card)
        if (!review || s.status!==2) {
            for (const [label,value] of [[t.start,s.date_start],[t.end,s.date_end],[t.cost,money(s.income_gamer)]]) {
                const row = el("div","mv-pair")
                row.append(el("span","",label),el("b","",value||"—"))
                body.append(row)
            }
            if (s.status===2) body.append(link("history/"+id+"/review",s.has_review?t.review:t.rate,"mv-primary"))
            if (s.status===1) {
                const active = el("a","mv-primary",rentalLabels.active)
                active.href = "#/rental"
                body.append(active)
            }
            return
        }
        const original = await member("review",{id},signal)
        const stars = el("div","mv-stars")
        let rating = original.rating||0
        const choose = (n:number)=>{
            rating = n
            Array.from(stars.children).forEach((star,i)=>{
                star.classList.toggle("lit",i<n)
                star.setAttribute("aria-pressed",String(i+1===n))
            })
        }
        for (let i=1;i<=5;i++) {
            const star = button("★",()=>choose(i))
            star.setAttribute("aria-label",t.rating+" "+i)
            stars.append(star)
        }
        choose(rating)
        const label = el("label","fa-field",t.comment)
        const text = el("textarea")
        text.value = original.message||""
        const count = el("small")
        text.oninput = ()=>count.textContent = Array.from(text.value).length+" / 2000"
        text.dispatchEvent(new Event("input"))
        label.append(text,count)
        const note = notice()
        const save = button(t.saveReview,async()=>{
            const message = text.value.trim()
            if (!rating || Array.from(message).length>2000) {note.textContent=a.invalid;return}
            save.disabled = true
            note.textContent = a.wait
            try {
                const current = await member("review",{id},signal)
                if (current.rating!==original.rating || current.message!==original.message) {note.textContent=t.changed;return}
                const result = await member("rate",{id,rating,message})
                if (result.rating!==rating || (result.message||"")!==message) throw new Error()
                Object.assign(original,result)
                note.textContent=t.saved
                save.disabled=false
            } catch(e) {
                note.textContent=failure(e)===a.unavailable?t.uncertain:failure(e)
                save.disabled=failure(e)===a.unavailable
            }
        },"mv-primary")
        body.append(el("strong","",t.rating),stars,label)
        if (original.answer) body.append(el("strong","",t.answer),el("p","",original.answer))
        body.append(note,save)
    }

    private async plans(body:HTMLElement,signal:AbortSignal) {
        const {items} = await member("plans",{},signal)
        if (signal.aborted) return
        if (!items.length) {body.textContent=t.empty;return}
        let plan = items.find(p=>p.id===this.planId)||items[0]
        const card = balance(t.amount,"")
        const grid = el("div","mv-plans")
        const email = field("email","email",t.receipt+" ("+t.optional+")")
        const footer = el("div","mv-checkout")
        const due = el("div","mv-heading",t.due)
        const amount = el("strong")
        due.append(amount)
        const note = notice()
        const submit = button(t.pay,async()=>{
            if (!email.input.reportValidity() || this.paying || this.checkout || this.uncertain) return
            this.planId = plan.id
            this.paying = true
            for (const tile of grid.querySelectorAll("button")) tile.disabled=true
            email.input.disabled=true
            submit.disabled = true
            note.textContent = a.wait
            try {
                this.checkout = await member("pay",{plan_id:plan.id,email:email.input.value.trim()||undefined})
            } catch(e) {
                this.uncertain = failure(e)===a.unavailable
                note.textContent = this.uncertain ? t.paymentUnknown : failure(e)
            } finally {
                this.paying = false
                if (signal.aborted) {
                    if (this.path==="plans" && this.panel.classList.contains("mv")) void this.refresh()
                } else render()
            }
        },"mv-primary")
        const render = ()=>{
            const locked = !!this.checkout || this.paying || this.uncertain
            card.querySelector("strong")!.textContent=money((plan.price+plan.bonus)*100)
            amount.textContent=money((this.checkout?.amount??plan.price)*100)
            grid.replaceChildren(...items.map(p=>{
                const tile=button(money(p.price*100),()=>{plan=p;this.planId=p.id;render();grid.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus()})
                if (p.bonus) tile.append(el("small","",t.bonus+" "+money(p.bonus*100)))
                tile.setAttribute("aria-pressed",String(p===plan))
                tile.disabled=locked
                return tile
            }))
            email.input.disabled=locked
            submit.disabled=locked
            footer.replaceChildren(due,note,submit)
            if (this.checkout) {
                const checkout=this.checkout
                const url = new URL(checkout.url)
                if (url.protocol!=="https:" || url.username || url.password) throw new Error()
                const pay=el("a","mv-primary",t.provider+" · "+checkout.provider)
                pay.href=checkout.url
                pay.onclick=()=>{this.awaitingReturn=true}
                pay.target="_blank"
                pay.rel="noopener noreferrer"
                note.textContent=(checkout.amount===plan.price?"":t.mismatch+" ")+t.verify
                submit.replaceWith(pay)
            }
            if (this.uncertain) note.textContent=t.paymentUnknown
            if (this.uncertain || this.checkout) footer.append(button(t.check,()=>{
                this.checkout=undefined
                this.uncertain=false
                this.lists.operations=emptyList()
                location.hash="/profile/balance"
            }))
        }
        render()
        body.replaceChildren(card,el("strong","",t.choose),grid,email.box,footer)
    }
}
