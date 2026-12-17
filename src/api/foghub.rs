//! FogHub credentials and second-factor challenges stay on the server.
// Forward the complete Actix response (including status and headers) on upstream errors.
#![allow(clippy::result_large_err)]
mod member;
mod rental;
pub(crate) use rental::stream_client;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};

use actix_web::{
    Error, HttpRequest, HttpResponse,
    dev::HttpServiceFactory,
    web::{self, Data, Json},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::auth::{FOG_COOKIE, named_cookie};
use crate::app::{App, auth::SessionToken};

const CHALLENGE: &str = "fhChallenge";
const BASE: &str = "https://foghub.ru/gamer/user/";

struct Challenge {
    token: String,
    deadline: Instant,
}

pub struct FogHub {
    client: reqwest::Client,
    base: String,
    pending: Mutex<HashMap<SessionToken, Challenge>>,
    rentals: rental::Guards,
}

impl FogHub {
    pub fn new() -> Result<Self, reqwest::Error> {
        Ok(Self {
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .pool_idle_timeout(Duration::from_secs(4))
                .timeout(Duration::from_secs(15))
                .build()?,
            base: BASE.to_owned(),
            pending: Mutex::default(),
            rentals: Default::default(),
        })
    }

    async fn request(
        &self,
        path: &str,
        body: Option<Value>,
        token: Option<&str>,
    ) -> Result<Value, HttpResponse> {
        let url = format!("{}{path}", self.base);
        let request = match body {
            Some(data) => self.client.post(url).json(&data),
            None => self.client.get(url),
        };
        let request = if let Some(token) = token {
            request.bearer_auth(token)
        } else {
            request
        };
        Self::response(request, path).await
    }

    async fn response(request: reqwest::RequestBuilder, path: &str) -> Result<Value, HttpResponse> {
        let mut res = request.send().await.map_err(|_| unavailable())?;
        let status = res.status().as_u16();
        let mut data = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| unavailable())? {
            let limit = if path == "pc" {
                8 * 1024 * 1024
            } else {
                256 * 1024
            };
            if data.len() + chunk.len() > limit {
                return Err(unavailable());
            }
            data.extend_from_slice(&chunk);
        }
        let value: Value = serde_json::from_slice(&data).unwrap_or(Value::Null);
        if (200..300).contains(&status) && value.is_object() {
            return Ok(value);
        }
        let field = value.get(0).unwrap_or(&value)["field"]
            .as_str()
            .filter(|s| {
                matches!(
                    *s,
                    "login"
                        | "password"
                        | "region"
                        | "referral"
                        | "token"
                        | "align"
                        | "only_fh"
                        | "code"
                )
            });
        Err(match status {
            401 if path == "login" => HttpResponse::Unauthorized().finish(),
            403 if path == "login" => HttpResponse::Forbidden().finish(),
            404 if path == "login" => unavailable(),
            400 | 409 | 422 if path == "login" => {
                HttpResponse::UnprocessableEntity().json(json!({"field":field,"status":status}))
            }
            401 | 403 if matches!(path, "me" | "pc" | "member") => {
                if status == 401 {
                    HttpResponse::Unauthorized().finish()
                } else {
                    HttpResponse::Forbidden().finish()
                }
            }
            410 => HttpResponse::Gone().finish(),
            429 => HttpResponse::TooManyRequests().finish(),
            400 | 401 | 403 | 404 | 409 | 422 => {
                HttpResponse::UnprocessableEntity().json(json!({"field":field}))
            }
            _ => unavailable(),
        })
    }
}

fn unavailable() -> HttpResponse {
    HttpResponse::BadGateway().finish()
}

fn cookie_id(req: &HttpRequest, name: &str) -> Option<SessionToken> {
    SessionToken::decode(req.cookie(name)?.value()).ok()
}

fn valid_token(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_graphic()))
}

#[derive(Serialize)]
struct Profile {
    id: u64,
    login: String,
    balance: i64,
}

fn profile(data: &Value) -> Option<Profile> {
    if data["result"] != "success" {
        return None;
    }
    let user = &data["user"];
    let login = user["login"].as_str()?.trim();
    let id = user["id"].as_u64()?;
    if login.is_empty() || id == 0 {
        return None;
    }
    Some(Profile {
        id,
        login: login.into(),
        balance: user["balance"].as_i64()?,
    })
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Login {
        login: String,
        password: String,
    },
    Confirm {
        code: String,
    },
    Register {
        login: String,
        password: String,
        align: bool,
        only_fh: bool,
        referral: Option<String>,
        region: Option<i64>,
    },
    Restore {
        login: String,
    },
    Reset {
        token: String,
        password: String,
    },
    Logout,
}

