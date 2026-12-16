"""Serve the browser image locally, in a container, or inside a private VM."""

import argparse
import functools
import http.server
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / "web"


class StaticHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".wasm": "application/wasm",
    }

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def send_head(self):
        path = Path(self.translate_path(self.path)).resolve()
        if WEB not in path.parents and path != WEB:
            self.send_error(404)
            return None
        return super().send_head()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--bind", default="127.0.0.1")
    cli.add_argument("--port", default=8080, type=int)
    args = cli.parse_args()
    handler = functools.partial(StaticHandler, directory=str(WEB))
    with http.server.ThreadingHTTPServer((args.bind, args.port), handler) as server:
        print(f"OrbitOS is available at http://{args.bind}:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
