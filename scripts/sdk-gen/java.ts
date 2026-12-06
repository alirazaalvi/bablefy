import { type Op, camel, HEADER } from "./model";

function method(op: Op): string {
  const fields = op.body ?? op.query;
  const kind = op.body ? "body" : "query";
  const params = op.pathParams.map((p) => `String ${camel(p)}`);
  const path = op.pathParams.reduce(
    (s, p) => s.replace(`{${p}}`, `" + enc(${camel(p)}) + "`),
    op.path,
  );
  const doc = [
    `    /**`,
    `     * ${op.summary}.`,
    ...fields.map(
      (f) =>
        `     * <p>${kind} ${f.name}${f.required ? " (required)" : ""}${f.description ? `: ${f.description}` : ""}${f.enum ? ` One of: ${f.enum.join(", ")}.` : ""}`,
    ),
    `     */`,
  ].join("\n");
  const call = (arg: string) =>
    `        return request("${op.method}", "${path}", ${kind === "query" ? arg : "null"}, ${kind === "body" ? arg : "null"});`;
  if (!fields.length)
    return `${doc}\n    public JsonNode ${camel(op.id)}(${params.join(", ")}) {\n${call("null")}\n    }\n`;
  const full = [...params, `Map<String, ?> ${kind}`].join(", ");
  const short =
    op.body || fields.some((f) => f.required)
      ? ""
      : `    public JsonNode ${camel(op.id)}(${params.join(", ")}) {\n        return ${camel(op.id)}(${[...op.pathParams.map(camel), "null"].join(", ")});\n    }\n\n`;
  return `${doc}\n${short}    public JsonNode ${camel(op.id)}(${full}) {\n${call(kind)}\n    }\n`;
}