fn password_ok(password: &str) -> bool {
    (8..=20).contains(&password.chars().count())
}

async fn submit(
    app: Data<App>,
    hub: Data<FogHub>,
    req: HttpRequest,
    action: Json<Action>,
) -> Result<HttpResponse, Error> {
    let challenge = cookie_id(&req, CHALLENGE);
    let current = cookie_id(&req, FOG_COOKIE);
    let (path, body) = match action.into_inner() {
        Action::Logout => {
            if let Some(key) = current {
                app.delete_session(key).await?;
            }
            if let Some(key) = challenge {
                hub.pending
                    .lock()
                    .expect("FogHub challenge lock poisoned")
                    .remove(&key);
            }
            let mut response = HttpResponse::Ok().finish();
            for name in [FOG_COOKIE, CHALLENGE] {
                response.add_removal_cookie(&named_cookie(&app, name, Duration::ZERO, ""))?;
            }
            return Ok(response);
        }
        Action::Login { login, password } if !login.trim().is_empty() && !password.is_empty() => {
            ("login", json!({"login": login.trim(),"password":password}))
        }
        Action::Confirm { code }
            if !code.is_empty() && code.bytes().all(|c| c.is_ascii_digit()) =>
        {
            let pending = hub.pending.lock().expect("FogHub challenge lock poisoned");
            let Some(item) = challenge
                .and_then(|key| pending.get(&key))
                .filter(|item| item.deadline > Instant::now())
            else {
                return Ok(HttpResponse::Gone().finish());
            };
            (
                "login-2fa",
                json!({"code":code,"two_factor_token":item.token}),
            )
        }
        Action::Register {
            login,
            password,
            align: true,
            only_fh,
            referral,
            region,
        } if !login.trim().is_empty() && password_ok(&password) => {
            let mut body =
                json!({"login":login.trim(),"password":password,"align":true,"only_fh":only_fh});
            if let Some(value) = referral.filter(|r| !r.is_empty()) {
                body["referral"] = value.into();
            }
            if let Some(value) = region {
                body["region"] = value.into();
            }
            ("register", body)
        }
        Action::Restore { login } if !login.trim().is_empty() => {
            ("restore", json!({"login":login.trim()}))
        }
        Action::Reset { token, password } if !token.is_empty() && password_ok(&password) => (
            "change-password",
            json!({"token":token,"password":password}),
        ),
        _ => return Ok(HttpResponse::BadRequest().finish()),
    };

    let data = match hub.request(path, Some(body), None).await {
        Ok(value) => value,
        Err(response) => {
            if matches!(response.status().as_u16(), 410 | 429)
                && let Some(key) = challenge
            {
                hub.pending
                    .lock()
                    .expect("FogHub challenge lock poisoned")
                    .remove(&key);
            }
            return Ok(response);
        }
    };
    if matches!(path, "login" | "register") && data["result"] == "2fa_required" {
        let Some(token) = valid_token(&data["two_factor_token"]) else {
            return Ok(unavailable());
        };
        let seconds = data
            .get("expires_in")
            .map_or(300, |v| v.as_u64().unwrap_or(0))
            .min(3600);
        if seconds == 0 || data["requires_2fa"] == false {
            return Ok(HttpResponse::Gone().finish());
        }
        let ttl = Duration::from_secs(seconds);
        let key = SessionToken::new()?;
        let mut pending = hub.pending.lock().expect("FogHub challenge lock poisoned");
        pending.retain(|id, item| item.deadline > Instant::now() && Some(*id) != challenge);
        if pending.len() >= 1024 {
            return Ok(HttpResponse::TooManyRequests().finish());
        }
        pending.insert(
            key,
            Challenge {
                token: token.to_owned(),
                deadline: Instant::now() + ttl,
            },
        );
        return Ok(HttpResponse::Ok()
            .cookie(named_cookie(&app, CHALLENGE, ttl, key.encode(&mut [0; 64])))
            .json(json!({"challenge":true, "expires_in":seconds})));
    }
    if data["result"] != "success" {
        return Ok(unavailable());
    }
    if matches!(path, "restore" | "change-password")
        || (path == "register" && data["registered"] == true && data["token"].is_null())
    {
        return Ok(HttpResponse::Ok().json(json!({"success":true})));
    }
    let (Some(user), Some(token)) = (profile(&data), valid_token(&data["token"])) else {
        return Ok(unavailable());
    };
    if data.get("token_type").is_some_and(|ty| {
        !ty.as_str()
            .is_some_and(|v| v.eq_ignore_ascii_case("Bearer"))
    }) {
        return Ok(unavailable());
    }
    if let Some(key) = challenge {
        let item = hub
            .pending
            .lock()
            .expect("FogHub challenge lock poisoned")
            .remove(&key);
        if path == "login-2fa" && item.is_none_or(|v| v.deadline <= Instant::now()) {
            return Ok(HttpResponse::Gone().finish());
        }
    }
    let key = app.foghub_login(user.id, token.to_owned()).await?;
    if let Some(old) = current {
        app.delete_session(old).await?;
    }
    let ttl = app.config().web_server.session_cookie_expiration;
    let mut response = HttpResponse::Ok()
        .cookie(named_cookie(
            &app,
            FOG_COOKIE,
            ttl,
            key.encode(&mut [0; 64]),
        ))
        .json(json!({"user":user}));
    response.add_removal_cookie(&named_cookie(&app, CHALLENGE, Duration::ZERO, ""))?;
    Ok(response)
}

