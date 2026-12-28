"""Serve CampusFlow on this computer and open it in the default browser."""

from pathlib import Path
from threading import Thread
import webbrowser

from server import ADMIN_USERNAME, DEMO_ADMIN_PASSWORD, CampusFlowServer


def main():
    project = Path(__file__).resolve().parent
    data = project / ".campusflow"
    data.mkdir(exist_ok=True)
    database = data / "reports.sqlite3"
    try:
        server = CampusFlowServer(("127.0.0.1", 8000), project, database)
    except OSError:
        server = CampusFlowServer(("127.0.0.1", 0), project, database)

    with server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"CampusFlow is running at {url}", flush=True)
        print(f"Admin page: {url}admin")
        print(f"Admin username: {ADMIN_USERNAME}")
        print(f"Admin password: {DEMO_ADMIN_PASSWORD}", flush=True)
        print("If the browser does not open, copy that address into Chrome or Edge.")
        print("Keep this window open while using CampusFlow. Press Ctrl+C to stop.")
        Thread(target=webbrowser.open, args=(url,), daemon=True).start()

        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nCampusFlow stopped.")


if __name__ == "__main__":
    main()
