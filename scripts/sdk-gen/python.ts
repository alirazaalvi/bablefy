import { type Op, type Prop, snake, HEADER } from "./model";

const PY_RESERVED = new Set([
  "from",
  "class",
  "import",
  "global",
  "in",
  "is",
  "not",
  "or",
  "and",
  "def",
  "del",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
  "lambda",
  "None",
  "True",
  "False",
]);
const pyName = (n: string) => (PY_RESERVED.has(snake(n)) ? `${snake(n)}_` : snake(n));
const pyType = (p: Prop) =>
  ({
    string: "str",
    integer: "int",
    number: "float",
    boolean: "bool",
    array: "List[Any]",
    object: "Dict[str, Any]",
  })[p.type];

function method(op: Op): string {
  const fields = op.body ?? op.query;
  const required = fields.filter((f) => f.required);
  const optional = fields.filter((f) => !f.required);
  const sig = [
    "self",
    ...op.pathParams.map((p) => `${pyName(p)}: str`),
    ...(fields.length ? ["*"] : []),
    ...required.map((f) => `${pyName(f.name)}: ${pyType(f)}`),
    ...optional.map((f) => `${pyName(f.name)}: Optional[${pyType(f)}] = None`),
  ].join(", ");
  const path = op.pathParams.reduce((s, p) => s.replace(`{${p}}`, `{_q(${pyName(p)})}`), op.path);
  const dict = `{${fields.map((f) => `"${f.name}": ${pyName(f.name)}`).join(", ")}}`;
  const where = op.body ? `body=_clean(${dict})` : op.query.length ? `query=_clean(${dict})` : "";
  const doc = [
    `"""${op.summary}.`,
    ...fields
      .filter((f) => f.enum || f.description)
      .map(
        (f) =>
          `\n        ${pyName(f.name)}: ${[f.description, f.enum ? `One of: ${f.enum.join(", ")}.` : ""].filter(Boolean).join(". ").replace(/\.\./g, ".")}`,
      ),
    `"""`,
  ].join("");
  return `    def ${snake(op.id)}(${sig}) -> Any:
        ${doc}
        return self._request("${op.method}", f"${path}"${where ? `, ${where}` : ""})
`;
}