async fn me(app: Data<App>, hub: Data<FogHub>, req: HttpRequest) -> Result<HttpResponse, Error> {
    let Some(key) = cookie_id(&req, FOG_COOKIE) else {
        return Ok(HttpResponse::Unauthorized().finish());
    };
    let (id, token) = app.foghub_credentials(key).await?;
    match hub.request("me", None, Some(&token)).await {
        Ok(data) => match profile(&data) {
            Some(user) if user.id == id => Ok(HttpResponse::Ok().json(json!({"user":user}))),
            _ => Ok(unavailable()),
        },
        Err(mut response) => {
            if response.status().as_u16() == 401 {
                app.delete_session(key).await?;
                response.add_removal_cookie(&named_cookie(&app, FOG_COOKIE, Duration::ZERO, ""))?;
            }
            Ok(response)
        }
    }
}

#[derive(Deserialize)]
struct Catalog {
    kind: String,
    #[serde(default)]
    mode: u8,
    #[serde(default)]
    page: u32,
    #[serde(default)]
    q: String,
    #[serde(default)]
    id: u64,
}

const PC_BASE: &str = "https://foghub.ru/gamer/pc";
const PC_FIELDS: &str = "id,name,merchant,status,status_text,region,region_name,gpu,cpu,ping,price,rating_total,resolution_text,virtual_display,microphone,streaming_microphone,booking.enabled";

fn pc_request(hub: &FogHub, game: u64, page: u32, stable: bool) -> reqwest::RequestBuilder {
    let mut request = hub
        .client
        .get(PC_BASE)
        .query(&[("page", page), ("per-page", 100)]);
    if stable {
        request = request.query(&[("sort", "id")]);
    }
    if game == 0 {
        request.query(&[("fields", PC_FIELDS)])
    } else {
        request.query(&[("gameId", game)]).query(&[
            ("expand", "games"),
            (
                "fields",
                &format!("{PC_FIELDS},games.game_id,games.launcher_type"),
            ),
        ])
    }
}

