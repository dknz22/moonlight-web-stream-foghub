use super::{
    App, Data, Error, FOG_COOKIE, FogHub, HttpRequest, HttpResponse, Json, Value, cookie_id, json,
    password_ok, unavailable,
};
use serde::Deserialize;

const BASE: &str = "https://foghub.ru/gamer/";
const PROFILE: &[&str] = &["region", "interval", "resume", "only_fh", "with_2fa"];
const ALERTS: &[&str] = &[
    "notify_favorite_pc",
    "notify_favorite_game",
    "notify_save",
    "notify_cloud_save",
    "notify_session",
    "notify_pc_offline",
];
const SESSION: &[&str] = &[
    "id",
    "pc_id",
    "pc_name",
    "game_id",
    "game_name",
    "date_start",
    "date_end",
    "status",
    "status_text",
    "income_gamer",
    "has_review",
];

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Member {
    Settings {
        changes: Option<Value>,
    },
    Notifications {
        changes: Option<Value>,
    },
    Plans,
    Pay {
        plan_id: u64,
        email: Option<String>,
    },
    Operations {
        page: u32,
        kind: Option<u8>,
        date_in: Option<String>,
    },
    History {
        page: u32,
        status: Option<u8>,
        pc_id: Option<u64>,
        game_id: Option<u64>,
        date_start: Option<String>,
        date_end: Option<String>,
    },
    Choices {
        page: u32,
    },
    Session {
        id: u64,
    },
    Review {
        id: u64,
    },
    Rate {
        id: u64,
        rating: u8,
        message: String,
    },
}

fn select(value: &Value, fields: &[&str]) -> Value {
    let mut result = json!({});
    for &field in fields {
        if let Some(v) = value.get(field) {
            result[field] = v.clone();
        }
    }
    result
}

fn valid_changes(value: &Value, profile: bool) -> bool {
    value.as_object().is_some_and(|obj| {
        !obj.is_empty()
            && obj.iter().all(|(field, v)| {
                if !profile {
                    return ALERTS.contains(&field.as_str()) && v.is_boolean();
                }
                match field.as_str() {
                    "password" => v.as_str().is_some_and(password_ok),
                    "region" => v.is_null() || v.is_i64(),
                    "interval" => v.is_i64(),
                    key => PROFILE.contains(&key) && v.is_boolean(),
                }
            })
    })
}

