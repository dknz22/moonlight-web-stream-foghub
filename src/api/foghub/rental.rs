//! FogHub schedule and rental operations. No host credentials are returned to the browser.
use super::{
    App, Data, Error, FOG_COOKIE, FogHub, HttpRequest, HttpResponse, Json, Value, cookie_id, json,
    unavailable,
};
use actix_web::cookie::time::{Date, Month, OffsetDateTime};
use reqwest::RequestBuilder;
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    time::Instant,
};

use super::apollo::{Identity, Pending};
use crate::api::bindings::PairStatus;
use crate::app::{AppError, host::HostId, user::AuthenticatedUser};
use moonlight_common::tokio::MoonlightClient;
use std::sync::Arc;
use tokio::time::{Duration, timeout};

struct Binding {
    pc: u64,
    session: u64,
    identity: Arc<Identity>,
    created: Instant,
}
type Reply = Result<Value, HttpResponse>;
const HOUR: i64 = 3600;
const MSK: i64 = 3 * HOUR;

#[derive(Default)]
pub(super) struct Guards {
    bindings: Mutex<HashMap<u64, Binding>>,
    busy: Mutex<HashSet<u64>>,
    starts: Mutex<HashMap<u64, (u64, Instant)>>,
}
struct Write<'a>(&'a Guards, u64);
impl Drop for Write<'_> {
    fn drop(&mut self) {
        self.0
            .busy
            .lock()
            .expect("FogHub rental lock poisoned")
            .remove(&self.1);
    }
}
fn changed() -> HttpResponse {
    HttpResponse::Conflict().finish()
}
fn invalid() -> HttpResponse {
    HttpResponse::BadRequest().finish()
}
fn unknown() -> HttpResponse {
    HttpResponse::GatewayTimeout().finish()
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Action {
    Schedule {
        pc: u64,
    },
    Book {
        pc: u64,
        rules: Value,
        original: Option<Value>,
        start: i64,
        length: u32,
    },
    Cancel {
        pc: u64,
        rules: Value,
        original: Value,
    },
    Terms {
        pc: u64,
        game: u64,
    },
    Start {
        pc: u64,
        game: u64,
        quote: Value,
        bonus: bool,
    },
    Apps {
        pc: u64,
        id: u64,
    },
    Active,
    Finish {
        pc: u64,
        id: u64,
    },
}

fn pick(value: &Value, keys: &[&str]) -> Value {
    let mut result = json!({});
    for &key in keys {
        if let Some(v) = value.get(key) {
            result[key] = v.clone()
        }
    }
    result
}

fn timestamp(value: &str) -> Option<i64> {
    let numbers = value
        .split(['.', ' ', ':'])
        .map(str::parse::<u16>)
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let [day, month, year, h, m, s] = numbers[..] else {
        return None;
    };
    let date = Date::from_calendar_date(
        i32::from(year),
        Month::try_from(u8::try_from(month).ok()?).ok()?,
        day.try_into().ok()?,
    )
    .ok()?;
    Some(
        date.with_hms(h.try_into().ok()?, m.try_into().ok()?, s.try_into().ok()?)
            .ok()?
            .assume_utc()
            .unix_timestamp()
            - MSK,
    )
}

fn booking(row: &Value, pc: u64) -> Reply {
    let length = row["length"]
        .as_u64()
        .filter(|n| *n > 0 && *n <= u32::MAX as u64)
        .ok_or_else(unavailable)?;
    let start = row["date_start"]
        .as_str()
        .and_then(timestamp)
        .ok_or_else(unavailable)?;
    let end = if row["date_end"].is_null() {
        start + length as i64 * HOUR
    } else {
        row["date_end"]
            .as_str()
            .and_then(timestamp)
            .ok_or_else(unavailable)?
    };
    if row["pc_id"] != pc
        || row["id"].as_u64().unwrap_or_default() == 0
        || !row["is_own"].is_boolean()
        || !row["status"].is_u64()
        || end <= start
    {
        return Err(unavailable());
    }
    Ok(
        json!({"id":row["id"],"own":row["is_own"],"status":row["status"],"start":start,"end":end,"length":length}),
    )
}

fn free(rows: &[Value], skip: u64, start: i64, length: u32) -> bool {
    let end = start + i64::from(length) * HOUR;
    rows.iter().all(|row| {
        row["id"] == skip
            || row["end"].as_i64().is_some_and(|x| x <= start)
            || row["start"].as_i64().is_some_and(|x| x >= end)
    })
}

struct Client<'a> {
    device: Option<(String, String)>,
    hub: &'a FogHub,
    owner: u64,
    token: &'a str,
    base: &'a str,
}
impl Client<'_> {
    fn get(&self, path: &str) -> RequestBuilder {
        self.hub.client.get(format!("{}{path}", self.base))
    }
    async fn send(&self, request: RequestBuilder) -> Reply {
        FogHub::response(request.bearer_auth(self.token), "member").await
    }
    async fn schedule(&self, pc: u64) -> Reply {
        let d = self.send(self.get("pc/view").query(&[("id", pc)])).await?;
        let info = &d["pc"];
        let b = &info["booking"];
        if d["result"] != "success" || pc == 0 || info["id"] != pc || !b["enabled"].is_boolean() {
            return Err(unavailable());
        }
        let mut rules = pick(b, &["enabled", "days", "max_length", "delay", "penalty"]);
        rules["can_book"] = json!(b["can_book"] == true && d["can_book"] == true);
        let mut rows = Vec::new();
        if b["enabled"] == true {
            if ["days", "max_length", "delay", "penalty"]
                .iter()
                .any(|k| !b[*k].is_u64())
            {
                return Err(unavailable());
            }
            let mut ids = HashSet::new();
            for page in 1u64.. {
                let d = self
                    .send(self.get("pc/bookings").query(&[
                        ("id", pc),
                        ("page", page),
                        ("per-page", 24),
                    ]))
                    .await?;
                let meta = &d["_meta"];
                let pages = meta["pageCount"].as_u64().ok_or_else(unavailable)?;
                if meta["currentPage"] != page {
                    return Err(changed());
                }
                let items = d["items"].as_array().ok_or_else(unavailable)?;
                for item in items {
                    let row = booking(item, pc)?;
                    if !ids.insert(row["id"].as_u64().ok_or_else(unavailable)?) {
                        return Err(changed());
                    }
                    rows.push(row);
                }
                if page >= pages {
                    if meta["totalCount"] != rows.len() {
                        return Err(changed());
                    }
                    break;
                }
                if items.is_empty() {
                    return Err(changed());
                }
            }
        }
        Ok(
            json!({"rules":rules,"items":rows,"name":info["name"],"now":OffsetDateTime::now_utc().unix_timestamp()}),
        )
    }

    async fn change(
        &self,
        pc: u64,
        rules: Value,
        original: Option<Value>,
        slot: Option<(i64, u32)>,
    ) -> Reply {
        let before = self.schedule(pc).await?;
        let rows = before["items"].as_array().ok_or_else(unavailable)?;
        if rules != before["rules"] || rules["enabled"] != true {
            return Err(changed());
        }
        let id = if let Some(row) = original {
            if row["own"] != true || row["status"] != 1 || !rows.contains(&row) {
                return Err(changed());
            }
            row["id"].as_u64().ok_or_else(invalid)?
        } else {
            if rules["can_book"] != true {
                return Err(changed());
            }
            0
        };
        let url = format!("{}pc/book", self.base);
        let request = if let Some((start, length)) = slot {
            let now = OffsetDateTime::now_utc().unix_timestamp();
            let date = OffsetDateTime::from_unix_timestamp(start).map_err(|_| invalid())?;
            if start <= now
                || start % HOUR != 0
                || (start + MSK) / 86400 - (now + MSK) / 86400
                    > rules["days"].as_i64().ok_or_else(invalid)?
                || length == 0
                || u64::from(length) > rules["max_length"].as_u64().ok_or_else(invalid)?
                || !free(rows, id, start, length)
            {
                return Err(changed());
            }
            let local = date
                .checked_add(actix_web::cookie::time::Duration::hours(3))
                .ok_or_else(invalid)?;
            let mut payload = json!({"date":format!("{:02}.{:02}.{}",local.day(),local.month() as u8,local.year()),"time":format!("{:02}:00",local.hour()),"length":length});
            if id > 0 {
                payload["id"] = json!(id);
                self.hub.client.patch(url).json(&payload)
            } else {
                payload["pc_id"] = json!(pc);
                self.hub.client.post(url).json(&payload)
            }
        } else {
            if id == 0 {
                return Err(invalid());
            }
            self.hub.client.delete(url).query(&[("id", id)])
        };
        let sent = self.send(request).await;
        let after = self.schedule(pc).await.map_err(|_| unknown())?;
        let items = after["items"].as_array().ok_or_else(unknown)?;
        let confirmed = match slot {
            Some((start, length)) => items.iter().any(|r| {
                r["own"] == true
                    && r["status"] == 1
                    && (id == 0 || r["id"] == id)
                    && r["start"] == start
                    && r["length"] == length
            }),
            None => !items.iter().any(|r| r["id"] == id && r["status"] == 1),
        };
        if !confirmed {
            return Err(sent
                .err()
                .filter(|r| r.status().is_client_error())
                .unwrap_or_else(unknown));
        }
        Ok(after)
    }

    async fn sessions(&self) -> Reply {
        let d = self
            .send(
                self.get("session")
                    .query(&[("status", 1), ("per-page", 100)]),
            )
            .await?;
        let rows = d["items"].as_array().ok_or_else(unavailable)?;
        if d["_meta"]["totalCount"] != rows.len()
            || rows
                .iter()
                .any(|s| s["status"] != 1 || !s["id"].is_u64() || !s["pc_id"].is_u64())
        {
            return Err(unavailable());
        }
        Ok(Value::Array(
            rows.iter()
                .map(|s| {
                    pick(
                        s,
                        &[
                            "id",
                            "pc_id",
                            "pc_name",
                            "game_id",
                            "game_name",
                            "date_start",
                            "status",
                        ],
                    )
                })
                .collect(),
        ))
    }

    async fn report(&self, pc: u64) -> Reply {
        let data = self
            .send(self.get("pc/play-success").query(&[("id", pc)]))
            .await?;
        if data["result"] != "success" || data["pc"]["id"] != pc || data["session"]["pc_id"] != pc {
            return Err(unavailable());
        }
        Ok(data["session"].clone())
    }

    async fn active(&self) -> Reply {
        let mut items = self.sessions().await?;
        let rows = items.as_array_mut().ok_or_else(unavailable)?;
        let pending = self
            .hub
            .rentals
            .starts
            .lock()
            .expect("FogHub rental lock poisoned")
            .get(&self.owner)
            .copied();
        for row in rows.iter_mut() {
            let pc = row["pc_id"].as_u64().ok_or_else(unavailable)?;
            let report = self.report(pc).await;
            row["ready"] =
                json!(report.is_ok_and(
                    |s| s["id"] == row["id"] && (s["status"].is_null() || s["status"] == 1)
                ));
        }
        {
            let mut bindings = self
                .hub
                .rentals
                .bindings
                .lock()
                .expect("FogHub rental lock poisoned");
            bindings.retain(|_, b| b.created.elapsed() < Duration::from_secs(86400));
            if let Some(b) = bindings.get(&self.owner)
                && let Some(row) = rows
                    .iter_mut()
                    .find(|r| r["pc_id"] == b.pc && r["id"] == b.session)
            {
                row["paired"] = json!(true);
            }
        }
        let mut uncertain = false;
        if let Some((pc, at)) = pending {
            let found = rows.iter().any(|r| r["pc_id"] == pc);
            if !found {
                let absent = match self.report(pc).await {
                    Ok(session) => session["status"] == 2,
                    Err(response) => response.status().as_u16() == 422,
                };
                uncertain = !absent || at.elapsed().as_secs() < 90;
            }
            if !uncertain {
                let mut starts = self
                    .hub
                    .rentals
                    .starts
                    .lock()
                    .expect("FogHub rental lock poisoned");
                if starts.get(&self.owner) == Some(&(pc, at)) {
                    starts.remove(&self.owner);
                }
            }
        }
        Ok(json!({"items":items,"uncertain":uncertain}))
    }

    async fn quote(&self, pc: u64, game: u64) -> Reply {
        let mut req = self.get("pc/play").query(&[("id", pc), ("resume", 0)]);
        if game > 0 {
            req = req.query(&[("gameId", game)]);
        }
        let d = self.send(req).await?;
        if d["result"] != "success"
            || d["pc"]["id"] != pc
            || (game > 0 && d["game_id"] != game)
            || !d["price"].is_u64()
            || !d["balance"].is_i64()
        {
            return Err(unavailable());
        }
        let mut q = pick(
            &d,
            &[
                "game_id",
                "price",
                "balance",
                "bonus_minutes",
                "use_bonus",
                "insecure",
                "allow_insecure",
                "resume",
                "requires_pin",
            ],
        );
        q["pc"] = pick(
            &d["pc"],
            &["id", "name", "status", "region_name", "gpu", "cpu"],
        );
        q["game"] = pick(&d["game"], &["name", "launcher_type"]);
        let addr = d["url_moonlight"].as_str().unwrap_or_default();
        if addr
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".-:[]".contains(&c))
            && reqwest::Url::parse(&format!("moonlight://{addr}"))
                .is_ok_and(|u| u.host_str().is_some() && u.port().is_some_and(|p| p != 0))
        {
            q["address"] = json!(addr);
        }
        Ok(q)
    }

    async fn start(&self, pc: u64, game: u64, quote: Value, bonus: bool) -> Reply {
        let q = self.quote(pc, game).await?;
        if q != quote
            || q["pc"]["status"] != 1
            || !q["address"].is_string()
            || q["game_id"].as_u64().unwrap_or_default() == 0
            || q["requires_pin"] != true
            || q["resume"] != false
            || !q["bonus_minutes"].is_u64()
            || ["use_bonus", "allow_insecure", "insecure"]
                .iter()
                .any(|k| q.get(*k).is_some_and(|v| !v.is_boolean()))
            || (q["price"].as_u64().unwrap_or_default()
                > q["balance"].as_u64().unwrap_or_default().saturating_mul(60)
                && !bonus)
            || (q["insecure"] == true && q["allow_insecure"] != true)
            || (bonus && q["bonus_minutes"].as_u64().unwrap_or_default() == 0)
        {
            return Err(changed());
        }
        if self.sessions().await? != json!([]) {
            return Err(changed());
        }
        {
            let pending = self
                .hub
                .rentals
                .starts
                .lock()
                .expect("FogHub rental lock poisoned");
            if pending.contains_key(&self.owner) {
                return Err(changed());
            }
        }
        let (unique, name) = self
            .device
            .clone()
            .ok_or_else(|| HttpResponse::Forbidden().finish())?;
        let failed = || HttpResponse::FailedDependency().finish();
        let (handshake, pin) = timeout(
            Duration::from_secs(20),
            Pending::begin(q["address"].as_str().ok_or_else(invalid)?, unique, name),
        )
        .await
        .map_err(|_| failed())?
        .map_err(|_| failed())?;
        {
            self.hub
                .rentals
                .starts
                .lock()
                .expect("FogHub rental lock poisoned")
                .insert(self.owner, (pc, Instant::now()));
        }
        let mut body = json!({"id":pc,"gameId":q["game_id"],"resume":false,"pin":pin.to_string(),"use_bonus":bonus});
        if q["insecure"].is_boolean() {
            body["insecure"] = q["insecure"].clone();
        }
        let paid = self.send(
            self.hub
                .client
                .post(format!("{}pc/play", self.base))
                .json(&body),
        );
        let (response, paired) =
            tokio::join!(paid, timeout(Duration::from_secs(45), handshake.complete()));
        // Never repeat the paid POST. A missing receipt is resolved through read-only checks.
        if let Err(ref r) = response
            && r.status().is_client_error()
        {
            self.hub
                .rentals
                .starts
                .lock()
                .expect("FogHub rental lock poisoned")
                .remove(&self.owner);
            return response;
        }
        for attempt in 0..4 {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_millis(750)).await;
            }
            let Ok(mut status) = self.active().await else {
                continue;
            };
            if let Some(row) = status["items"].as_array_mut().and_then(|rows| {
                rows.iter_mut().find(|s| {
                    s["pc_id"] == pc && (s["game_id"] == q["game_id"] || s["game_id"].is_null())
                })
            }) {
                if let Ok(Ok(identity)) = paired {
                    let session = row["id"].as_u64().ok_or_else(unknown)?;
                    self.hub
                        .rentals
                        .bindings
                        .lock()
                        .expect("FogHub rental lock poisoned")
                        .insert(
                            self.owner,
                            Binding {
                                pc,
                                session,
                                identity: Arc::new(identity),
                                created: Instant::now(),
                            },
                        );
                    row["paired"] = json!(true);
                }
                return Ok(status);
            }
        }
        Err(unknown())
    }

    async fn active_identity(&self, pc: u64, id: u64) -> Result<Arc<Identity>, HttpResponse> {
        let active = self.active().await?;
        if !active["items"].as_array().is_some_and(|rows| {
            rows.iter().any(|r| {
                r["pc_id"] == pc && r["id"] == id && r["ready"] == true && r["paired"] == true
            })
        }) {
            return Err(changed());
        }
        self.hub
            .rentals
            .bindings
            .lock()
            .expect("FogHub rental lock poisoned")
            .get(&self.owner)
            .filter(|b| b.pc == pc && b.session == id)
            .map(|b| b.identity.clone())
            .ok_or_else(changed)
    }

    async fn apps(&self, pc: u64, id: u64) -> Reply {
        let identity = self.active_identity(pc, id).await?;
        timeout(Duration::from_secs(20), identity.apps())
            .await
            .map_err(|_| unavailable())?
            .map_err(|_| unavailable())
    }

    async fn finish(&self, pc: u64, id: u64) -> Reply {
        let check = || async {
            let d = self
                .send(self.get("session/view").query(&[("id", id)]))
                .await?;
            if d["result"] != "success" || d["session"]["id"] != id || d["session"]["pc_id"] != pc {
                return Err(changed());
            }
            Ok(d["session"]["status"].as_u64())
        };
        if check().await? != Some(1)
            || !self
                .sessions()
                .await?
                .as_array()
                .is_some_and(|rows| rows.iter().any(|s| s["id"] == id && s["pc_id"] == pc))
        {
            return Err(changed());
        }
        let _ = self
            .send(
                self.hub
                    .client
                    .post(format!("{}session/close", self.base))
                    .json(&json!({"id":id})),
            )
            .await;
        if check().await.map_err(|_| unknown())? != Some(2) {
            return Err(unknown());
        }
        self.hub
            .rentals
            .starts
            .lock()
            .expect("FogHub rental lock poisoned")
            .remove(&self.owner);
        self.hub
            .rentals
            .bindings
            .lock()
            .expect("FogHub rental lock poisoned")
            .remove(&self.owner);
        Ok(json!({"closed":true}))
    }

    async fn run(&self, action: Action) -> Reply {
        let _lock = if matches!(
            action,
            Action::Book { .. }
                | Action::Cancel { .. }
                | Action::Start { .. }
                | Action::Finish { .. }
        ) {
            if !self
                .hub
                .rentals
                .busy
                .lock()
                .expect("FogHub rental lock poisoned")
                .insert(self.owner)
            {
                return Err(changed());
            }
            Some(Write(&self.hub.rentals, self.owner))
        } else {
            None
        };
        match action {
            Action::Schedule { pc } => self.schedule(pc).await,
            Action::Book {
                pc,
                rules,
                original,
                start,
                length,
            } => {
                self.change(pc, rules, original, Some((start, length)))
                    .await
            }
            Action::Cancel {
                pc,
                rules,
                original,
            } => self.change(pc, rules, Some(original), None).await,
            Action::Terms { pc, game } => {
                Ok(json!({"active":self.active().await?,"quote":self.quote(pc,game).await?}))
            }
            Action::Start {
                pc,
                game,
                quote,
                bonus,
            } => self.start(pc, game, quote, bonus).await,
            Action::Apps { pc, id } => self.apps(pc, id).await,
            Action::Active => self.active().await,
            Action::Finish { pc, id } => self.finish(pc, id).await,
        }
    }
}

