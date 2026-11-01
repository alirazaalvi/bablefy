import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from bablefy import Bablefy, BablefyError  # noqa: E402


class Server:
    """A throwaway API: records requests and replays queued responses."""

    def __init__(self):
        self.requests = []
        self.responses = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def _handle(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length).decode() if length else None
                outer.requests.append(
                    {"method": self.command, "path": self.path, "headers": dict(self.headers), "body": body}
                )
                status, payload, headers = outer.responses.pop(0) if outer.responses else (200, {}, {})
                data = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for k, v in headers.items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _handle

            def log_message(self, *args):
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()


class ClientTest(unittest.TestCase):
    def setUp(self):
        self.server = Server()
        self.client = Bablefy(api_key="lk_test", base_url=self.server.url, max_retries=2)

    def tearDown(self):
        self.server.close()

    def test_requires_a_key(self):
        os.environ.pop("BABLEFY_API_KEY", None)
        with self.assertRaises(ValueError):
            Bablefy()

    def test_sends_the_key_and_encodes_path_and_query(self):
        self.server.responses.append((200, {"keys": [], "next_cursor": None}, {}))
        self.client.list_keys("a/b c", environment="staging", limit=5)
        r = self.server.requests[0]
        self.assertEqual(r["method"], "GET")
        self.assertEqual(r["path"], "/api/public/v1/projects/a%2Fb%20c/keys?environment=staging&limit=5")
        self.assertEqual(r["headers"]["Authorization"], "Bearer lk_test")
        self.assertTrue(r["headers"]["User-Agent"].startswith("bablefy-python/"))

    def test_omits_unset_options_and_lowercases_booleans(self):
        self.client.export_file("p1", locale="es", all=True)
        self.assertEqual(
            self.server.requests[0]["path"], "/api/public/v1/projects/p1/export?locale=es&all=true"
        )

    def test_sends_a_json_body(self):
        self.server.responses.append((201, {"id": "k1"}, {}))
        out = self.client.import_file("p1", locale="es", format="json", filename="es.json", text="{}")
        self.assertEqual(out, {"id": "k1"})
        r = self.server.requests[0]
        self.assertEqual(r["method"], "POST")
        self.assertEqual(
            json.loads(r["body"]),
            {"locale": "es", "format": "json", "filename": "es.json", "text": "{}"},
        )
        self.assertEqual(r["headers"]["Content-Type"], "application/json")

    def test_reserved_word_parameters_keep_their_wire_name(self):
        self.client.report_summary(from_="2025-01-01", to="2025-02-01")
        self.assertIn("from=2025-01-01", self.server.requests[0]["path"])

    def test_raises_with_status_message_and_details(self):
        self.server.responses.append((400, {"error": "Invalid request", "details": ["locale: required"]}, {}))
        with self.assertRaises(BablefyError) as ctx:
            self.client.pre_translate("p1")
        self.assertEqual(ctx.exception.status, 400)
        self.assertEqual(ctx.exception.details, ["locale: required"])
        self.assertEqual(len(self.server.requests), 1)

    def test_retries_rate_limits_and_server_errors_on_safe_calls(self):
        self.server.responses += [(429, {"error": "slow down"}, {"Retry-After": "0"}), (503, {"error": "x"}, {}), (200, {"projects": []}, {})]
        self.assertEqual(self.client.list_projects(), {"projects": []})
        self.assertEqual(len(self.server.requests), 3)

    def test_does_not_retry_a_failed_post(self):
        self.server.responses += [(500, {"error": "boom"}, {}), (200, {"id": "x"}, {})]
        with self.assertRaises(BablefyError):
            self.client.create_key("p1", name="a", source_text="A")
        self.assertEqual(len(self.server.requests), 1)

    def test_gives_up_after_max_retries(self):
        self.server.responses += [(503, {"error": "down"}, {})] * 5
        with self.assertRaises(BablefyError) as ctx:
            self.client.list_projects()
        self.assertEqual(ctx.exception.status, 503)
        self.assertEqual(len(self.server.requests), 3)

    def test_iter_keys_follows_the_cursor(self):
        self.server.responses += [
            (200, {"keys": [{"name": "a"}, {"name": "b"}], "next_cursor": "c1"}, {}),
            (200, {"keys": [{"name": "c"}], "next_cursor": None}, {}),
        ]
        self.assertEqual([k["name"] for k in self.client.iter_keys("p1", limit=2)], ["a", "b", "c"])
        self.assertIn("cursor=c1", self.server.requests[1]["path"])

    def test_unreachable_server_is_a_bablefy_error(self):
        client = Bablefy(api_key="k", base_url="http://127.0.0.1:1", max_retries=0, timeout=1)
        with self.assertRaises(BablefyError) as ctx:
            client.list_projects()
        self.assertEqual(ctx.exception.status, 0)


if __name__ == "__main__":
    unittest.main()
