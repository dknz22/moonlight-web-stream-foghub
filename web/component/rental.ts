import { canResume, isPlaynite, resumeKey, Active, Booking, Quote, RentalError, Schedule, day, hour, midnight, rental, rentalStreamUrl, slots } from "../rental"
import { rentalLabels as t } from "../locales/rental"
import { accountLabels as a } from "../locales/account"
import { pcLabels } from "../locales/computers"
import { getCurrentLanguage } from "../i18n"
import { element as el, link, button } from "./foghubUi"
import { money } from "../money"
import { icon } from "./foghub"
import style from "../styles/rental.css"

const lang=getCurrentLanguage()
const dateFormat = new Intl.DateTimeFormat(lang,{timeZone:"Europe/Moscow",day:"numeric",month:"short",weekday:"short"})
const clockFormat = new Intl.DateTimeFormat(lang,{timeZone:"Europe/Moscow",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
const date=(stamp:number)=>dateFormat.format(stamp*1000)
const clock=(stamp:number)=>clockFormat.format(stamp*1000)
const stamp=(seconds:number)=>date(seconds)+" · "+clock(seconds)

function streamLink(pc:number,id:number,app:number,title:string,action:string) {
    const play=link(rentalStreamUrl(pc,id,app),action,"rh-primary")
    play.setAttribute("aria-label",action+" · "+title)
    if (!window.matchMedia("(display-mode: standalone)").matches) {
        play.target="_blank"
        play.rel="noopener noreferrer"
    }
    return play
}
function pair(label:string,value:string) {
    const row=el("div","rh-pair")
    row.append(el("span","",label),el("b","",value))
    return row
}
function heading(name:string,subtitle:string) {
    const box=el("div","rh-summary")
    box.append(el("strong","",name),el("span","",subtitle))
    return box
}
function note(text:string,warning=false) {
    const node=el("p",warning?"rh-alert":"",text)
    node.setAttribute("role","status")
    return node
}
function errorText(error:unknown,fallback:string) {
    if (error instanceof RentalError) {
        if (error.status===401) return a.session
        if (error.status===403) return a.denied
        if (error.status===409) return t.changed
        if (error.status===429) return a.limit
        if (error.status===400 || error.status===422) return a.invalid
    }
    return fallback
}
function choose(label:string,options:[number,string][],selected:number) {
    const box=el("label","",label)
    const input=el("select")
    for (const [value,name] of options) input.add(new Option(name,String(value),false,value===selected))
    box.append(input)
    return {box,input}
}
function dialog(parent:HTMLElement,title:string) {
    const modal=el("dialog")
    modal.setAttribute("aria-label",title)
    const body=el("div","rh-stack")
    body.append(el("h3","",title))
    modal.append(body)
    modal.onclose=()=>modal.remove()
    parent.append(modal)
    return {modal,body}
}

class Calendar {
    private date:number
    private own=false
    private days:[number,string][]
    constructor(private root:HTMLElement,private pc:number,private data:Schedule,private reload:()=>void) {
        this.date=midnight(data.now+hour)
        this.days=[]
        for (let d=this.date;d<=midnight(data.now)+data.rules.days*day;d+=day) {
            this.days.push([d,(d===midnight(data.now)?t.now+" · ":"")+date(d)])
        }
        this.render()
    }

    private render(message="") {
        const {rules,items,name}=this.data
        const title=heading(name,t.zone)
        this.root.replaceChildren(title)
        if (!rules.enabled) return this.root.append(note(t.disabled))
        const tabs=el("div","rh-actions")
        for (const mine of [false,true]) {
            const tab=button(mine?t.mine:t.day,()=>{this.own=mine;this.render()})
            tab.setAttribute("aria-pressed",String(this.own===mine))
            tabs.append(tab)
        }
        this.root.append(tabs)
        if (message) this.root.append(note(message))
        if (!rules.can_book) this.root.append(note(t.viewOnly))
        const entries=el("div","rh-entries")
        if (!this.own && this.days.length) {
            const select=choose(t.date,this.days,this.date)
            select.input.onchange=()=>{
                this.date=Number(select.input.value)
                this.render()
                this.root.querySelector("select")?.focus()
            }
            this.root.append(select.box)
        }
        const rows=items.filter(r=>this.own ? r.own : r.start<this.date+day && r.end>this.date)
        const times=rows.map(r=>({time:r.start,entry:this.row(r)}))
        if (!this.own) {
            const free=slots(this.data,this.date,1)
            for (let i=0;i<free.length;i++) {
                const start=free[i]
                while (free[i+1]===free[i]+hour) i++
                const end=free[i]+hour
                const entry=el("div","rh-slot free")
                const name=el("strong","",clock(start)+" – "+(end===this.date+day?"24:00":clock(end)))
                name.append(el("small","",t.available))
                entry.append(name)
                if (rules.can_book) entry.append(button(t.book,()=>this.editor(start)))
                times.push({time:start,entry})
            }
        }
        times.sort((a,b)=>a.time-b.time)
        if (!times.length) entries.append(note(this.own?t.empty:t.noSlots))
        else entries.append(...times.map(item=>item.entry))
        this.root.append(entries,pair(t.maximum,String(rules.max_length)),pair(t.late,rules.delay+" "+t.min),pair(t.penalty,money(rules.penalty*100)))
    }

    private row(row:Booking) {
        const node=el("div","rh-slot"+(row.own?" own":""))
        const name=el("strong","",stamp(row.start)+" – "+(midnight(row.end)===midnight(row.start)?clock(row.end):stamp(row.end)))
        name.append(el("small","",row.own?t.own:t.taken))
        node.append(name)
        if (row.own && row.status===1) {
            if (this.days.length) node.append(button(t.edit,()=>this.editor(row.start,row)))
            node.append(button(t.cancel,()=>{
                const {modal,body}=dialog(this.root,t.cancel+"?")
                body.append(heading(this.data.name,t.zone),pair(t.start,stamp(row.start)),pair(t.until,stamp(row.end)),
                    button(t.keep,()=>modal.close()),button(t.cancel,()=>this.commit(modal,row),"rh-danger"))
                modal.showModal()
            }))
        }
        return node
    }

    private editor(start:number,original?:Booking) {
        const {rules}=this.data
        const {modal,body}=dialog(this.root,original?t.edit:t.book)
        const selected=choose(t.date,this.days,midnight(start))
        const duration=choose(t.length,Array.from({length:rules.max_length},(_,i)=>[i+1,String(i+1)] as [number,string]),original?.length||1)
        const time=choose(t.start,[],0)
        const summary=note("")
        const submit=button(original?t.save:t.book,()=>{
            if (!time.input.value) return
            this.date=Number(selected.input.value)
            this.commit(modal,original,Number(time.input.value),Number(duration.input.value))
        },"rh-primary")
        const showEnd=()=>{
            submit.disabled=!time.input.value
            summary.textContent=time.input.value ? t.until+" · "+stamp(Number(time.input.value)+Number(duration.input.value)*hour) : t.noSlots
        }
        const update=()=>{
            const previous=Number(time.input.value)||start
            time.input.replaceChildren()
            for (const value of slots(this.data,Number(selected.input.value),Number(duration.input.value),original?.id)) {
                time.input.add(new Option(clock(value),String(value),false,value===previous))
            }
            showEnd()
        }
        selected.input.onchange=duration.input.onchange=update
        time.input.onchange=showEnd
        update()
        body.append(heading(this.data.name,t.zone),selected.box,duration.box,time.box,summary,
            pair(t.late,rules.delay+" "+t.min),pair(t.penalty,money(rules.penalty*100)),submit,button(pcLabels.cancel,()=>modal.close()))
        modal.showModal()
    }

    private async commit(modal:HTMLDialogElement,original?:Booking,start?:number,length?:number) {
        if (!modal.open) return
        modal.close()
        this.root.replaceChildren(note(a.wait))
        try {
            this.data=await rental(start?"book":"cancel",{pc:this.pc,rules:this.data.rules,original,start,length})
            this.render(start?t.saved:t.cancelled)
        } catch(e) {
            this.root.replaceChildren(note(errorText(e,t.unknown),true),button(pcLabels.refresh,this.reload))
        }
    }
}

export class Rentals {
    private root=document.getElementById("fh-rental")!
    private active=document.getElementById("fh-active")!
    private request?:AbortController
    private refreshTimer?:number
    private pending?: Promise<unknown>
    returnTo=""

    constructor(private refreshAccount:()=>Promise<void>) {
        style.use()
        window.addEventListener("storage",event=>{
            if(event.key===resumeKey && !document.hidden && !this.pending && !this.active.hidden) void this.home()
        })
        document.addEventListener("visibilitychange",()=>{
            if (document.hidden || this.pending) return
            if (!this.active.hidden && this.root.hidden) void this.home()
            if (location.hash==="#/rental" && !this.root.hidden && !this.root.querySelector("dialog") && this.root.querySelector(".rh-summary")) {
                void this.show(0,0,false,true)
            }
        })
    }

    hide() {
        this.request?.abort()
        clearTimeout(this.refreshTimer)
        this.root.querySelector("dialog")?.close()
        this.root.replaceChildren()
        this.root.hidden=this.active.hidden=true
    }

    private async resumeCard(card:HTMLElement,item:Active["items"][number],signal:AbortSignal) {
        const {pc_id:pc,id}=item
        try {
            const {apps,current}=await rental("apps",{pc,id},signal)
            if(signal.aborted)return
            const app=apps.find(a=>a.id===current && isPlaynite(a.title))
            if(current && app && canResume(pc,id,current)) {
                card.append(streamLink(pc,id,current,app.title,t.continueGame))
            } else if(app || (!current && apps.some(a=>isPlaynite(a.title)))) {
                card.append(note(t.waitPlaynite))
            }
        } catch {
            if(!signal.aborted)card.append(note(t.appsFailed,true),button(a.retry,()=>this.home()))
        }
    }

    private async trackWrite<T>(operation: Promise<T>) {
        this.pending = operation
        try {
            return await operation
        } finally {
            this.pending = undefined
            void this.refreshAccount()
        }
    }

    // A route change may cancel reads, but a paid operation must settle before
    // the next screen reads the list of sessions. Its own caller handles errors.
    private async waitForWrite(signal: AbortSignal) {
        if (this.pending) await this.pending.catch(() => {})
        return !signal.aborted
    }

    async home() {
        this.request?.abort()
        this.request=new AbortController()
        const {signal}=this.request
        try {
            if (!await this.waitForWrite(signal)) return
            const result=await rental("active",{},signal)
            if (signal.aborted) return
            this.active.hidden=!result.items.length && !result.uncertain
            this.active.replaceChildren()
            if (result.uncertain) this.active.append(note(t.pending,true))
            for (const item of result.items) {
                const card=heading(t.active+" · "+item.pc_name,[item.game_name,item.date_start].filter(Boolean).join(" · "))
                this.active.append(card)
                if(item.ready && item.paired && !result.uncertain && !this.pending) {
                    void this.resumeCard(card,item,signal)
                }
            }
            this.active.append(link("#/rental",t.check,"rh-primary"))
        } catch {
            if (!signal.aborted) {
                this.active.hidden=false
                this.active.replaceChildren(note(a.unavailable),button(a.retry,()=>this.home()))
            }
        }
    }

    async show(pc:number,game:number,schedule:boolean,signed:boolean) {
        this.hide()
        this.root.hidden=false
        this.request=new AbortController()
        const {signal}=this.request
        const reload=()=>this.show(pc,game,schedule,signed)
        const bar=el("div","rh-bar")
        const previous=link(pc?location.hash.slice(0,location.hash.lastIndexOf("/")):"#/home","")
        previous.innerHTML=icon("back")
        previous.setAttribute("aria-label",t.back)
        const refresh=button("↻",reload)
        refresh.setAttribute("aria-label",pcLabels.refresh)
        bar.append(previous,el("h1","",schedule?t.schedule:pc?t.terms:t.active),refresh)
        const body=el("div","rh-stack rh-body")
        this.root.replaceChildren(bar,body)
        previous.focus({preventScroll:true})
        if (!signed) {
            const login=link("#/profile",a.signIn,"rh-primary")
            login.onclick=()=>{this.returnTo=location.hash}
            body.append(note(t.sign),login)
            return
        }
        body.append(note(a.wait))
        try {
            if (!await this.waitForWrite(signal)) return
            if (schedule) {
                const data=await rental("schedule",{pc},signal)
                if (!signal.aborted) new Calendar(body,pc,data,reload)
            } else if (pc) {
                const {active,quote}=await rental("terms",{pc,game},signal)
                if (!signal.aborted) this.terms(body,pc,game,quote,active)
            } else {
                const active=await rental("active",{},signal)
                if (signal.aborted) return
                this.sessions(body,active,signal)
                if (active.items.some(s=>!s.ready) && !this.pending) {
                    this.refreshTimer=window.setTimeout(()=>{if (!body.querySelector("dialog") && !this.pending) reload()},15000)
                }
            }
        } catch(e) {
            if (!signal.aborted) body.replaceChildren(note(errorText(e,a.unavailable),true),button(a.retry,reload))
        }
    }

    private terms(body:HTMLElement,pc:number,game:number,q:Quote,active:Active) {
        const name=q.pc.name
        const title=heading(name,[q.pc.region_name,q.pc.gpu,q.pc.cpu].filter(Boolean).join(" · "))
        if (q.game.name) title.append(el("b","",[q.game.name,q.game.launcher_type].filter(Boolean).join(" · ")))
        const minutes=q.price ? Math.max(0,Math.floor(q.balance*60/q.price)) : Infinity
        const bonus=q.bonus_minutes || 0
        let spend=!!q.use_bonus && bonus>0
        const total=pair(t.total,"")
        const choices=el("div","rh-actions")
        const start=button(t.review,()=>{
            if (!this.pending) this.confirm(body,pc,game,q,spend)
        },"rh-primary")
        const low=note(t.noTime,true)
        const update=()=>{
            const time=minutes+(spend?bonus:0)
            total.querySelector("b")!.textContent=q.price ? time+" "+t.min : t.free
            start.disabled=time<1 || !!this.pending
            low.hidden=time>=1
            Array.from(choices.children).forEach((btn,i)=>btn.setAttribute("aria-pressed",String((i===0)===spend)))
        }
        choices.append(button(t.spend,()=>{spend=true;update()}),button(t.earn,()=>{spend=false;update()}))
        body.replaceChildren(title,pair(t.hourly,money(q.price)),pair(t.funds,money(q.balance)),
            pair(t.time,q.price?minutes+" "+t.min:t.free),pair(t.bonus,String(bonus)))
        if (bonus>0) body.append(choices)
        body.append(total)
        if (active.items.length || active.uncertain || this.pending) {
            body.append(note(active.items.length?t.already:t.pending,true),link("#/rental",t.check,"rh-primary"))
        } else if (q.pc.status!==1 || !q.address || q.requires_pin!==true || q.resume!==false || !q.game_id ||
            !Number.isInteger(q.bonus_minutes) || (q.insecure && !q.allow_insecure)) {
            body.append(note(q.pc.status===5?t.busy:t.unavailable,true))
        } else {
            if (q.insecure) body.append(note(t.insecure,true))
            body.append(note(t.billing),low,start)
            update()
        }
        body.append(link("#/profile/plans",t.topup))
    }

    private confirm(body:HTMLElement,pc:number,game:number,q:Quote,bonus:boolean) {
        const {modal,body:content}=dialog(body,t.startAsk)
        const confirm=button(t.confirm,async()=>{
            if (this.pending || !modal.open) return
            confirm.disabled=true
            modal.close()
            body.replaceChildren(note(t.connecting))
            try {
                await this.trackWrite(rental("start",{pc,game,quote:q,bonus}))
                if (body.isConnected) location.hash="/rental"
            } catch(e) {
                if (e instanceof RentalError && e.status===424) {
                    body.replaceChildren(note(t.failed,true),button(a.retry,()=>this.show(pc,game,false,true)))
                    return
                }
                body.replaceChildren(note(errorText(e,t.pending),true),link("#/rental",t.check),link("#/profile/history",t.history))
            }
        },"rh-primary")
        content.append(heading(q.pc.name,q.game.name||""),pair(t.hourly,money(q.price)))
        if (q.bonus_minutes) content.append(note(bonus?t.spend:t.earn))
        content.append(note(t.billing,true))
        if (q.insecure) content.append(note(t.insecure,true))
        content.append(note(t.automatic),confirm,button(pcLabels.cancel,()=>modal.close()))
        modal.showModal()
    }

    private async applications(container:HTMLElement,pc:number,id:number,signal:AbortSignal) {
        container.replaceChildren(note(a.wait))
        try {
            const {apps,current}=await rental("apps",{pc,id},signal)
            if (signal.aborted) return
            const list=el("ul","rh-apps")
            for (const app of apps) {
                const item=el("li")
                const title=el("b","",app.title)
                item.append(title)
                if (current && current!==app.id) {
                    item.append(el("span","",t.otherApp))
                } else {
                    const ready=isPlaynite(app.title) && canResume(pc,id,app.id)
                    const action=current?(ready?t.resume:t.reconnect):t.launch
                    item.append(streamLink(pc,id,app.id,app.title,action))
                }
                list.append(item)
            }
            container.replaceChildren(el("strong","",t.apps))
            if(apps.some(app=>isPlaynite(app.title) && (!current || (current===app.id && !canResume(pc,id,current))))) {
                container.append(note(t.waitPlaynite))
            }
            if (current && !apps.some(app=>app.id===current)) container.append(note(t.missingApp,true))
            container.append(apps.length?list:note(t.noApps))
        } catch {
            if (signal.aborted) return
            const retry=button(a.retry,()=>this.applications(container,pc,id,signal))
            container.replaceChildren(note(t.appsFailed,true),retry)
        }
    }

    private sessions(body:HTMLElement,active:Active,signal:AbortSignal) {
        body.replaceChildren()
        if (active.uncertain || this.pending) body.append(note(t.pending,true))
        else if (!active.items.length) body.append(note(t.none))
        for (const s of active.items) {
            const card=heading(s.pc_name,s.game_name||"")
            card.append(pair(t.started,s.date_start),note(s.ready?t.ready:t.preparing),note(t.billing))
            card.append(link("#/profile/history/"+s.id,t.detail),button(t.finish,()=>{
                const {modal,body:content}=dialog(body,t.endAsk)
                content.append(heading(s.pc_name,s.date_start),button(pcLabels.cancel,()=>modal.close()),button(t.finish,async()=>{
                    if (this.pending || !modal.open) return
                    modal.close()
                    body.replaceChildren(note(a.wait))
                    try {
                        const result=await this.trackWrite(rental("finish",{pc:s.pc_id,id:s.id}))
                        if (!result.closed) throw new Error()
                        body.replaceChildren(note(t.ended),link("#/profile/history/"+s.id,t.detail),link("#/profile/balance",a.balance))
                    } catch(e) {
                        body.replaceChildren(note(errorText(e,t.closeUnknown),true),button(t.check,()=>this.show(0,0,false,true)))
                    }
                },"rh-danger"))
                modal.showModal()
            },"rh-danger"))
            if (!s.paired) card.append(note(t.unpaired,true))
            else if (s.ready) {
                const apps=el("section","rh-stack")
                apps.setAttribute("aria-live","polite")
                card.append(apps)
                void this.applications(apps,s.pc_id,s.id,signal)
            }
            body.append(card)
        }
        body.append(link("#/profile/history",t.history))
    }
}
