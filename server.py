"""Local CampusFlow API and persistent report storage."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import secrets
import socket
import sqlite3
from urllib.parse import urlsplit


STATUSES = ("Submitted", "In progress", "Resolved")
CATEGORIES = ("Water", "Electricity")
ADMIN_USERNAME = "admin"
DEMO_ADMIN_PASSWORD = "password"
SESSION_SECONDS = 8 * 60 * 60
STATIC = {
    "/": ("index.html", "text/html"),
    "/index.html": ("index.html", "text/html"),
    "/admin": ("index.html", "text/html"),
    "/admin/": ("index.html", "text/html"),
    "/styles.css": ("styles.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
}


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def report_fields(payload):
    if not isinstance(payload, dict) or payload.get("category") not in CATEGORIES:
        raise ApiError(400, "Choose Water or Electricity.")
    fields = {"category": payload["category"]}
    for name, limit in (("title", 80), ("location", 80), ("description", 500)):
        value = payload.get(name)
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
            raise ApiError(400, f"Enter a {name} of up to {limit} characters.")
        fields[name] = value.strip()
    return fields


def sample_reports():
    examples = (
        ("Water", "Leaking washroom tap", "Main block · Ground floor", 0, "The middle tap in the ground-floor washroom drips after it is turned off."),
        ("Electricity", "Classroom lights left on", "Engineering block · Room 204", 1, "Overhead lights stay on after the last class."),
        ("Water", "Water tank overflowing", "Hostel A · Rooftop", 2, "Water flowed down the rooftop tank overflow pipe after the tank filled."),
        ("Electricity", "Corridor lights on in daylight", "Library · East corridor", 0, "The corridor lights stay on when the windows provide enough light."),
        ("Water", "Drinking fountain keeps running", "Sports complex · Entrance", 1, "The fountain runs for several minutes after the button is released."),
        ("Electricity", "Fans running in an empty lab", "Science block · Lab 3", 2, "Ceiling fans were left running in the empty lab."),
    )
    now = datetime.now(timezone.utc)
    for index, (category, title, location, step, description) in enumerate(examples):
        created = now - timedelta(days=index + 1)
        history = [
            {"status": status, "at": (created + timedelta(hours=offset)).isoformat(timespec="milliseconds")}
            for offset, status in enumerate(STATUSES[:step + 1])
        ]
        yield 106 - index, {
            "category": category, "title": title, "location": location,
            "description": description, "status": STATUSES[step], "demo": True,
            "createdAt": history[0]["at"], "history": history,
        }


def legacy_date(value):
    try:
        date = datetime.fromisoformat(value)
        if date.tzinfo is not None:
            return date.astimezone(timezone.utc).isoformat(timespec="milliseconds")
    except (TypeError, ValueError, OverflowError):
        pass
    raise ApiError(400, "An older report contains an invalid date.")


class ReportStore:
    def __init__(self, path):
        self.path = path
        with self.connection(write=True) as db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS reports (
                    id INTEGER PRIMARY KEY,
                    payload TEXT NOT NULL,
                    legacy_key TEXT UNIQUE
                )
            """)
            for number, report in sample_reports():
                db.execute("INSERT OR IGNORE INTO reports (id, payload) VALUES (?, ?)", (number, json.dumps(report)))

    @contextmanager
    def connection(self, write=False):
        db = sqlite3.connect(self.path)
        try:
            if write:
                db.execute("BEGIN IMMEDIATE")
            with db:
                yield db
        finally:
            db.close()

    def list(self):
        with self.connection() as db:
            return [
                {"id": f"CF-{number}", **json.loads(payload)}
                for number, payload in db.execute("SELECT id, payload FROM reports ORDER BY id DESC")
            ]

    def create(self, payload):
        report = report_fields(payload)
        at = timestamp()
        report.update(status="Submitted", createdAt=at, history=[{"status": "Submitted", "at": at}], demo=False)
        with self.connection(write=True) as db:
            inserted = db.execute("INSERT INTO reports (payload) VALUES (?)", (json.dumps(report),))
            return {"id": f"CF-{inserted.lastrowid}", **report}

    def update(self, number, payload):
        status = payload.get("status")
        note = payload.get("note", "")
        if status not in STATUSES or not isinstance(note, str) or len(note.strip()) > 500:
            raise ApiError(400, "Choose a status and keep the note to 500 characters or fewer.")
        note = note.strip()
        with self.connection(write=True) as db:
            row = db.execute("SELECT payload FROM reports WHERE id = ?", (number,)).fetchone()
            if row is None:
                raise ApiError(404, "That report could not be found.")
            report = json.loads(row[0])
            if payload.get("version") != len(report["history"]):
                raise ApiError(409, "The report changed. Reopen it to see the latest progress before saving.")
            if report["status"] == status and not note:
                raise ApiError(400, "Choose a different status or add a progress note.")
            report["status"] = status
            report["history"].append({"status": status, "at": timestamp(), "note": note})
            db.execute("UPDATE reports SET payload = ? WHERE id = ?", (json.dumps(report), number))
        return {"id": f"CF-{number}", **report}

    def import_legacy(self, entries):
        if not isinstance(entries, list) or not 1 <= len(entries) <= 250:
            raise ApiError(400, "Select between 1 and 250 older reports to import.")
        imported = 0
        with self.connection(write=True) as db:
            for entry in entries:
                report = report_fields(entry)
                old_id = entry.get("id")
                if not isinstance(old_id, str) or not re.fullmatch(r"CF-[0-9]{1,12}", old_id) or entry.get("demo"):
                    raise ApiError(400, "An older report has an invalid ID.")
                created = legacy_date(entry.get("createdAt"))
                history = entry.get("history")
                if not isinstance(history, list) or not history:
                    raise ApiError(400, "An older report is missing its status history.")
                events = []
                for event in history:
                    if not isinstance(event, dict) or event.get("status") not in STATUSES:
                        raise ApiError(400, "An older report has an invalid status.")
                    events.append({"status": event["status"], "at": legacy_date(event.get("at"))})
                report.update(status=events[-1]["status"], createdAt=created, history=events, demo=False)
                result = db.execute(
                    "INSERT OR IGNORE INTO reports (payload, legacy_key) VALUES (?, ?)",
                    (json.dumps(report), f"{old_id}/{created}"),
                )
                imported += result.rowcount
        return imported