export function python(ops: Op[]): string {
  return `# ${HEADER}
"""Bablefy API client: manage projects, keys and translations from Python."""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

__all__ = ["Bablefy", "BablefyError"]
__version__ = "0.1.0"
DEFAULT_URL = "https://bablefy.aliraza432.workers.dev"


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class BablefyError(Exception):
    """The API answered with an error status (or could not be reached: status 0)."""

    def __init__(self, status: int, message: str, details: Any = None) -> None:
        super().__init__(f"{status}: {message}" if status else message)
        self.status = status
        self.message = message
        self.details = details


def _q(value: str) -> str:
    return urllib.parse.quote(str(value), safe="")


def _clean(values: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in values.items() if v is not None}


_MAX_AGE = re.compile(r"(?:^|[\\s,])max-age=(\\d+)", re.IGNORECASE)


def _max_age(cache_control: Optional[str]) -> int:
    match = _MAX_AGE.search(cache_control or "")
    return int(match.group(1)) if match else 0


class Bablefy:
    """Client for an organization API key (Settings > API keys).

    \`\`\`
    client = Bablefy(api_key="lk_...")
    for key in client.iter_keys(project_id):
        print(key["name"])
    \`\`\`

    Reads are cached the way HTTP says (RFC 9111): the server's ETag is sent back as \`If-None-Match\` and a 304 reuses
    the stored body, a response is used without asking while its \`Cache-Control: max-age\` lasts, and any write
    clears the cache. Pass \`cache=False\` to turn it off; \`clear_cache()\` empties it.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        timeout: float = 30.0,
        max_retries: int = 3,
        cache: bool = True,
        cache_size: int = 256,
    ) -> None:
        self.api_key = api_key or os.environ.get("BABLEFY_API_KEY", "")
        if not self.api_key:
            raise ValueError("Pass api_key or set BABLEFY_API_KEY")
        mode = os.environ.get("BABLEFY_DEPLOYMENT_MODE", "")
        if mode not in ("", "hosted", "self-hosted"):
            raise ValueError("BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted")
        destination = base_url or os.environ.get("BABLEFY_URL")
        if mode == "self-hosted" and not destination:
            raise ValueError("Self-hosted mode requires an explicit destination URL")
        if not destination and mode != "hosted":
            raise ValueError("Select hosted mode explicitly or provide an explicit destination URL")
        destination = destination or DEFAULT_URL
        try:
            parsed = urllib.parse.urlsplit(destination)
            if not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or not (parsed.scheme == "https" or (parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1"))):
                raise ValueError()
            _ = parsed.port
        except ValueError:
            raise ValueError("Destination must be HTTPS without credentials, query or fragment (HTTP is allowed for localhost)") from None
        self.base_url = destination.rstrip("/")
        self.timeout = timeout
        self.max_retries = max_retries
        self._cache_enabled = cache and cache_size > 0
        self._cache_size = cache_size
        # url -> (etag, body, stored_at, max_age_seconds); bodies are kept as text so callers never share objects.
        self._cache: "OrderedDict[str, Tuple[str, bytes, float, int]]" = OrderedDict()
        self._cache_lock = threading.Lock()
        self._clock: Callable[[], float] = time.monotonic

    # Cache ---------------------------------------------------------------------------------------------------------
    def clear_cache(self) -> None:
        """Forgets every stored response."""
        with self._cache_lock:
            self._cache.clear()

    def _cache_get(self, url: str) -> Optional[Tuple[str, bytes, float, int]]:
        if not self._cache_enabled:
            return None
        with self._cache_lock:
            hit = self._cache.get(url)
            if hit:
                self._cache.move_to_end(url)
            return hit

    def _cache_put(self, url: str, etag: Optional[str], body: bytes, cache_control: Optional[str]) -> None:
        if not self._cache_enabled or not etag or "no-store" in (cache_control or "").lower():
            return
        with self._cache_lock:
            self._cache[url] = (etag, body, self._clock(), _max_age(cache_control))
            self._cache.move_to_end(url)
            while len(self._cache) > self._cache_size:
                self._cache.popitem(last=False)

    # Transport -----------------------------------------------------------------------------------------------------
    def _request(
        self,
        method: str,
        path: str,
        query: Optional[Dict[str, Any]] = None,
        body: Optional[Dict[str, Any]] = None,
    ) -> Any:
        url = f"{self.base_url}/api/public/v1{path}"
        if query:
            url += "?" + urllib.parse.urlencode(
                {k: str(v).lower() if isinstance(v, bool) else v for k, v in query.items()}
            )
        data = json.dumps(body).encode() if body is not None else None
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
            "User-Agent": f"bablefy-python/{__version__}",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        cached = self._cache_get(url) if method == "GET" else None
        if cached:
            etag, body_bytes, stored_at, max_age = cached
            if max_age > 0 and self._clock() - stored_at < max_age:
                return json.loads(body_bytes) if body_bytes else None
            headers["If-None-Match"] = etag
        attempt = 0
        while True:
            req = urllib.request.Request(url, data=data, method=method, headers=headers)
            try:
                with urllib.request.build_opener(_NoRedirect()).open(req, timeout=self.timeout) as res:
                    raw = res.read()
                    if method == "GET":
                        self._cache_put(url, res.headers.get("ETag"), raw, res.headers.get("Cache-Control"))
                    else:
                        self.clear_cache()  # a write may change anything we have stored
                    return json.loads(raw) if raw else None
            except urllib.error.HTTPError as e:
                if e.code == 304 and cached:
                    # Unchanged: keep the stored body and start its freshness over (RFC 9111: a 304 without
                    # Cache-Control keeps the lifetime the stored response had).
                    refreshed = e.headers.get("Cache-Control")
                    self._cache_put(url, cached[0], cached[1], refreshed if refreshed else f"max-age={cached[3]}")
                    return json.loads(cached[1]) if cached[1] else None
                retriable = e.code == 429 or (e.code >= 500 and method in ("GET", "PUT", "DELETE"))
                if retriable and attempt < self.max_retries:
                    time.sleep(self._delay(e.headers.get("Retry-After"), attempt))
                    attempt += 1
                    continue
                raw = e.read()
                try:
                    payload = json.loads(raw) if raw else {}
                except ValueError:
                    payload = {}
                raise BablefyError(e.code, payload.get("error", e.reason), payload.get("details")) from None
            except (urllib.error.URLError, TimeoutError) as e:
                if method == "GET" and attempt < self.max_retries:
                    time.sleep(self._delay(None, attempt))
                    attempt += 1
                    continue
                raise BablefyError(0, f"Could not reach {self.base_url}: {e}") from None

    @staticmethod
    def _delay(retry_after: Optional[str], attempt: int) -> float:
        try:
            if retry_after:
                return min(float(retry_after), 30.0)
        except ValueError:
            pass
        return min(0.5 * (2**attempt), 8.0)

    # Helpers -------------------------------------------------------------------------------------------------------
    def iter_keys(self, project_id: str, **query: Any) -> Iterator[Dict[str, Any]]:
        """Yields every key of a project, following the cursor until the last page."""
        cursor: Optional[str] = None
        while True:
            page = self.list_keys(project_id, cursor=cursor, **query)
            yield from page["keys"]
            cursor = page.get("next_cursor")
            if not cursor:
                return

    # Operations ----------------------------------------------------------------------------------------------------
${ops.map(method).join("\n")}`;
}
