import { postFogHub } from "./foghubRequest"
import { buildUrl } from "./config_"
import { Computer } from "./catalog"
import { Session } from "./member"

export interface Booking {
    id:number
    start:number
    end:number
    length:number
    own:boolean
    status:number
}
export interface Schedule {
    name:string
    now:number
    rules:{enabled:boolean, can_book:boolean, days:number, max_length:number, delay:number, penalty:number}
    items:Booking[]
}
export interface Quote {
    pc:Computer
    game:{name?:string, launcher_type?:string}
    game_id:number
    price:number
    balance:number
    bonus_minutes:number
    use_bonus:boolean
    insecure:boolean
    allow_insecure:boolean
    resume:boolean
    requires_pin:boolean
    address?:string
}
export interface Active {
    items:(Session & {ready:boolean,paired?:boolean})[]
    uncertain:boolean
}
interface Responses {
    schedule:Schedule
    book:Schedule
    cancel:Schedule
    terms:{quote:Quote,active:Active}
    active:Active
    apps:{current:number,apps:{id:number,title:string}[]}
    start:Active
    finish:{closed:boolean}
}

export class RentalError extends Error {
    constructor(readonly status:number) { super("FogHub rental") }
}

export async function rental<K extends keyof Responses>(action:K, args:object, signal?:AbortSignal):Promise<Responses[K]> {
    const response = await postFogHub("rental", { ...args, action }, signal)
    if (!response.ok) throw new RentalError(response.status)
    return response.json()
}

export const hour=3600

export function rentalStreamUrl(pc:number, session:number, app:number) {
    const query=new URLSearchParams({hostId:String(pc),appId:String(app),rental:String(session)})
    return buildUrl("/stream.html?"+query)
}
export const day=24*hour
export function midnight(seconds:number) {
    return Math.floor((seconds+3*hour)/day)*day-3*hour
}
export function slots(data:Schedule, date:number, length:number, exclude=0) {
    const first=(Math.floor(data.now/hour)+1)*hour
    if (date>midnight(data.now)+data.rules.days*day || length<1 || length>data.rules.max_length) return []
    const starts:number[]=[]
    for (let start=Math.max(date,first); start<date+day; start+=hour) {
        const end=start+length*hour
        if (!data.items.some(row=>row.id!==exclude && row.start<end && row.end>start)) starts.push(start)
    }
    return starts
}

export const isPlaynite=(title:string)=>/\bplaynite\b/i.test(title)
export const resumeKey="fh.playnite"
export function canResume(pc:number,id:number,app:number) {
    try { return localStorage.getItem(resumeKey)===[pc,id,app].join("/") }
    catch { return false }
}
