"""Exercise a disposable Apache vhost against a loopback WebSocket stub."""

import socket
import ssl
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer


class Upgrade(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        if self.headers.get("Upgrade", "").lower() != "websocket":
            self.send_error(400)
            return
        self.send_response(101)
        self.send_header("Connection", "Upgrade")
        self.send_header("Upgrade", "websocket")
        # RFC 6455 example handshake
        self.send_header("Sec-WebSocket-Accept", "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")
        self.end_headers()
        payload = self.path.encode("ascii")
        self.wfile.write(bytes([0x81, len(payload)]) + payload)
        self.close_connection = True


def check(path):
    # The disposable runner uses a self-signed certificate. Connect only to loopback.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    with socket.create_connection(("127.0.0.1", 443), timeout=10) as raw:
        with context.wrap_socket(raw, server_hostname="web.foghub.ru") as client:
            client.sendall((
                f"GET {path} HTTP/1.1\r\nHost: web.foghub.ru\r\n"
                "Origin: https://web.foghub.ru\r\nConnection: Upgrade\r\n"
                "Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\n"
                "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
            ).encode("ascii"))
            with client.makefile("rb") as response:
                status = response.readline()
                if not status.startswith(b"HTTP/1.1 101 "):
                    raise RuntimeError(status)
                while response.readline() not in (b"\r\n", b""):
                    pass
                expected = bytes([0x81, len(path)]) + path.encode("ascii")
                if response.read(len(expected)) != expected:
                    raise RuntimeError("Incorrect WebSocket payload or path")
                print("101", path)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 8080), Upgrade) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            check("/api/host/stream/web_socket")
            check("/api/foghub/play/1/host/stream/web_socket")
        finally:
            server.shutdown()
