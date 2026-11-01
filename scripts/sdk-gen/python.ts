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
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Iterator, List, Optional

__all__ = ["Bablefy", "BablefyError"]
__version__ = "0.1.0"
DEFAULT_URL = "https://bablefy.aliraza432.workers.dev"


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


class Bablefy:
    """Client for an organization API key (Settings > API keys).

    \`\`\`
    client = Bablefy(api_key="lk_...")
    for key in client.iter_keys(project_id):
        print(key["name"])
    \`\`\`
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        timeout: float = 30.0,
        max_retries: int = 3,
    ) -> None:
        self.api_key = api_key or os.environ.get("BABLEFY_API_KEY", "")
        if not self.api_key:
            raise ValueError("Pass api_key or set BABLEFY_API_KEY")
        self.base_url = (base_url or os.environ.get("BABLEFY_URL") or DEFAULT_URL).rstrip("/")
        self.timeout = timeout
        self.max_retries = max_retries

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
        attempt = 0
        while True:
            req = urllib.request.Request(url, data=data, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as res:
                    raw = res.read()
                    return json.loads(raw) if raw else None
            except urllib.error.HTTPError as e:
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
