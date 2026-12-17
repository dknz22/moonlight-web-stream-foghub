//! FogHub credentials and second-factor challenges stay on the server.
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
        let mut res = request.send().await.map_err(|_| unavailable())?;
        let status = res.status().as_u16();
        let mut data = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| unavailable())? {
            if data.len() + chunk.len() > 256 * 1024 {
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
            401 | 403 if path == "me" => {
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
                hub.pending.lock().unwrap().remove(&key);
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
            let pending = hub.pending.lock().unwrap();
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
                hub.pending.lock().unwrap().remove(&key);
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
        let mut pending = hub.pending.lock().unwrap();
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
        let item = hub.pending.lock().unwrap().remove(&key);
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

pub fn routes() -> impl HttpServiceFactory {
    web::scope("/foghub")
        .app_data(web::JsonConfig::default().limit(16384))
        .route("/me", web::get().to(me))
        .service(
            web::resource("/auth")
                .guard(actix_web::guard::Header("x-foghub-request", "1"))
                .route(web::post().to(submit)),
        )
}

#[cfg(test)]
#[path = "foghub_tests.rs"]
mod tests;
