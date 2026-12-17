//! A rental uses a temporary identity, never the user's persistent local hosts.
use anyhow::{Context, Result, ensure};
use moonlight_common::{
    crypto::{Certificate, PrivateKey, rustcrypto::CRYPTO_PROVIDER as CRYPTO},
    proto::{
        http::HttpsClient,
        pair::client::{ClientPairing, ClientPairingOutput as Step},
    },
    tokio::MoonlightClient,
    types::http::{
        ClientInfo,
        pair::{PairEndpoint, PairPin, PairResponse},
    },
};
use std::net::Ipv4Addr;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
};
use uuid::Uuid;

fn public(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !ip.is_private()
        && !ip.is_loopback()
        && !ip.is_link_local()
        && !ip.is_documentation()
        && a != 0
        && a < 224
        && !(a == 100 && (64..128).contains(&b))
        && !(a == 198 && (18..=19).contains(&b))
        && !(a == 192 && ((b == 0 && c == 0) || (b == 88 && c == 99)))
}

fn request_id(unique_id: &str) -> Result<ClientInfo> {
    let mut bytes = [0; 16];
    crate::random_bytes(&mut bytes)?;
    Ok(ClientInfo {
        unique_id: unique_id.to_owned(),
        uuid: uuid::Builder::from_random_bytes(bytes).into_uuid(),
    })
}

struct Exchange {
    socket: TcpStream,
    http: HttpsClient<PairEndpoint>,
}
impl Exchange {
    async fn send(address: &str, http: HttpsClient<PairEndpoint>) -> Result<Self> {
        let mut out = Self {
            socket: TcpStream::connect(address).await?,
            http,
        };
        out.flush().await?;
        Ok(out)
    }
    async fn flush(&mut self) -> Result<()> {
        let mut buf = [0; 4096];
        loop {
            let n = self.http.poll_write(&mut buf)?;
            if n == 0 {
                return Ok(());
            }
            self.socket.write_all(&buf[..n]).await?;
        }
    }
    async fn response(mut self) -> Result<PairResponse> {
        let mut buf = [0; 4096];
        let mut total = 0;
        loop {
            if let Some(r) = self.http.poll_output_response()? {
                return Ok(r);
            }
            let n = self.socket.read(&mut buf).await?;
            total += n;
            ensure!(total <= 1024 * 1024);
            if n == 0 {
                self.http.handle_disconnect()?;
                return self
                    .http
                    .poll_output_response()?
                    .context("incomplete response");
            }
            ensure!(self.http.handle_read(&buf[..n])? == n);
            self.flush().await?;
        }
    }
}

pub(super) struct Identity {
    address: String,
    port: u16,
    unique: String,
    uuid: Uuid,
    cert: Certificate,
    key: PrivateKey,
    server: Certificate,
}
impl Identity {
    async fn verified(&self) -> Result<MoonlightClient> {
        let mut client = MoonlightClient::new(
            self.address.clone(),
            self.port,
            Some(self.unique.clone()),
            &CRYPTO,
        )?;
        client.set_identity(self.cert.clone(), self.key.clone(), self.server.clone())?;
        let info = client.server_info().await?;
        ensure!(info.unique_id == self.uuid && info.paired);
        Ok(client)
    }
    pub(super) async fn apps(&self) -> Result<serde_json::Value> {
        let mut client = self.verified().await?;
        let current = client.server_info().await?.current_game;
        let apps = client.app_list().await?;
        Ok(
            serde_json::json!({"current":current,"apps":apps.into_iter().map(|a|serde_json::json!({"id":a.id.0,"title":a.title})).collect::<Vec<_>>()}),
        )
    }

    pub(super) async fn for_app(&self, requested: u32) -> Result<MoonlightClient> {
        let mut client = self.verified().await?;
        let current = client.server_info().await?.current_game;
        let apps = client.app_list().await?;
        ensure!(can_launch(
            current,
            requested,
            apps.iter().map(|app| app.id.0)
        ));
        Ok(client)
    }
}

// Moonlight resumes the running app even when the caller supplied a different ID.
fn can_launch(current: u32, requested: u32, mut apps: impl Iterator<Item = u32>) -> bool {
    requested != 0 && (current == 0 || current == requested) && apps.any(|id| id == requested)
}

