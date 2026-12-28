"""Loopback-only HTTPS measurement. Requires JDK 17+ and openssl."""
import ssl, socket, threading, select, subprocess, tempfile
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path

root = Path(__file__).resolve().parents[2]
source = root / "app/src/main/java/com/chezteam/devicelink/DeviceHttp.java"

def main(bench):
    def run(*args):
        subprocess.run([str(x) for x in args], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
        "-keyout", bench/"key.pem", "-out", bench/"cert.pem", "-days", "2",
        "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost")
    run("keytool", "-importcert", "-noprompt", "-alias", "bench", "-file", bench/"cert.pem",
        "-keystore", bench/"trust.p12", "-storetype", "PKCS12", "-storepass", "changeit")
    run("javac", "-d", bench, source, root/"tests/measurement/Bench.java")
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def do_GET(self):
            if self.path != "/api/device/commands" or self.headers.get("Authorization") != "Bearer test-token":
                self.send_error(401)
                return
            data = b'{"commands":[]}'
            self.send_response_only(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            self.wfile.flush()
        def log_message(self, *args): pass
    class Server(HTTPServer):
        def process_request(self, request, addr):
            threading.Thread(target=self.handle_req, args=(request, addr), daemon=True).start()
        def handle_req(self, request, addr):
            try: self.finish_request(request, addr)
            except Exception: pass
            finally: self.shutdown_request(request)
    server = Server(("127.0.0.1", 0), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(bench/"cert.pem", bench/"key.pem")
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    listen = socket.socket()
    listen.bind(("127.0.0.1", 0))
    listen.listen()
    counts = [0, 0, 0]
    lock = threading.Lock()
    def relay(a):
        b = socket.create_connection(server.server_address)
        with lock: counts[2] += 1
        try:
            while True:
                ready, _, _ = select.select([a, b], [], [], 30)
                if not ready: return
                for sock in ready:
                    data = sock.recv(65536)
                    if not data: return
                    with lock: counts[0 if sock is a else 1] += len(data)
                    (b if sock is a else a).sendall(data)
        finally:
            a.close()
            b.close()
    def accept():
        while True:
            try:
                a, _ = listen.accept()
                threading.Thread(target=relay, args=(a,), daemon=True).start()
            except OSError: return
    threading.Thread(target=accept, daemon=True).start()
    process = subprocess.Popen(["java", "-Djavax.net.ssl.trustStore="+str(bench/"trust.p12"),
        "-Djavax.net.ssl.trustStorePassword=changeit", "-cp", str(bench), "Bench",
        str(listen.getsockname()[1])], stdout=subprocess.PIPE, text=True)
    last, rows = [0, 0, 0], []
    for line in process.stdout:
        int(line.strip())
        with lock: now = counts[:]
        rows.append([now[i]-last[i] for i in range(3)])
        last = now
    status = process.wait()
    server.shutdown()
    listen.close()
    if status or len(rows) != 30: raise RuntimeError("Falló la medición")
    print("Beats:", len(rows), "primero TX/RX:", rows[0][:2], "total TX/RX:", last[:2])
    print("Promedio reutilizado TX/RX:", sum(r[0] for r in rows[1:])/29,
          sum(r[1] for r in rows[1:])/29)

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        main(Path(directory))