class CampusFlowServer(ThreadingHTTPServer):
    def __init__(self, address, project, database, admin_password=DEMO_ADMIN_PASSWORD):
        self.project = project
        self.reports = ReportStore(database)
        self.admin_password = admin_password
        self.sessions = {}
        super().__init__(address, CampusFlowHandler)

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class CampusFlowHandler(BaseHTTPRequestHandler):
    def respond(self, status, body, content_type, cookie=None):
        self.send_response(status)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, payload, cookie=None):
        self.respond(status, json.dumps(payload).encode(), "application/json", cookie)

    def cookie_token(self):
        try:
            item = SimpleCookie(self.headers.get("Cookie", "")).get("campusflow_admin")
            return item.value if item else ""
        except CookieError:
            return ""

    def is_admin(self):
        expires = self.server.sessions.get(self.cookie_token())
        return bool(expires and expires > datetime.now(timezone.utc))

    def request_path(self):
        host = self.headers.get("Host")
        port = self.server.server_port
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            raise ApiError(403, "Use the local address printed by the CampusFlow launcher.")
        return urlsplit(self.path).path

    def read_json(self):
        origin = self.headers.get("Origin")
        if origin != f"http://{self.headers.get('Host')}":
            raise ApiError(403, "Open CampusFlow from its local address before submitting changes.")
        if self.headers.get_content_type() != "application/json":
            raise ApiError(415, "Send the request as JSON.")
        try:
            length = int(self.headers.get("Content-Length", ""))
            if not 0 < length <= 1_000_000:
                raise ApiError(413, "This request is too large or empty.")
            data = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeError):
            raise ApiError(400, "The request could not be read.") from None
        if not isinstance(data, dict):
            raise ApiError(400, "Invalid request.")
        return data

    def do_GET(self):
        try:
            path = self.request_path()
            if path == "/api/reports":
                self.send_json(200, self.server.reports.list())
            elif path == "/api/admin/session":
                self.send_json(200, {"signedIn": self.is_admin()})
            elif path in STATIC:
                filename, content_type = STATIC[path]
                self.respond(200, (self.server.project / filename).read_bytes(), content_type)
            else:
                raise ApiError(404, "Page not found.")
        except ApiError as error:
            self.send_json(error.status, {"error": str(error)})
        except (sqlite3.Error, OSError):
            self.send_json(500, {"error": "CampusFlow could not load the requested data."})

    def do_POST(self):
        try:
            path = self.request_path()
            data = self.read_json()
            if path == "/api/reports":
                self.send_json(201, self.server.reports.create(data))
                return
            if path == "/api/admin/login":
                username = data.get("username")
                password = data.get("password")
                if (
                    username != ADMIN_USERNAME
                    or not isinstance(password, str)
                    or not secrets.compare_digest(password.encode(), self.server.admin_password.encode())
                ):
                    raise ApiError(401, "Incorrect admin username or password.")
                token = secrets.token_urlsafe(32)
                expires = datetime.now(timezone.utc) + timedelta(seconds=SESSION_SECONDS)
                self.server.sessions.pop(self.cookie_token(), None)
                self.server.sessions[token] = expires
                self.send_json(200, {"signedIn": True}, f"campusflow_admin={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_SECONDS}")
                return
            if path.startswith("/api/admin/") and not self.is_admin():
                raise ApiError(401, "Sign in as admin to make this change.")
            if path == "/api/admin/logout":
                self.server.sessions.pop(self.cookie_token(), None)
                self.send_json(200, {"signedIn": False}, "campusflow_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0")
            elif path == "/api/admin/import":
                self.send_json(200, {"imported": self.server.reports.import_legacy(data.get("reports"))})
            elif match := re.fullmatch(r"/api/admin/reports/CF-([0-9]{1,12})", path):
                self.send_json(200, self.server.reports.update(int(match[1]), data))
            else:
                raise ApiError(404, "Page not found.")
        except ApiError as error:
            self.send_json(error.status, {"error": str(error)})
        except sqlite3.Error:
            self.send_json(500, {"error": "CampusFlow could not save this change. Try again."})
