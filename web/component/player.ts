import { element as node, button } from "./foghubUi"
import { ScreenPad } from "./screenPad"
import { buildUrl } from "../config_"
import { canResume, isPlaynite, resumeKey, rental } from "../rental"
import { playerLabels } from "../locales/player"
import { setSidebarExtended } from "./sidebar"
import type { Stream } from "../stream/index"
import type { Pipe } from "../stream/pipeline"
import css from "../styles/player.css"

export class PlayerControls {
    private t=playerLabels()
    private query=new URLSearchParams(location.search)
    readonly rented=this.query.has("rental")
    private busy=false
    private pad=new ScreenPad(()=>this.stream().getInput())
    private volume=node("input")
    private level=node("output")
    private title=node("strong","",this.t.title)
    private dialog=node("dialog","fp-dialog")

    constructor(private stream:()=>Stream, private leave:()=>void) {
        css.use()
        window.addEventListener("pagehide",()=>this.interrupted())
        document.documentElement.classList.add("fh-player")
        const toggle=document.getElementById("sidebar-button")!
        const sidebar=document.getElementById("sidebar-root")!
        const sync=()=>{
            const shown=sidebar.classList.contains("sidebar-show")
            if(shown)this.pad.reset()
            toggle.setAttribute("aria-expanded",String(shown))
            toggle.setAttribute("aria-label",shown?this.t.close:this.t.open)
            document.getElementById("sidebar-parent")!.inert=!shown
        }
        new MutationObserver(sync).observe(sidebar,{attributes:true,attributeFilter:["class"]})
        sync()
        sidebar.addEventListener("keydown",event=>{
            if(event.key==="Escape" && !this.dialog.open) {
                setSidebarExtended(false)
                toggle.focus()
            }
        })
        this.dialog.oncancel=e=>{if(this.busy)e.preventDefault()}
        for(const event of ["keydown","keyup","pointerdown","mousedown","click","touchstart","touchend"]) {
            this.dialog.addEventListener(event,e=>e.stopPropagation())
        }
        document.body.append(this.dialog)
    }

    name(title:string) { this.title.textContent=title || this.t.title }

    private gain(value:number) {
        const audio=document.querySelector<HTMLAudioElement>("audio.audio-stream")
        if(audio) {
            audio.volume=value
            return true
        }
        let pipe:Pipe|null=this.stream().getAudioPlayer()
        while(pipe) {
            if("setOutputVolume" in pipe && typeof pipe.setOutputVolume==="function") {
                pipe.setOutputVolume(value)
                return true
            }
            pipe=pipe.getBase()
        }
        return false
    }

    private resumeTimer?:number

    interrupted() {
        this.pad.close()
        this.pad.toggle.disabled=true
        clearTimeout(this.resumeTimer)
    }

    connected() {
        this.interrupted()
        const pc=Number(this.query.get("hostId")), id=Number(this.query.get("rental")), app=Number(this.query.get("appId"))
        if(pc && id && app && isPlaynite(this.title.textContent || "") && !canResume(pc,id,app)) {
            this.resumeTimer=window.setTimeout(()=>{
                try { localStorage.setItem(resumeKey,[pc,id,app].join("/")) }
                catch { /* Manual reconnect remains available. */ }
            },15000)
        }
        this.pad.toggle.disabled=false
        this.volume.disabled=false
        this.volume.dispatchEvent(new Event("input"))
    }