// Both stream endpoints use the same host selection. Rental IDs are never
// looked up in the local host database, even if a rental has expired.
pub(crate) async fn stream_client(
    req: &HttpRequest,
    user: &mut AuthenticatedUser,
    host_id: u32,
    app_id: u32,
) -> Result<MoonlightClient, AppError> {
    let Some(rental) = req.match_info().get("rental") else {
        let mut host = user.host(HostId(host_id)).await?;
        let client = host.use_moonlight_client(user).await?;
        if !matches!(host.is_paired(user).await?, PairStatus::Paired) {
            return Err(AppError::HostNotPaired);
        }
        return Ok(client);
    };
    let id = rental.parse::<u64>().map_err(|_| AppError::BadRequest)?;
    if id == 0 || host_id == 0 || app_id == 0 {
        return Err(AppError::BadRequest);
    }
    let key = cookie_id(req, FOG_COOKIE).ok_or(AppError::Unauthorized)?;
    let app = req.app_data::<Data<App>>().ok_or(AppError::AppDestroyed)?;
    let hub = req
        .app_data::<Data<FogHub>>()
        .ok_or(AppError::AppDestroyed)?;
    if app.user_by_session(key).await?.id() != user.id()
        || !user.role().await?.permissions().await?.allow_add_hosts
    {
        return Err(AppError::Forbidden);
    }
    let (owner, token) = app.foghub_credentials(key).await?;
    let pc = u64::from(host_id);
    let client = Client {
        hub,
        owner,
        token: &token,
        device: None,
        base: "https://foghub.ru/gamer/",
    };
    let identity = client
        .active_identity(pc, id)
        .await
        .map_err(|_| AppError::Forbidden)?;
    let verified = timeout(Duration::from_secs(20), identity.for_app(app_id))
        .await
        .map_err(|_| AppError::HostNotFound)?
        .map_err(|_| AppError::HostNotPaired)?;
    // A concurrent finish may have removed the binding during the Apollo exchange.
    let bindings = hub
        .rentals
        .bindings
        .lock()
        .expect("FogHub rental lock poisoned");
    if !bindings
        .get(&owner)
        .is_some_and(|b| b.pc == pc && b.session == id && Arc::ptr_eq(&identity, &b.identity))
    {
        return Err(AppError::Forbidden);
    }
    Ok(verified)
}