impl FogHub {
    async fn member_data(
        &self,
        action: Member,
        owner: u64,
        token: &str,
    ) -> Result<Value, HttpResponse> {
        let get = |path: &str| self.client.get(format!("{BASE}{path}"));
        let read = |r: reqwest::RequestBuilder| Self::response(r.bearer_auth(token), "member");
        let bad = || HttpResponse::BadRequest().finish();
        let list = |path: &str, page: u32, size: u32| {
            get(path).query(&[("page", page), ("per-page", size)])
        };
        let profile = matches!(action, Member::Settings { .. });
        let choices = matches!(action, Member::Choices { .. });
        let (request, fields): (_, &[&str]) = match action {
            Member::Settings { changes } | Member::Notifications { changes } => {
                let (path, key, keys) = if profile {
                    ("user/me", "user", PROFILE)
                } else {
                    ("user/notifications", "notifications", ALERTS)
                };
                let request = if let Some(changes) = changes {
                    if !valid_changes(&changes, profile) {
                        return Err(bad());
                    }
                    let path = if profile { "user/update" } else { path };
                    self.client.patch(format!("{BASE}{path}")).json(&changes)
                } else {
                    get(path)
                };
                let d = read(request).await?;
                if d["result"] != "success"
                    || !d[key].is_object()
                    || (profile && d[key]["id"] != owner)
                {
                    return Err(unavailable());
                }
                return Ok(select(&d[key], keys));
            }
            Member::Pay { plan_id, email } if plan_id > 0 => {
                let mut payload = json!({"plan_id":plan_id});
                if let Some(email) = email {
                    payload["email"] = json!(email);
                }
                let data = read(self.client.post(format!("{BASE}user/pay")).json(&payload)).await?;
                let key = match data["provider"].as_str() {
                    Some("yookassa") => "confirmation_url",
                    Some("robokassa") => "payment_url",
                    _ => return Err(unavailable()),
                };
                let link = data[key].as_str().ok_or_else(unavailable)?;
                let url = reqwest::Url::parse(link).map_err(|_| unavailable())?;
                if data["result"] != "success"
                    || data["payment_id"].as_u64().unwrap_or(0) == 0
                    || !data["amount"].is_u64()
                    || url.scheme() != "https"
                    || url.host_str().is_none()
                    || !url.username().is_empty()
                    || url.password().is_some()
                    || link.contains('\\')
                {
                    return Err(unavailable());
                }
                return Ok(json!({"url":link,"amount":data["amount"],"provider":data["provider"]}));
            }
            Member::Session { id } if id > 0 => {
                let d = read(get("session/view").query(&[("id", id)])).await?;
                if d["result"] != "success" || d["session"]["id"] != id {
                    return Err(unavailable());
                }
                return Ok(select(&d["session"], SESSION));
            }
            Member::Rate { id, .. } | Member::Review { id } if id > 0 => {
                if let Member::Rate {
                    rating,
                    ref message,
                    ..
                } = action
                {
                    if !(1..=5).contains(&rating) || message.chars().count() > 2000 {
                        return Err(bad());
                    }
                    let session = read(get("session/view").query(&[("id", id)])).await?;
                    if session["session"]["id"] != id || session["session"]["status"] != 2 {
                        return Err(bad());
                    }
                    read(
                        self.client
                            .post(format!("{BASE}session/review"))
                            .json(&json!({"id":id,"rating":rating,"message":message})),
                    )
                    .await?;
                }
                let d = read(get("session/review").query(&[("id", id)])).await?;
                let review = &d["review"];
                if d["result"] != "success"
                    || !review.is_object()
                    || (!review["session_id"].is_null() && review["session_id"] != id)
                {
                    return Err(unavailable());
                }
                return Ok(select(review, &["rating", "message", "answer"]));
            }
            Member::Plans => (get("user/plans"), &["id", "price", "bonus", "title"]),
            Member::Operations {
                page,
                kind,
                date_in,
            } if page > 0 && kind.unwrap_or(0) <= 2 => (
                list("user/operations", page, 24)
                    .query(&[("type", kind)])
                    .query(&[("date_in", date_in)]),
                &["id", "date_in", "type", "type_text", "value", "description"],
            ),
            Member::History {
                page,
                status,
                pc_id,
                game_id,
                date_start,
                date_end,
            } if page > 0 && status.unwrap_or(0) <= 2 => (
                list("session", page, 24)
                    .query(&[("status", status)])
                    .query(&[("pc_id", pc_id), ("game_id", game_id)])
                    .query(&[("date_start", date_start), ("date_end", date_end)]),
                SESSION,
            ),
            Member::Choices { page } if page > 0 => (
                list("session", page, 100),
                &["pc_id", "pc_name", "game_id", "game_name"],
            ),
            _ => return Err(bad()),
        };
        let request = if choices {
            request.query(&[("fields", fields.join(","))])
        } else {
            request
        };
        let data = read(request).await?;
        let items: Vec<_> = data["items"]
            .as_array()
            .ok_or_else(unavailable)?
            .iter()
            .map(|x| select(x, fields))
            .collect();
        Ok(
            json!({"items":items,"meta":select(&data["_meta"],&["currentPage","pageCount","totalCount"])}),
        )
    }
}

pub(super) async fn handle(
    app: Data<App>,
    hub: Data<FogHub>,
    req: HttpRequest,
    body: Json<Member>,
) -> Result<HttpResponse, Error> {
    let Some(key) = cookie_id(&req, FOG_COOKIE) else {
        return Ok(HttpResponse::Unauthorized().finish());
    };
    let (owner, token) = app.foghub_credentials(key).await?;
    Ok(
        match hub.member_data(body.into_inner(), owner, &token).await {
            Ok(value) => HttpResponse::Ok()
                .insert_header(("Cache-Control", "no-store"))
                .json(value),
            Err(response) => response,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preference_updates_are_scoped() {
        assert!(valid_changes(
            &json!({"region":null,"interval":3,"resume":true}),
            true
        ));
        assert!(valid_changes(&json!({"notify_session":false}), false));
        for value in [
            json!({"id":7}),
            json!({"balance":1}),
            json!({"resume":"true"}),
            json!({}),
        ] {
            assert!(!valid_changes(&value, true));
            assert!(!valid_changes(&value, false));
        }
        assert!(!valid_changes(&json!({"notify_session":true}), true));
        assert!(!valid_changes(&json!({"only_fh":true}), false));
    }

    #[test]
    fn member_selection_excludes_unrelated_account_fields() {
        let data = json!({"region":12,"resume":false,"id":5,"referral":"example"});
        assert_eq!(select(&data, PROFILE), json!({"region":12,"resume":false}));
        assert!(
            serde_json::from_value::<Member>(json!({"action":"pay","plan_id":5,"amount":42}))
                .is_err()
        );
    }
}