    menu(parent:HTMLElement, fullscreen:HTMLElement, stats:HTMLElement, bitrate:number, limit:number|null) {
        const t=this.t
        const header=node("header")
        header.append(this.title,button("×",()=>{setSidebarExtended(false);document.getElementById("sidebar-button")?.focus()},"fp-close"))
        header.lastElementChild!.setAttribute("aria-label",t.close)
        const display=node("section","fp-display")
        const shortcuts=node("div","fp-grid")
        shortcuts.append(fullscreen,stats)
        const quality=node("label","",t.bitrate)
        const rate=node("select")
        const cap=limit ?? Infinity
        const effective=Math.min(cap,bitrate)
        const values=new Set([effective,3000,5000,10000,15000,20000,30000,50000,80000])
        for(const value of [...values].filter(v=>v>0 && v<=cap).sort((a,b)=>a-b)){
            rate.add(new Option((value/1000).toLocaleString()+" "+t.unit,String(value),false,value===effective))
        }
        quality.append(rate)
        const apply=button(t.apply,()=>this.reconnect(rate.value),"fp-primary")
        apply.hidden=true
        rate.onchange=()=>{apply.hidden=Number(rate.value)===effective}
        const sound=node("label","fp-volume",t.volume)
        this.volume.type="range"
        this.volume.min="0"
        this.volume.max="100"
        this.volume.value=this.query.get("volume") ?? "100"
        this.volume.disabled=true
        this.volume.oninput=()=>{
            const v=Number(this.volume.value)
            const available=this.gain(v/100)
            this.volume.disabled=!available
            this.level.textContent=available?v+"%":t.audioOff
        }
        sound.append(this.level,this.volume)
        display.append(node("h3","",t.display),shortcuts,quality,apply,sound)
        const input=node("section","fp-input")
        input.append(node("h3","",t.input),...Array.from(parent.children),this.pad.toggle)
        const session=node("section","fp-session")
        const actions=node("div","fp-grid")
        this.actions(actions)
        session.append(node("h3","",t.session),actions)
        if(this.rented)session.append(node("small","",t.billing))
        parent.replaceChildren(header,display,input,session)
    }

    actions(parent:HTMLElement, retry=true) {
        if(retry)parent.append(button(this.t.retry,()=>this.reconnect(),"fp-retry"))
        parent.append(button(this.rented?this.t.disconnect:this.t.leave,()=>this.disconnect()))
        if(this.rented)parent.append(button(this.t.finish,()=>this.confirmFinish(),"fp-end"))
    }

    private async stop() {
        this.interrupted()
        await Promise.race([this.stream().stop().catch(()=>false),new Promise(resolve=>setTimeout(resolve,1500))])
    }

    private async disconnect() {
        if(this.busy)return
        this.busy=true
        await this.stop()
        this.leave()
    }

    private async reconnect(bitrate?:string) {
        if(this.busy)return
        this.busy=true
        const url=new URL(location.href)
        if(bitrate)url.searchParams.set("bitrate",bitrate)
        url.searchParams.set("volume",this.volume.value)
        for(const b of document.querySelectorAll<HTMLButtonElement>(".fp-retry,.fp-primary"))b.textContent=this.t.wait
        await this.stop()
        location.replace(url.href)
    }

    private confirmFinish() {
        if(this.busy || this.dialog.open)return
        const cancel=button(this.t.cancel,()=>this.dialog.close())
        const confirm=button(this.t.finish,()=>this.finish(),"fp-end")
        const prompt=node("p","",this.t.confirm)
        prompt.id="fp-question"
        this.dialog.setAttribute("aria-labelledby",prompt.id)
        this.dialog.replaceChildren(prompt,cancel,confirm)
        this.dialog.showModal()
        cancel.focus()
    }

    private async finish() {
        if(this.busy || !this.dialog.open)return
        this.busy=true
        const message=node("p","",this.t.pending)
        message.id="fp-question"
        message.setAttribute("role","status")
        this.dialog.replaceChildren(message)
        const pc=Number(this.query.get("hostId")), id=Number(this.query.get("rental"))
        const status=button(this.t.status,()=>location.replace(buildUrl("/#/rental")),"fp-primary")
        try {
            const result=await rental("finish",{pc,id})
            if(!result.closed)throw new Error()
            await this.stop()
            message.textContent=this.t.ended
        } catch {
            message.textContent=this.t.unknown
            this.busy=false
            this.dialog.append(button(this.t.cancel,()=>this.dialog.close()))
        }
        this.dialog.append(status)
        status.focus()
    }
}