pub(super) async fn handle(
    app: Data<App>,
    hub: Data<FogHub>,
    req: HttpRequest,
    body: Json<Action>,
) -> Result<HttpResponse, Error> {
    let Some(key) = cookie_id(&req, FOG_COOKIE) else {
        return Ok(HttpResponse::Unauthorized().finish());
    };
    let (owner, token) = app.foghub_credentials(key).await?;
    let action = body.into_inner();
    let device = if matches!(action, Action::Start { .. } | Action::Apps { .. }) {
        let mut user = app.user_by_session(key).await?;
        if !user.role().await?.permissions().await?.allow_add_hosts {
            return Ok(HttpResponse::Forbidden().finish());
        }
        Some((
            user.host_unique_id().await?,
            app.config().moonlight.pair_device_name.clone(),
        ))
    } else {
        None
    };
    let client = Client {
        device,
        hub: &hub,
        owner,
        token: &token,
        base: "https://foghub.ru/gamer/",
    };
    Ok(match client.run(action).await {
        Ok(data) => HttpResponse::Ok()
            .insert_header(("Cache-Control", "no-store"))
            .json(data),
        Err(response) => response,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test fixtures should fail immediately")]
mod tests {
    use super::*;
    use actix_web::{App as WebApp, HttpServer, web};
    use std::net::TcpListener;

    #[derive(Default)]
    struct Mock {
        booking: Option<Value>,
        empty: bool,
        closed: bool,
        writes: Vec<String>,
    }

    async fn upstream(
        req: HttpRequest,
        bytes: web::Bytes,
        state: Data<Mutex<Mock>>,
    ) -> HttpResponse {
        let mut state = state.lock().unwrap();
        let session = json!({"id":8,"pc_id":9,"status":if state.closed {2} else {1}});
        let body = match req.path() {
            "/pc/view" => {
                json!({"result":"success","can_book":true,"pc":{"id":9,"name":"Cloud","booking":{"enabled":true,"can_book":true,"days":3,"max_length":5,"delay":5,"penalty":10}}})
            }
            "/pc/bookings" => {
                json!({"items":state.booking.iter().collect::<Vec<_>>(),"_meta":{"totalCount":usize::from(state.booking.is_some()),"pageCount":1,"currentPage":1}})
            }
            "/pc/book" => {
                state.writes.push(req.method().to_string());
                if req.method().as_str() == "DELETE" {
                    if req.query_string() != "id=7" {
                        return HttpResponse::BadRequest().finish();
                    }
                    state.booking = None;
                } else {
                    let change: Value = serde_json::from_slice(&bytes).unwrap();
                    if change["pc_id"] != 9 && change["id"] != 7 {
                        return HttpResponse::BadRequest().finish();
                    }
                    state.booking = Some(
                        json!({"id":7,"pc_id":9,"length":change["length"],"date_start":format!("{} {}:00",change["date"].as_str().unwrap(),change["time"].as_str().unwrap()),"status":1,"is_own":true}),
                    );
                }
                json!({"result":"success"})
            }
            "/pc/play" if req.method().as_str() == "GET" => {
                json!({"result":"success","pc":{"id":9,"status":1},"game_id":4,"balance":500,"price":300,"requires_pin":true,"resume":false,"bonus_minutes":0,"url_moonlight":"127.0.0.1:1234"})
            }
            "/pc/play" => {
                state.writes.push("unexpected purchase".into());
                json!({})
            }
            "/session" if state.empty => json!({"items":[],"_meta":{"totalCount":0}}),
            "/session" => json!({"items":[session],"_meta":{"totalCount":1}}),
            "/session/view" => json!({"result":"success","session":session}),
            "/pc/play-success" => json!({"result":"success","session":session,"pc":{"id":9}}),
            "/session/close" => {
                state.writes.push(req.method().to_string());
                state.closed = true;
                // Simulate a lost response after FogHub applied the change.
                return HttpResponse::BadGateway().finish();
            }
            _ => return HttpResponse::NotFound().finish(),
        };
        HttpResponse::Ok().json(body)
    }

    #[actix_web::test]
    async fn verifies_booking_changes_and_session_end() {
        #[allow(deprecated)] // Match the server's configured TLS provider.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        let state = Data::new(Mutex::new(Mock::default()));
        let shared = state.clone();
        let server = HttpServer::new(move || {
            WebApp::new()
                .app_data(shared.clone())
                .default_service(web::to(upstream))
        })
        .workers(1)
        .listen(listener)
        .unwrap()
        .run();
        let handle = server.handle();
        actix_web::rt::spawn(server);
        let hub = FogHub::new().unwrap();
        let client = Client {
            hub: &hub,
            device: Some(("test".into(), "test".into())),
            owner: 1,
            token: "",
            base: &base,
        };
        let start = (OffsetDateTime::now_utc().unix_timestamp() / HOUR + 2) * HOUR;
        assert!(client.apps(9, 8).await.is_err());
        state.lock().unwrap().empty = true;
        let quote = client.quote(9, 4).await.unwrap();
        let mut stale = quote.clone();
        stale["address"] = json!("example.invalid:5000");
        assert_eq!(
            client
                .start(9, 4, stale, false)
                .await
                .unwrap_err()
                .status()
                .as_u16(),
            409
        );
        assert_eq!(
            client
                .start(9, 4, quote, false)
                .await
                .unwrap_err()
                .status()
                .as_u16(),
            424
        );
        assert!(hub.rentals.starts.lock().unwrap().is_empty());
        state.lock().unwrap().empty = false;
        let rules = client.schedule(9).await.unwrap()["rules"].clone();
        let first = client
            .change(9, rules.clone(), None, Some((start, 2)))
            .await
            .unwrap();
        assert!(
            client
                .change(9, rules.clone(), None, Some((start + HOUR, 1)))
                .await
                .is_err()
        );
        let original = first["items"][0].clone();
        let second = client
            .change(
                9,
                rules.clone(),
                Some(original.clone()),
                Some((start + HOUR, 1)),
            )
            .await
            .unwrap();
        assert!(
            client
                .change(9, rules.clone(), Some(original), None)
                .await
                .is_err()
        );
        let last = client
            .change(9, rules, Some(second["items"][0].clone()), None)
            .await
            .unwrap();
        assert_eq!(last["items"], json!([]));
        assert_eq!(client.active().await.unwrap()["items"][0]["ready"], true);
        assert!(client.finish(10, 8).await.is_err());
        assert_eq!(client.finish(9, 8).await.unwrap()["closed"], true);
        assert!(client.finish(9, 8).await.is_err());
        assert_eq!(
            state.lock().unwrap().writes,
            ["POST", "PATCH", "DELETE", "POST"]
        );
        handle.stop(false).await;
    }
    #[test]
    fn schedule_is_moscow_and_half_open() {
        let start = timestamp("18.12.2026 23:00:00").unwrap();
        assert_eq!(
            OffsetDateTime::from_unix_timestamp(start).unwrap().hour(),
            20
        );
        let b=booking(&json!({"id":3,"pc_id":9,"length":2,"date_start":"18.12.2026 23:00:00","is_own":true,"status":1}),9).unwrap();
        let rows = [b];
        assert!(!free(&rows, 0, start + HOUR, 1));
        assert!(free(&rows, 0, start + 2 * HOUR, 1));
        assert!(free(&rows, 3, start, 2));
        assert!(timestamp("31.02.2026 00:00:00").is_none());
    }
}