pub(super) struct Pending {
    first: Exchange,
    state: ClientPairing,
    address: String,
    port: u16,
    https: u16,
    unique: String,
    uuid: Uuid,
    cert: Certificate,
    key: PrivateKey,
}
impl Pending {
    // Resolve once. Never use a browser-supplied address or re-resolve it during pairing.
    pub(super) async fn begin(
        endpoint: &str,
        unique: String,
        name: String,
    ) -> Result<(Self, PairPin)> {
        let (host, port) = endpoint.rsplit_once(':').context("endpoint")?;
        let port = port.parse::<u16>()?;
        ensure!(port != 0);
        let ip = tokio::net::lookup_host((host, port))
            .await?
            .find_map(|s| match s.ip() {
                std::net::IpAddr::V4(ip) if public(ip) => Some(ip),
                _ => None,
            })
            .context("public IPv4 required")?;
        let address = ip.to_string();
        let mut client =
            MoonlightClient::new(address.clone(), port, Some(unique.clone()), &CRYPTO)?;
        let info = client.server_info().await?;
        ensure!(!info.paired && info.https_port != 0);
        let mut b = [0; 4];
        crate::random_bytes(&mut b)?;
        let pin = PairPin::new(b[0] % 10, b[1] % 10, b[2] % 10, b[3] % 10).context("pin")?;
        let (cert, key) = CRYPTO
            .certificate_provider
            .generate_new_client_certificate()?;
        let mut state = ClientPairing::new(
            cert.clone(),
            key.clone(),
            info.app_version,
            name,
            pin,
            &CRYPTO,
        )?;
        let Step::SendHttpPairRequest(req) = state.poll_output()? else {
            anyhow::bail!("unexpected first step")
        };
        let addr = format!("{address}:{port}");
        let first =
            Exchange::send(&addr, HttpsClient::http(&addr, request_id(&unique)?, req)?).await?;
        Ok((
            Self {
                first,
                state,
                address,
                port,
                https: info.https_port,
                unique,
                uuid: info.unique_id,
                cert,
                key,
            },
            pin,
        ))
    }
    pub(super) async fn complete(self) -> Result<Identity> {
        let Self {
            first,
            mut state,
            address,
            port,
            https,
            unique,
            uuid,
            cert,
            key,
        } = self;
        state.handle_response(first.response().await?)?;
        let mut server = None;
        loop {
            let (addr, http) = match state.poll_output()? {
                Step::SetServerIdentifier(id) => {
                    ensure!(server.is_none());
                    server = Some(id);
                    continue;
                }
                Step::SendHttpPairRequest(req) => {
                    let addr = format!("{address}:{port}");
                    let http = HttpsClient::http(&addr, request_id(&unique)?, req)?;
                    (addr, http)
                }
                Step::SendHttpsPairRequest(req) => {
                    let addr = format!("{address}:{https}");
                    let http = HttpsClient::https(
                        &addr,
                        request_id(&unique)?,
                        req,
                        cert.clone(),
                        key.clone(),
                        server.clone().context("missing identity")?,
                        &CRYPTO,
                    )?;
                    (addr, http)
                }
                Step::Success => break,
            };
            state.handle_response(Exchange::send(&addr, http).await?.response().await?)?;
        }
        let identity = Identity {
            address,
            port,
            unique,
            uuid,
            cert,
            key,
            server: server.context("missing certificate")?,
        };
        // Apollo can publish PairStatus slightly after accepting the challenge.
        for _ in 0..3 {
            if identity.verified().await.is_ok() {
                return Ok(identity);
            }
            tokio::time::sleep(std::time::Duration::from_millis(450)).await;
        }
        identity.verified().await?;
        Ok(identity)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rental_launch_requires_published_app_and_matching_resume() {
        let allowed = |current, requested| can_launch(current, requested, [10, 20].into_iter());
        assert!(allowed(0, 10));
        assert!(allowed(20, 20));
        assert!(!allowed(20, 10));
        assert!(!allowed(0, 30));
        assert!(!allowed(30, 30));
        assert!(!allowed(0, 0));
    }
    #[actix_web::test]
    async fn foghub_exchange_writes_before_waiting_for_approval() -> Result<()> {
        use moonlight_common::types::http::pair::{PairRequest, phase5::PairPhase5Request};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?.to_string();
        let request = PairRequest::Phase5(PairPhase5Request {
            device_name: "test".into(),
        });
        let http = HttpsClient::http(&addr, request_id("test")?, request)?;
        let pending = Exchange::send(&addr, http).await?;
        let (mut socket, _) = listener.accept().await?;
        let mut buf = [0; 4096];
        let n = tokio::time::timeout(std::time::Duration::from_secs(2), socket.read(&mut buf))
            .await??;
        assert!(buf[..n].starts_with(b"GET /pair?"));
        socket
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nbad")
            .await?;
        drop(socket);
        assert!(pending.response().await.is_err());
        Ok(())
    }

    #[test]
    fn foghub_addresses() {
        for addr in [
            "127.0.0.1",
            "0.0.0.0",
            "10.1.1.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
        ] {
            assert!(!super::public(addr.parse().expect("valid test IP address")));
        }
        assert!(super::public([1, 1, 1, 1].into()));
    }
}
