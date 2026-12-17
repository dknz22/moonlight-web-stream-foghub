use super::*;
use crate::config::{Config, StorageConfig};
use actix_web::{App as WebApp, HttpServer, test};
use std::net::TcpListener;

async fn upstream(req: HttpRequest, bytes: web::Bytes) -> HttpResponse {
    let body: Value = serde_json::from_slice(&bytes).unwrap_or_default();
    let user = json!({"id":7,"login":"Player","balance":1905,"private":"hidden"});
    let response = match req.path() {
        "/login" if body["login"] == "Direct" => {
            json!({"result":"success", "token":"mock-only", "user":user})
        }
        "/login" if body["login"] == "Denied" => return HttpResponse::Forbidden().finish(),
        "/login" if body["login"] == "Missing" => return HttpResponse::NotFound().finish(),
        "/login" if body["login"] == "Validation" => {
            return HttpResponse::UnprocessableEntity().json(json!([{"field":"password"}]));
        }
        "/login" if body["login"] == "Player" => {
            json!({"result":"2fa_required","two_factor_token":"challenge-only"})
        }
        "/login-2fa"
            if body["two_factor_token"] == "challenge-only" && body["code"] == "001234" =>
        {
            json!({"result":"success", "token":"mock-only", "user":user})
        }
        "/me"
            if req
                .headers()
                .get("authorization")
                .is_some_and(|v| v == "Bearer mock-only") =>
        {
            json!({"result":"success","user":user})
        }
        "/register" if body["align"] == true => json!({"result":"success","registered":true}),
        "/restore" | "/change-password" => json!({"result":"success"}),
        _ => return HttpResponse::Unauthorized().finish(),
    };
    HttpResponse::Ok().json(response)
}

