import { emptyGamepadState } from "../stream/gamepad"
import type { StreamInput } from "../stream/input"
import { playerLabels } from "../locales/player"
import { showNotification } from "./notification"
import { setSidebarExtended } from "./sidebar"

export class ScreenPad {
    readonly toggle=document.createElement("button")
    private root=document.createElement("div")
    private id:number|null=null
    private state=emptyGamepadState()
    private held=new Map<number,HTMLElement>()
    private heartbeat?:number

    constructor(private input:()=>StreamInput) {
        this.toggle.textContent=playerLabels().pad
        this.toggle.disabled=true
        this.toggle.setAttribute("aria-pressed","false")
        this.toggle.onclick=()=>this.id===null?this.open():this.close()
        this.root.className="fp-pad"
        for(const event of ["touchstart","touchmove","touchend","touchcancel","mousedown","mousemove","mouseup","contextmenu","click","keydown","keyup"]) {
            this.root.addEventListener(event,e=>{e.stopPropagation(); if(event==="contextmenu")e.preventDefault()})
        }
        for(const side of ["left","right"] as const) {
            const group=document.createElement("div")
            group.className="fp-"+side
            const controls = side === "left" ? [
                ["leftTrigger","LT"], ["lb","LB"], ["back","View"], ["up","↑"],
                ["left","←"], ["right","→"], ["down","↓"], ["lsClk","L3"]
            ] as const : [
                ["play","Menu"], ["rb","RB"], ["rightTrigger","RT"], ["y","Y"],
                ["x","X"], ["b","B"], ["a","A"], ["rsClk","R3"]
            ] as const
            for (const [key,label] of controls) {
                const b=document.createElement("button")
                b.textContent=label
                b.dataset.key=key
                this.bind(b,(_,pressed)=>{
                    if(key==="leftTrigger" || key==="rightTrigger")this.state[key]=Number(pressed)
                    else this.state.buttonFlags[key]=pressed
                })
                group.append(b)
            }
            const stick=document.createElement("div")
            stick.className="fp-stick"
            const knob=document.createElement("span")
            stick.append(knob)
            this.bind(stick,(event,pressed)=>{
                const rect=stick.getBoundingClientRect()
                const x=pressed && event?event.clientX-rect.left-rect.width/2:0
                const y=pressed && event?event.clientY-rect.top-rect.height/2:0
                const radius=rect.width*0.32
                const scale=Math.max(radius,Math.hypot(x,y),1)
                this.state[side==="left"?"leftStickX":"rightStickX"]=x/scale
                this.state[side==="left"?"leftStickY":"rightStickY"]=y/scale
                knob.style.transform="translate("+x/scale*radius+"px,"+y/scale*radius+"px)"
            },true)
            group.append(stick)
            this.root.append(group)
        }
        window.addEventListener("blur",()=>this.reset())
        window.addEventListener("resize",()=>this.reset())
        document.addEventListener("visibilitychange",()=>this.reset())
    }

    private bind(el:HTMLElement,update:(e:PointerEvent|null,down:boolean)=>void,stick=false) {
        if(!stick) {
            const key=(e:KeyboardEvent)=>{
                if(e.key!==" " && e.key!=="Enter")return
                e.preventDefault()
                if(e.repeat || this.id===null)return
                const pressed=e.type==="keydown"
                el.classList.toggle("pressed",pressed)
                update(null,pressed)
                this.send()
            }
            el.onkeydown=el.onkeyup=key
            el.onblur=()=>{
                if(el.classList.contains("pressed") && !Array.from(this.held.values()).includes(el)) {
                    el.classList.remove("pressed")
                    update(null,false)
                    this.send()
                }
            }
        }
        el.onpointerdown=e=>{
            e.preventDefault()
            if(el.classList.contains("pressed") || this.id===null)return
            el.setPointerCapture(e.pointerId)
            this.held.set(e.pointerId,el)
            el.classList.add("pressed")
            update(e,true)
            this.send()
        }
        if(stick)el.onpointermove=e=>{
            if(this.held.get(e.pointerId)!==el)return
            update(e,true)
            this.send()
        }
        el.onpointerup=el.onpointercancel=el.onlostpointercapture=(e:PointerEvent)=>{
            if(this.held.get(e.pointerId)!==el)return
            this.held.delete(e.pointerId)
            el.classList.remove("pressed")
            update(e,false)
            this.send()
        }
    }

    private send() {
        if(this.id!==null)this.input().sendController(this.id,this.state)
    }

    reset() {
        if(this.id===null)return
        this.held.clear()
        this.root.querySelectorAll(".pressed").forEach(el=>el.classList.remove("pressed"))
        this.root.querySelectorAll("span").forEach(el=>el.style.transform="")
        this.state=emptyGamepadState()
        this.send()
    }

    private open() {
        this.id=this.input().connectScreenPad()
        if(this.id===null)return showNotification(playerLabels().padUnavailable)
        this.toggle.setAttribute("aria-pressed","true")
        document.body.append(this.root)
        setSidebarExtended(false)
        // The WebRTC controller channel is unreliable. Repeat releases as well as presses.
        this.heartbeat=window.setInterval(()=>this.send(),100)
    }

    close() {
        if(this.id===null)return
        clearInterval(this.heartbeat)
        this.reset()
        this.input().disconnectScreenPad(this.id)
        this.id=null
        this.root.remove()
        this.toggle.setAttribute("aria-pressed","false")
    }
}