async fn pc_response(request: reqwest::RequestBuilder, game: u64) -> HttpResponse {
    let mut body = match FogHub::response(request, "pc").await {
        Ok(body) => body,
        Err(response) => return response,
    };
    // The upstream expansion includes every installed title on each PC.
    if let Some(items) = body["items"].as_array_mut() {
        for pc in items {
            if let Some(games) = pc.as_object_mut().and_then(|row| row.remove("games"))
                && let Some(title) = games
                    .as_array()
                    .and_then(|list| list.iter().find(|g| g["game_id"] == game))
            {
                pc["launcher"] = title["launcher_type"].clone();
            }
        }
    }
    HttpResponse::Ok()
        .insert_header(("Cache-Control", "no-store"))
        .json(body)
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Favorite {
    List { game: u64, page: u32, stable: bool },
    Read { id: u64 },
    Save { id: u64, comment: String },
    Remove { id: u64 },
}

async fn favorite(
    app: Data<App>,
    hub: Data<FogHub>,
    req: HttpRequest,
    input: Json<Favorite>,
) -> Result<HttpResponse, Error> {
    let Some(key) = cookie_id(&req, FOG_COOKIE) else {
        return Ok(HttpResponse::Unauthorized().finish());
    };
    let (_, token) = app.foghub_credentials(key).await?;
    let post = || hub.client.post(format!("{PC_BASE}/favorite"));
    let (request, field, expected) = match input.into_inner() {
        Favorite::List { game, page, stable } if page > 0 => {
            let request = pc_request(&hub, game, page, stable)
                .query(&[("mode", 4)])
                .bearer_auth(token);
            return Ok(pc_response(request, game).await);
        }
        Favorite::Read { id } if id > 0 => (
            hub.client
                .get(format!("{PC_BASE}/view"))
                .query(&[("id", id)]),
            "favorite_comment",
            Some(id),
        ),
        Favorite::Save { id, comment } if id > 0 && comment.chars().count() <= 200 => (
            post().json(&json!({"id":id,"comment":comment})),
            "comment",
            None,
        ),
        Favorite::Remove { id } if id > 0 => (
            post().json(&json!({"id":id,"remove":true})),
            "comment",
            None,
        ),
        _ => return Ok(HttpResponse::BadRequest().finish()),
    };
    let data = match FogHub::response(request.bearer_auth(token), "pc").await {
        Ok(data) => data,
        Err(response) => return Ok(response),
    };
    if data["result"] != "success"
        || !data["is_favorite"].is_boolean()
        || expected.is_some_and(|id| data["pc"]["id"] != id)
        || !(data[field].is_null() || data[field].is_string())
    {
        return Ok(unavailable());
    }
    Ok(HttpResponse::Ok()
        .insert_header(("Cache-Control", "no-store"))
        .json(
            json!({"saved":data["is_favorite"], "note":data[field].as_str().unwrap_or_default()}),
        ))
}

async fn catalog(hub: Data<FogHub>, query: web::Query<Catalog>) -> HttpResponse {
    let get = |path: &str| hub.client.get(format!("https://foghub.ru/gamer/{path}"));
    let Catalog {
        kind,
        mode,
        page,
        q,
        id,
    } = query.into_inner();
    let request = match kind.as_str() {
        "games" if mode <= 11 && page > 0 && q.len() <= 512 => {
            if mode == 0 && !q.is_empty() {
                if q.trim().chars().count() < 3 {
                    return HttpResponse::BadRequest().finish();
                }
                get("game/search")
                    .query(&[("q", q)])
                    .query(&[("page", page)])
            } else {
                let request = get("game").query(&[
                    ("mode", u32::from(mode)),
                    ("page", page),
                    ("per-page", 24),
                ]);
                if q.is_empty() {
                    request
                } else {
                    request.query(&[("name", q)])
                }
            }
        }
        "game" if id > 0 => get("game/view").query(&[("id", id)]),
        "computers" if page > 0 => {
            return pc_response(pc_request(&hub, id, page, mode == 1), id).await;
        }
        "library" if id > 0 => {
            let fields = format!(
                "{PC_FIELDS},games.game_id,games.name,games.url_capsule_image,games.launcher_type"
            );
            let request = get("pc/view")
                .query(&[("id", id)])
                .query(&[("expand", "games"), ("fields", &fields)]);
            return match FogHub::response(request, "pc").await {
                Ok(body) if body["pc"]["id"] == id => HttpResponse::Ok().json(&body["pc"]),
                Ok(_) => unavailable(),
                Err(response) => response,
            };
        }
        _ => return HttpResponse::BadRequest().finish(),
    };
    match FogHub::response(request, "catalog").await {
        Ok(body) => HttpResponse::Ok().json(body),
        Err(response) => response,
    }
}

pub fn routes() -> impl HttpServiceFactory {
    use super::stream::{
        web_socket::web_socket_stream,
        webrtc::{webrtc_middleware, webrtc_options, webrtc_post},
    };
    web::scope("/foghub")
        .service(
            web::scope("/play/{rental:[0-9]+}")
                .service(web_socket_stream)
                .service(
                    web::scope("/host/stream/webrtc")
                        .wrap(actix_web::middleware::from_fn(webrtc_middleware))
                        .service(webrtc_options)
                        .service(webrtc_post),
                ),
        )
        .app_data(web::JsonConfig::default().limit(16384))
        .route("/me", web::get().to(me))
        .route("/catalog", web::get().to(catalog))
        .service(
            web::resource("/rental")
                .guard(actix_web::guard::Header("x-foghub-request", "1"))
                .route(web::post().to(rental::handle)),
        )
        .service(
            web::resource("/member")
                .guard(actix_web::guard::Header("x-foghub-request", "1"))
                .route(web::post().to(member::handle)),
        )
        .service(
            web::resource("/favorite")
                .guard(actix_web::guard::Header("x-foghub-request", "1"))
                .route(web::post().to(favorite)),
        )
        .service(
            web::resource("/auth")
                .guard(actix_web::guard::Header("x-foghub-request", "1"))
                .route(web::post().to(submit)),
        )
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test fixtures should fail immediately")]
#[path = "foghub_tests.rs"]
mod tests;

mod apollo;