#[actix_web::test]
async fn login_challenge_profile_isolation_and_logout() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/", listener.local_addr().unwrap());
    let server = HttpServer::new(|| WebApp::new().default_service(web::to(upstream)))
        // The local admin password hash can outlast the default idle interval in debug builds.
        .keep_alive(Duration::from_secs(60))
        .workers(1)
        .listen(listener)
        .unwrap()
        .run();
    let handle = server.handle();
    actix_web::rt::spawn(server);
    let path = std::env::temp_dir().join(format!(
        "fh-test-{}.json",
        SessionToken::new().unwrap().encode(&mut [0; 64])
    ));
    let app = Data::new(
        App::new(Config {
            data_storage: StorageConfig::Json {
                path: path.to_string_lossy().into_owned(),
                session_expiration_check_interval: Duration::from_secs(60),
            },
            ..Default::default()
        })
        .await
        .unwrap(),
    );
    let hub = FogHub {
        base,
        ..FogHub::new().unwrap()
    };
    let service = test::init_service(
        WebApp::new()
            .app_data(app.clone())
            .app_data(Data::new(hub))
            .service(crate::api::api_service()),
    )
    .await;
    let post = |value: Value| {
        test::TestRequest::post()
            .uri("/api/foghub/auth")
            .insert_header(("x-foghub-request", "1"))
            .set_json(value)
    };
    let call = |path: &str| test::TestRequest::get().uri(path);
    for (name, expected) in [
        ("Denied", 403),
        ("Missing", 502),
        ("Validation", 422),
        ("Rejected", 401),
    ] {
        let response = test::call_service(
            &service,
            post(json!({"action":"login","login":name,"password":"fixture"})).to_request(),
        )
        .await;
        assert_eq!(response.status().as_u16(), expected);
        if expected == 422 {
            let body: Value = test::read_body_json(response).await;
            assert_eq!(body, json!({"field":"password","status":422}));
        }
    }
    let direct = test::call_service(
        &service,
        post(json!({"action":"login","login":"Direct","password":"fixture"})).to_request(),
    )
    .await;
    assert_eq!(direct.status(), 200);
    assert!(direct.response().cookies().any(|c| c.name() == FOG_COOKIE));
    let response = test::call_service(
        &service,
        post(json!({"action":"login","login":"Player","password":"fixture"})).to_request(),
    )
    .await;
    let challenge = response
        .response()
        .cookies()
        .find(|c| c.name() == CHALLENGE)
        .unwrap()
        .into_owned();
    assert_eq!(challenge.http_only(), Some(true));
    let value: Value = test::read_body_json(response).await;
    assert_eq!(value, json!({"challenge":true,"expires_in":300}));
    let confirm = |code: &str| {
        post(json!({"action":"confirm","code":code}))
            .cookie(challenge.clone())
            .to_request()
    };
    assert_eq!(
        test::call_service(&service, confirm("0")).await.status(),
        422
    );
    let response = test::call_service(&service, confirm("001234")).await;
    let cookie = response
        .response()
        .cookies()
        .find(|c| c.name() == FOG_COOKIE)
        .unwrap()
        .into_owned();
    assert_eq!(cookie.http_only(), Some(true));
    let user: Value = test::read_body_json(response).await;
    assert_eq!(
        user,
        json!({"user":{"id":7,"login":"Player","balance":1905}})
    );
    assert_eq!(
        test::call_service(&service, confirm("001234"))
            .await
            .status(),
        410
    );
    let me = || call("/api/foghub/me").cookie(cookie.clone()).to_request();
    assert_eq!(
        test::call_and_read_body_json::<_, _, Value>(&service, me()).await,
        user
    );
    let details: Value = test::call_and_read_body_json(
        &service,
        call("/api/user").cookie(cookie.clone()).to_request(),
    )
    .await;
    assert_eq!(details["role"], "User");
    // Both viewers must keep the same role checks and require a signed-in user.
    for prefix in ["/api", "/api/foghub/play/12"] {
        let url = format!("{prefix}/host/stream/webrtc");
        let options = || {
            test::TestRequest::default()
                .method(actix_web::http::Method::OPTIONS)
                .uri(&url)
        };
        assert_eq!(
            test::try_call_service(&service, options().to_request())
                .await
                .map(|r| r.status())
                .unwrap_or_else(|e| e.error_response().status()),
            401
        );
        assert_eq!(
            test::call_service(&service, options().cookie(cookie.clone()).to_request())
                .await
                .status(),
            200
        );
        let ws = format!("{prefix}/host/stream/web_socket");
        assert_eq!(
            test::call_service(&service, call(&ws).to_request())
                .await
                .status(),
            401
        );
    }
    let other = app.foghub_login(8, "other".into()).await.unwrap();
    let again = app.foghub_login(7, "again".into()).await.unwrap();
    assert_ne!(
        app.user_by_session(other).await.unwrap().id(),
        app.user_by_session(again).await.unwrap().id()
    );
    assert_eq!(
        app.user_by_session(again).await.unwrap().id().0,
        details["id"].as_u64().unwrap() as u32
    );
    let mut invalid_cookie = cookie.clone();
    invalid_cookie.set_value(other.encode(&mut [0; 64]).to_owned());
    assert_eq!(
        test::call_service(
            &service,
            call("/api/foghub/me").cookie(invalid_cookie).to_request()
        )
        .await
        .status(),
        401
    );
    assert!(app.user_by_session(other).await.is_err());
    let admin = test::call_service(
        &service,
        test::TestRequest::post()
            .uri("/api/login")
            .set_json(json!({"name":"local","password":"local-fixture"}))
            .to_request(),
    )
    .await;
    let local = admin.response().cookies().next().unwrap().into_owned();
    let admin_user: Value = test::call_and_read_body_json(
        &service,
        call("/api/user")
            .insert_header(("x-moonlight-admin", "1"))
            .cookie(local)
            .cookie(cookie.clone())
            .to_request(),
    )
    .await;
    assert_eq!(admin_user["role"], "Admin");
    for action in [
        json!({"action":"register","login":"Player","password":"fixture1","align":true,"only_fh":false}),
        json!({"action":"restore","login":"Player"}),
        json!({"action":"reset","token":"fixture","password":"fixture1"}),
    ] {
        assert_eq!(
            test::call_service(&service, post(action).to_request())
                .await
                .status(),
            200
        );
    }
    assert_eq!(
        test::call_service(
            &service,
            post(json!({"action":"logout"}))
                .cookie(cookie.clone())
                .to_request()
        )
        .await
        .status(),
        200
    );
    assert_eq!(test::call_service(&service, me()).await.status(), 401);
    handle.stop(true).await;
    let _ = std::fs::remove_file(path);
}