export function java(ops: Op[]): string {
  return `// ${HEADER}
package dev.bablefy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.function.LongSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bablefy API client for an organization API key (Settings &gt; API keys). Thread-safe.
 *
 * <pre>{@code
 * Bablefy client = Bablefy.builder().apiKey("lk_...").build();
 * for (JsonNode key : client.iterKeys(projectId)) System.out.println(key.get("name").asText());
 * }</pre>
 *
 * <p>Reads are cached the way HTTP says (RFC 9111): the server's ETag is sent back as {@code If-None-Match} and a 304
 * reuses the stored body, a response is used without asking while its {@code Cache-Control: max-age} lasts, and any
 * write clears the cache. {@code builder().cache(false)} turns it off; {@link #clearCache()} empties it.
 */
public final class Bablefy {
    public static final String VERSION = "0.1.0";
    public static final String DEFAULT_URL = "https://bablefy.aliraza432.workers.dev";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Set<String> RETRY_ON_SERVER_ERROR = Set.of("GET", "PUT", "DELETE");
    private static final Pattern MAX_AGE = Pattern.compile("(?:^|[\\\\s,])max-age=(\\\\d+)", Pattern.CASE_INSENSITIVE);

    /** A stored response; the body stays text so callers never share (and change) one parsed tree. */
    private static final class Cached {
        final String etag;
        final String body;
        final long storedAtNanos;
        final long maxAgeNanos;

        Cached(String etag, String body, long storedAtNanos, long maxAgeNanos) {
            this.etag = etag;
            this.body = body;
            this.storedAtNanos = storedAtNanos;
            this.maxAgeNanos = maxAgeNanos;
        }
    }

    private final String apiKey;
    private final String baseUrl;
    private final Duration timeout;
    private final int maxRetries;
    private final HttpClient http;
    private final boolean cacheEnabled;
    private final Map<String, Cached> cache;
    private final LongSupplier clock;

    /** The API answered with an error status, or could not be reached (status 0). */
    public static final class BablefyException extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final int status;
        private final transient JsonNode details;

        public BablefyException(int status, String message, JsonNode details) {
            super(status == 0 ? message : status + ": " + message);
            this.status = status;
            this.details = details;
        }

        public int status() { return status; }
        public JsonNode details() { return details; }
    }

    public static final class Builder {
        private String apiKey = System.getenv("BABLEFY_API_KEY");
        private String baseUrl = System.getenv("BABLEFY_URL");
        private Duration timeout = Duration.ofSeconds(30);
        private int maxRetries = 3;
        private boolean cache = true;
        private int cacheSize = 256;
        private LongSupplier clock = System::nanoTime;

        /** Cache GET responses (default true). */
        public Builder cache(boolean cache) { this.cache = cache; return this; }
        /** How many responses to keep (default 256). */
        public Builder cacheSize(int cacheSize) { this.cacheSize = cacheSize; return this; }
        /** Monotonic clock in nanoseconds; replace it in tests. */
        public Builder clock(LongSupplier clock) { this.clock = clock; return this; }
        public Builder apiKey(String apiKey) { this.apiKey = apiKey; return this; }
        public Builder baseUrl(String baseUrl) { this.baseUrl = baseUrl; return this; }
        public Builder timeout(Duration timeout) { this.timeout = timeout; return this; }
        public Builder maxRetries(int maxRetries) { this.maxRetries = maxRetries; return this; }
        public Bablefy build() { return new Bablefy(this); }
    }

    public static Builder builder() { return new Builder(); }

    private Bablefy(Builder b) {
        if (b.apiKey == null || b.apiKey.isEmpty()) throw new IllegalArgumentException("Pass apiKey or set BABLEFY_API_KEY");
        this.apiKey = b.apiKey;
        String mode = System.getenv("BABLEFY_DEPLOYMENT_MODE");
        if (mode != null && !mode.isEmpty() && !mode.equals("hosted") && !mode.equals("self-hosted")) throw new IllegalArgumentException("BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted");
        if ("self-hosted".equals(mode) && (b.baseUrl == null || b.baseUrl.isEmpty())) throw new IllegalArgumentException("Self-hosted mode requires an explicit destination URL");
        if ((b.baseUrl == null || b.baseUrl.isEmpty()) && !"hosted".equals(mode)) throw new IllegalArgumentException("Select hosted mode explicitly or provide an explicit destination URL");
        String destination = b.baseUrl == null || b.baseUrl.isEmpty() ? DEFAULT_URL : b.baseUrl;
        try {
            URI parsed = URI.create(destination);
            String host = parsed.getHost();
            boolean local = "localhost".equals(host) || "127.0.0.1".equals(host) || "::1".equals(host) || "[::1]".equals(host);
            if (host == null || parsed.getRawUserInfo() != null || parsed.getRawQuery() != null || parsed.getRawFragment() != null || !("https".equals(parsed.getScheme()) || ("http".equals(parsed.getScheme()) && local))) throw new IllegalArgumentException();
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Destination must be HTTPS without credentials, query or fragment (HTTP is allowed for localhost)");
        }
        this.baseUrl = destination.replaceAll("/+$", "");
        this.timeout = b.timeout;
        this.maxRetries = b.maxRetries;
        this.http = HttpClient.newBuilder().connectTimeout(b.timeout).build();
        final int limit = b.cacheSize;
        this.cacheEnabled = b.cache && limit > 0;
        this.clock = b.clock;
        // Access order, so the entry used least recently is the one dropped when the cache is full.
        this.cache = new LinkedHashMap<String, Cached>(16, 0.75f, true) {
            private static final long serialVersionUID = 1L;

            @Override protected boolean removeEldestEntry(Map.Entry<String, Cached> eldest) { return size() > limit; }
        };
    }

    /** Forgets every stored response. */
    public void clearCache() {
        synchronized (cache) { cache.clear(); }
    }

    private Cached cacheGet(String key) {
        if (!cacheEnabled) return null;
        synchronized (cache) { return cache.get(key); }
    }

    private void cacheStore(String key, String etag, String body, String cacheControl) {
        if (!cacheEnabled || etag == null || etag.isEmpty()) return;
        if (cacheControl != null && cacheControl.toLowerCase(Locale.ROOT).contains("no-store")) return;
        long maxAge = 0;
        if (cacheControl != null) {
            Matcher m = MAX_AGE.matcher(cacheControl);
            if (m.find()) maxAge = Long.parseLong(m.group(1));
        }
        synchronized (cache) { cache.put(key, new Cached(etag, body, clock.getAsLong(), maxAge * 1_000_000_000L)); }
    }

    private static JsonNode parse(String body, int code) {
        try {
            return body == null || body.isEmpty() ? null : JSON.readTree(body);
        } catch (IOException e) {
            throw new BablefyException(code, "The API returned invalid JSON", null);
        }
    }

    // Helpers -------------------------------------------------------------------------------------------------------
    /** Every key of a project, fetched page by page as you iterate. */
    public Iterable<JsonNode> iterKeys(String projectId) { return iterKeys(projectId, null); }

    public Iterable<JsonNode> iterKeys(String projectId, Map<String, ?> query) {
        return () -> new Iterator<JsonNode>() {
            private String cursor = null;
            private boolean done = false;
            private Iterator<JsonNode> page = new ArrayList<JsonNode>().iterator();

            @Override public boolean hasNext() {
                while (!page.hasNext() && !done) {
                    java.util.LinkedHashMap<String, Object> q = new java.util.LinkedHashMap<>();
                    if (query != null) q.putAll(query);
                    if (cursor != null) q.put("cursor", cursor);
                    JsonNode res = listKeys(projectId, q);
                    List<JsonNode> keys = new ArrayList<>();
                    res.path("keys").forEach(keys::add);
                    page = keys.iterator();
                    JsonNode next = res.path("next_cursor");
                    cursor = next.isTextual() && !next.asText().isEmpty() ? next.asText() : null;
                    done = cursor == null;
                }
                return page.hasNext();
            }

            @Override public JsonNode next() {
                if (!hasNext()) throw new NoSuchElementException();
                return page.next();
            }
        };
    }

    // Transport -----------------------------------------------------------------------------------------------------
    private static String enc(String s) { return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20"); }

    private JsonNode request(String method, String path, Map<String, ?> query, Map<String, ?> body) {
        StringBuilder url = new StringBuilder(baseUrl).append("/api/public/v1").append(path);
        if (query != null) {
            char sep = '?';
            for (Map.Entry<String, ?> e : query.entrySet()) {
                if (e.getValue() == null) continue;
                url.append(sep).append(enc(e.getKey())).append('=').append(enc(String.valueOf(e.getValue())));
                sep = '&';
            }
        }
        String payload;
        try {
            payload = body == null ? null : JSON.writeValueAsString(body);
        } catch (IOException e) {
            throw new IllegalArgumentException("Request body is not valid JSON: " + e.getMessage(), e);
        }
        String key = url.toString();
        Cached cached = method.equals("GET") ? cacheGet(key) : null;
        if (cached != null && cached.maxAgeNanos > 0 && clock.getAsLong() - cached.storedAtNanos < cached.maxAgeNanos) {
            return parse(cached.body, 200);
        }
        int attempt = 0;
        while (true) {
            HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url.toString())).timeout(timeout)
                .header("Authorization", "Bearer " + apiKey)
                .header("Accept", "application/json")
                .header("User-Agent", "bablefy-java/" + VERSION);
            if (payload != null) req.header("Content-Type", "application/json");
            if (cached != null) req.header("If-None-Match", cached.etag);
            req.method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(payload));
            HttpResponse<String> res;
            try {
                res = http.send(req.build(), HttpResponse.BodyHandlers.ofString());
            } catch (IOException e) {
                if (method.equals("GET") && attempt < maxRetries) { pause(null, attempt++); continue; }
                throw new BablefyException(0, "Could not reach " + baseUrl + ": " + e.getMessage(), null);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new BablefyException(0, "Interrupted", null);
            }
            int code = res.statusCode();
            if (code == 304 && cached != null) {
                // Unchanged: keep the stored body and start its freshness over (RFC 9111: a 304 without
                // Cache-Control keeps the lifetime the stored response had).
                String refreshed = res.headers().firstValue("Cache-Control").orElse("max-age=" + cached.maxAgeNanos / 1_000_000_000L);
                cacheStore(key, cached.etag, cached.body, refreshed);
                return parse(cached.body, 200);
            }
            if (code < 400) {
                if (method.equals("GET")) {
                    cacheStore(key, res.headers().firstValue("ETag").orElse(null), res.body(), res.headers().firstValue("Cache-Control").orElse(null));
                } else {
                    clearCache(); // a write may change anything we have stored
                }
                return parse(res.body(), code);
            }
            boolean retriable = code == 429 || (code >= 500 && RETRY_ON_SERVER_ERROR.contains(method));
            if (retriable && attempt < maxRetries) { pause(res.headers().firstValue("Retry-After").orElse(null), attempt++); continue; }
            JsonNode err = null;
            try { err = JSON.readTree(res.body()); } catch (IOException ignored) { /* not JSON */ }
            String message = err != null && err.hasNonNull("error") ? err.get("error").asText() : "HTTP " + code;
            throw new BablefyException(code, message, err == null ? null : err.get("details"));
        }
    }

    private static void pause(String retryAfter, int attempt) {
        double seconds = Math.min(0.5 * Math.pow(2, attempt), 8.0);
        try { if (retryAfter != null) seconds = Math.min(Double.parseDouble(retryAfter), 30.0); } catch (NumberFormatException ignored) { /* keep backoff */ }
        try { Thread.sleep((long) (seconds * 1000)); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    // Operations ----------------------------------------------------------------------------------------------------
${ops.map(method).join("\n")}}
`;
}
