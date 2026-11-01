import { type Op, camel, HEADER } from "./model";

function method(op: Op): string {
  const fields = op.body ?? op.query;
  const kind = op.body ? "body" : "query";
  const params = [
    ...op.pathParams.map((p) => `string $${camel(p)}`),
    ...(fields.length ? [`array $${kind} = []`] : []),
  ];
  const path = op.pathParams.reduce(
    (s, p) => s.replace(`{${p}}`, `" . self::enc($${camel(p)}) . "`),
    op.path,
  );
  const doc = [
    `    /**`,
    `     * ${op.summary}.`,
    ...(fields.length ? [`     *`] : []),
    ...fields
      .map(
        (f) =>
          `     * @param array $${kind} ${f.name}${f.required ? " (required)" : ""}${f.description ? `: ${f.description}` : ""}${f.enum ? ` One of: ${f.enum.join(", ")}.` : ""}`,
      )
      .slice(0, 0),
    ...fields.map(
      (f) =>
        `     * ${kind}.${f.name}${f.required ? " (required)" : ""}${f.description ? `: ${f.description}` : ""}${f.enum ? ` One of: ${f.enum.join(", ")}.` : ""}`,
    ),
    `     */`,
  ].join("\n");
  return `${doc}
    public function ${camel(op.id)}(${params.join(", ")}): mixed
    {
        return $this->request('${op.method}', "${path}", ${fields.length && kind === "query" ? "$query" : "[]"}, ${fields.length && kind === "body" ? "$body" : "null"});
    }
`;
}

export function php(ops: Op[]): string {
  return `<?php
// ${HEADER}

declare(strict_types=1);

namespace Bablefy;

/** The API answered with an error status, or could not be reached (status 0). */
class BablefyException extends \\RuntimeException
{
    public function __construct(public readonly int $status, string $message, public readonly mixed $details = null)
    {
        parent::__construct($status === 0 ? $message : "$status: $message", $status);
    }
}

/**
 * Bablefy API client for an organization API key (Settings > API keys).
 *
 *     $client = new \\Bablefy\\Client(apiKey: 'lk_...');
 *     foreach ($client->iterKeys($projectId) as $key) { echo $key['name'], "\\n"; }
 */
class Client
{
    public const VERSION = '0.1.0';
    public const DEFAULT_URL = 'https://bablefy.aliraza432.workers.dev';

    private string $apiKey;
    private string $baseUrl;

    public function __construct(
        ?string $apiKey = null,
        ?string $baseUrl = null,
        private float $timeout = 30.0,
        private int $maxRetries = 3,
    ) {
        $this->apiKey = $apiKey ?? (getenv('BABLEFY_API_KEY') ?: '');
        if ($this->apiKey === '') {
            throw new \\InvalidArgumentException('Pass apiKey or set BABLEFY_API_KEY');
        }
        $this->baseUrl = rtrim($baseUrl ?? (getenv('BABLEFY_URL') ?: self::DEFAULT_URL), '/');
    }

    /** Yields every key of a project, following the cursor until the last page. */
    public function iterKeys(string $projectId, array $query = []): \\Generator
    {
        $cursor = null;
        do {
            $page = $this->listKeys($projectId, $cursor === null ? $query : [...$query, 'cursor' => $cursor]);
            foreach ($page['keys'] ?? [] as $key) {
                yield $key;
            }
            $cursor = $page['next_cursor'] ?? null;
        } while ($cursor !== null && $cursor !== '');
    }

    private static function enc(string $value): string
    {
        return rawurlencode($value);
    }

    private function request(string $method, string $path, array $query, ?array $body): mixed
    {
        $url = $this->baseUrl . '/api/public/v1' . $path;
        $query = array_filter($query, static fn ($v) => $v !== null);
        if ($query) {
            $url .= '?' . http_build_query(array_map(static fn ($v) => is_bool($v) ? ($v ? 'true' : 'false') : $v, $query), '', '&', PHP_QUERY_RFC3986);
        }
        $payload = $body === null ? null : json_encode(array_filter($body, static fn ($v) => $v !== null), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
        for ($attempt = 0;; $attempt++) {
            $ch = curl_init($url);
            $retryAfter = null;
            curl_setopt_array($ch, [
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT_MS => (int) ($this->timeout * 1000),
                CURLOPT_HTTPHEADER => array_merge([
                    'Authorization: Bearer ' . $this->apiKey,
                    'Accept: application/json',
                    'User-Agent: bablefy-php/' . self::VERSION,
                ], $payload !== null ? ['Content-Type: application/json'] : []),
                CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$retryAfter): int {
                    if (stripos($line, 'retry-after:') === 0) {
                        $retryAfter = trim(substr($line, 12));
                    }
                    return strlen($line);
                },
            ]);
            if ($payload !== null) {
                curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
            }
            $raw = curl_exec($ch);
            $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $error = curl_error($ch);
            curl_close($ch);
            if ($raw === false) {
                if ($method === 'GET' && $attempt < $this->maxRetries) {
                    self::pause(null, $attempt);
                    continue;
                }
                throw new BablefyException(0, "Could not reach {$this->baseUrl}: $error");
            }
            if ($code < 400) {
                return $raw === '' ? null : json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
            }
            $retriable = $code === 429 || ($code >= 500 && in_array($method, ['GET', 'PUT', 'DELETE'], true));
            if ($retriable && $attempt < $this->maxRetries) {
                self::pause($retryAfter, $attempt);
                continue;
            }
            $payloadErr = json_decode((string) $raw, true);
            throw new BablefyException($code, is_array($payloadErr) && isset($payloadErr['error']) ? (string) $payloadErr['error'] : "HTTP $code", is_array($payloadErr) ? ($payloadErr['details'] ?? null) : null);
        }
    }

    private static function pause(?string $retryAfter, int $attempt): void
    {
        $seconds = min(0.5 * (2 ** $attempt), 8.0);
        if ($retryAfter !== null && is_numeric($retryAfter)) {
            $seconds = min((float) $retryAfter, 30.0);
        }
        usleep((int) ($seconds * 1_000_000));
    }

    // Operations -----------------------------------------------------------------------------------------------------

${ops.map(method).join("\n")}}
`;
}
