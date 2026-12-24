# SPDX-License-Identifier: AGPL-3.0-only
"""Stateless MCP subset for the Personal v1 SDK. No inbound approval method."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from secrets import token_urlsafe
from threading import Thread

from session import Session


def tool(name, description, field, limits):
    return {"name": name, "description": description,
            "inputSchema": {"type": "object", "additionalProperties": False,
                            "required": [field], "properties": {field: {"type": "string", **limits}}}}


TOOLS = [
    tool("desktop_propose_note",
         "Propose one visible line for a blank Windows Notepad tab. Requires local approval "
         "within 45 seconds. Pending does not mean written. Do not retry. Check desktop_note_status.",
         "text", {"minLength": 1, "maxLength": 160}),
    tool("desktop_note_status",
         "Check a ticket. Only verified means the inserted text matched. No file is saved. "
         "Never retry unverified writes.", "ticket", {"pattern": "^[a-f0-9]{32}$"}),
]
VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")


def call(session, params):
    name, args = params.get("name"), params.get("arguments")
    if type(args) is not dict:
        raise ValueError()
    if name == "desktop_propose_note" and set(args) == {"text"}:
        preview = session.propose(args["text"])
        return {"ticket": preview.ticket, "state": "pending", "expiresInSeconds": 45}
    if name == "desktop_note_status" and set(args) == {"ticket"}:
        ticket = args["ticket"]
        if type(ticket) is str and len(ticket) == 32 and all(c in "0123456789abcdef" for c in ticket):
            return {"state": session.status(ticket)}
    raise ValueError()


def rpc(session, data):
    error = {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
    if type(data) is not dict or data.get("jsonrpc") != "2.0":
        return error
    method = data.get("method")
    if "id" not in data:
        return None if method == "notifications/initialized" else error
    if type(data["id"]) not in (int, str) or type(data.get("params", {})) is not dict:
        return error
    params = data.get("params", {})
    reply = {"jsonrpc": "2.0", "id": data["id"]}
    if method == "initialize":
        version = params.get("protocolVersion")
        result = {"protocolVersion": version if version in VERSIONS else VERSIONS[0],
                  "capabilities": {"tools": {}},
                  "serverInfo": {"name": "lukas-desktop", "version": "0.1.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        try:
            payload = call(session, params)
            result = {"content": [{"type": "text", "text": json.dumps(payload)}]}
        except ValueError:
            result = {"isError": True, "content": [{"type": "text",
                      "text": "Invalid or busy. No new request accepted."}]}
    else:
        return {**reply, "error": {"code": -32601, "message": "Unknown method"}}
    return {**reply, "result": result}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass  # The endpoint path is private.

    def do_GET(self):
        self.respond(405)

    def respond(self, status, payload=None):
        body = b"" if payload is None else json.dumps(payload).encode("ascii")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if (self.path != self.server.route or self.headers.get_all("Host") != [self.server.host]
                or "Origin" in self.headers or "Transfer-Encoding" in self.headers):
            return self.respond(403)
        if self.headers.get_content_type() != "application/json":
            return self.respond(415)
        if self.headers.get("MCP-Protocol-Version", VERSIONS[0]) not in VERSIONS:
            return self.respond(400)
        lengths = self.headers.get_all("Content-Length") or []
        if (len(lengths) != 1 or len(lengths[0]) > 5 or not lengths[0].isascii()
                or not lengths[0].isdigit() or not 0 < int(lengths[0]) <= 16384):
            return self.respond(413)
        try:
            raw = self.rfile.read(int(lengths[0]))
            if len(raw) != int(lengths[0]):
                return self.respond(400)
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            return self.respond(400)
        result = rpc(self.server.session, data)
        self.respond(202 if result is None else 200, result)


class Bridge(HTTPServer):
    allow_reuse_address = False

    def __init__(self, session: Session):
        super().__init__(("127.0.0.1", 0), Handler)
        self.session = session
        self.host = "127.0.0.1:" + str(self.server_port)
        self.route = "/mcp/" + token_urlsafe(24)
        self.url = "http://" + self.host + self.route

    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(3)
        return sock, addr

    def handle_error(self, request, client_address):
        pass  # No payloads or private endpoint paths in console tracebacks.

    def __enter__(self):
        Thread(target=self.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()
        return self

    def __exit__(self, *exc):
        self.session.close()
        self.shutdown()
        self.server_close()
