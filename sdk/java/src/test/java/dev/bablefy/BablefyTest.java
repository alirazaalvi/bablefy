package dev.bablefy;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class BablefyTest {
    static final class Seen {
        private final String method, uri, auth, agent, type, body;

        Seen(String method, String uri, String auth, String agent, String type, String body) {
            this.method = method; this.uri = uri; this.auth = auth; this.agent = agent; this.type = type; this.body = body;
        }

        String method() { return method; }
        String uri() { return uri; }
        String auth() { return auth; }
        String agent() { return agent; }
        String type() { return type; }
        String body() { return body; }
    }

    static final class Reply {
        private final int status;
        private final String body;
        private final Map<String, String> headers;

        Reply(int status, String body, Map<String, String> headers) {
            this.status = status; this.body = body; this.headers = headers;
        }

        int status() { return status; }
        String body() { return body; }
        Map<String, String> headers() { return headers; }
    }

    private static final ObjectMapper JSON = new ObjectMapper();
    private HttpServer server;
    private final List<Seen> requests = new ArrayList<>();
    /** The If-None-Match header of each request, in order (null when absent). */
    private final List<String> validators = Collections.synchronizedList(new ArrayList<>());
    private final ConcurrentLinkedQueue<Reply> responses = new ConcurrentLinkedQueue<>();
    private Bablefy client;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            synchronized (requests) {
                requests.add(new Seen(ex.getRequestMethod(), ex.getRequestURI().getRawPath() + (ex.getRequestURI().getRawQuery() == null ? "" : "?" + ex.getRequestURI().getRawQuery()),
                    ex.getRequestHeaders().getFirst("Authorization"), ex.getRequestHeaders().getFirst("User-Agent"), ex.getRequestHeaders().getFirst("Content-Type"), body));
            }
            validators.add(ex.getRequestHeaders().getFirst("If-None-Match"));
            Reply r = responses.poll();
            if (r == null) r = new Reply(200, "{}", Collections.emptyMap());
            byte[] out = r.status() == 304 ? new byte[0] : r.body().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            r.headers().forEach((k, v) -> ex.getResponseHeaders().add(k, v));
            ex.sendResponseHeaders(r.status(), r.status() == 304 ? -1 : out.length);
            if (out.length > 0) ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
        client = Bablefy.builder().apiKey("lk_test").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).maxRetries(2).build();
    }

    @AfterEach
    void stop() { server.stop(0); }

    private void reply(int status, String body) { responses.add(new Reply(status, body, Collections.emptyMap())); }

    @Test
    void requiresAKey() {
        assertThrows(IllegalArgumentException.class, () -> Bablefy.builder().apiKey("").build());
    }

    @Test
    void sendsTheKeyAndEncodesPathAndQuery() {
        reply(200, "{\"keys\":[]}");
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("environment", "staging");
        q.put("limit", 5);
        q.put("skip", null);
        client.listKeys("a/b c", q);
        Seen r = requests.get(0);
        assertEquals("GET", r.method());
        assertEquals("/api/public/v1/projects/a%2Fb%20c/keys?environment=staging&limit=5", r.uri());
        assertEquals("Bearer lk_test", r.auth());
        assertTrue(r.agent().startsWith("bablefy-java/"));
    }

    @Test
    void lowercasesBooleans() {
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("locale", "es");
        q.put("all", true);
        client.exportFile("p1", q);
        assertEquals("/api/public/v1/projects/p1/export?locale=es&all=true", requests.get(0).uri());
    }

    @Test
    void sendsAJsonBodyWithoutNulls() throws IOException {
        reply(201, "{\"id\":\"k1\"}");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("locale", "es");
        body.put("format", "json");
        body.put("filename", "es.json");
        body.put("text", "{}");
        JsonNode out = client.importFile("p1", body);
        assertEquals("k1", out.get("id").asText());
        Seen r = requests.get(0);
        assertEquals("POST", r.method());
        assertEquals("application/json", r.type());
        assertEquals(JSON.readTree("{\"locale\":\"es\",\"format\":\"json\",\"filename\":\"es.json\",\"text\":\"{}\"}"), JSON.readTree(r.body()));
    }

    @Test
    void errorsCarryStatusMessageAndDetails() {
        reply(400, "{\"error\":\"Invalid request\",\"details\":[\"locale: required\"]}");
        Bablefy.BablefyException e = assertThrows(Bablefy.BablefyException.class, () -> client.preTranslate("p1", Collections.emptyMap()));
        assertEquals(400, e.status());
        assertEquals("locale: required", e.details().get(0).asText());
        assertEquals(1, requests.size());
    }

    @Test
    void retriesRateLimitsAndServerErrorsOnSafeCalls() {
        responses.add(new Reply(429, "{\"error\":\"slow\"}", Map.of("Retry-After", "0")));
        reply(503, "{\"error\":\"x\"}");
        reply(200, "{\"projects\":[]}");
        assertTrue(client.listProjects().has("projects"));
        assertEquals(3, requests.size());
    }

    @Test
    void doesNotRetryAFailedPost() {
        reply(500, "{\"error\":\"boom\"}");
        reply(200, "{\"id\":\"x\"}");
        assertThrows(Bablefy.BablefyException.class, () -> client.createKey("p1", Collections.singletonMap("name", "a")));
        assertEquals(1, requests.size());
    }

    @Test
    void iterKeysFollowsTheCursor() {
        reply(200, "{\"keys\":[{\"name\":\"a\"},{\"name\":\"b\"}],\"next_cursor\":\"c1\"}");
        reply(200, "{\"keys\":[{\"name\":\"c\"}],\"next_cursor\":null}");
        StringBuilder names = new StringBuilder();
        for (JsonNode k : client.iterKeys("p1", Collections.singletonMap("limit", 2))) names.append(k.get("name").asText());
        assertEquals("abc", names.toString());
        assertTrue(requests.get(1).uri().contains("cursor=c1"));
    }

    @Test
    void unreachableServerIsAnErrorWithStatusZero() {
        Bablefy dead = Bablefy.builder().apiKey("k").baseUrl("http://127.0.0.1:1").maxRetries(0).build();
        assertEquals(0, assertThrows(Bablefy.BablefyException.class, dead::listProjects).status());
        assertFalse(requests.size() > 0);
    }

    // Reads are cached the way HTTP says: validators, freshness, and invalidation by writes. ------------------------
    private void reply(int status, String body, String... headers) {
        Map<String, String> h = new LinkedHashMap<>();
        for (int i = 0; i < headers.length; i += 2) h.put(headers[i], headers[i + 1]);
        responses.add(new Reply(status, body, h));
    }

    private final long[] now = {1_000_000_000_000L};

    private Bablefy cachingClient() {
        return Bablefy.builder().apiKey("lk_test").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).maxRetries(0).clock(() -> now[0]).build();
    }

    private static final long SECOND = 1_000_000_000L;

    @Test
    void revalidatesWithIfNoneMatchAndReusesTheBodyOn304() {
        Bablefy c = cachingClient();
        reply(200, "{\"projects\":[{\"id\":\"a\"}]}", "ETag", "\"v1\"");
        reply(304, "", "ETag", "\"v1\"");
        JsonNode first = c.listProjects();
        JsonNode second = c.listProjects();
        assertEquals(first, second);
        assertEquals("a", first.get("projects").get(0).get("id").asText());
        assertEquals(null, validators.get(0));
        assertEquals("\"v1\"", validators.get(1));
    }

    @Test
    void aChangedResourceReplacesTheStoredCopy() {
        Bablefy c = cachingClient();
        reply(200, "{\"n\":1}", "ETag", "\"v1\"");
        reply(200, "{\"n\":2}", "ETag", "\"v2\"");
        reply(304, "");
        assertEquals(1, c.listProjects().get("n").asInt());
        assertEquals(2, c.listProjects().get("n").asInt());
        assertEquals(2, c.listProjects().get("n").asInt());
        assertEquals("\"v2\"", validators.get(2));
    }

    @Test
    void aFreshResponseIsUsedWithoutARequest() {
        Bablefy c = cachingClient();
        reply(200, "{\"n\":1}", "ETag", "\"v1\"", "Cache-Control", "private, max-age=60");
        reply(304, "");
        c.listProjects();
        now[0] += 30 * SECOND;
        assertEquals(1, c.listProjects().get("n").asInt());
        assertEquals(1, requests.size());
        now[0] += 40 * SECOND; // stale: a conditional request, whose 304 makes it fresh again
        assertEquals(1, c.listProjects().get("n").asInt());
        assertEquals(2, requests.size());
        assertEquals("\"v1\"", validators.get(1));
        now[0] += 10 * SECOND;
        c.listProjects();
        assertEquals(2, requests.size());
    }

    @Test
    void aWriteClearsEverythingStored() {
        Bablefy c = cachingClient();
        reply(200, "{\"n\":1}", "ETag", "\"v1\"");
        reply(201, "{\"id\":\"k\"}");
        reply(200, "{\"n\":2}", "ETag", "\"v2\"");
        c.listProjects();
        c.createKey("p1", Collections.singletonMap("name", "a.b"));
        assertEquals(2, c.listProjects().get("n").asInt());
        assertEquals(null, validators.get(2));
    }

    @Test
    void responsesWithoutAValidatorOrWithNoStoreAreNotKept() {
        Bablefy c = cachingClient();
        reply(200, "{\"n\":1}");
        reply(200, "{\"n\":2}", "ETag", "\"v\"", "Cache-Control", "no-store");
        reply(200, "{\"n\":3}");
        c.listProjects();
        c.listProjects();
        c.listProjects();
        assertEquals(java.util.Arrays.asList(null, null, null), validators);
    }

    @Test
    void callersCannotChangeWhatIsStored() {
        Bablefy c = cachingClient();
        reply(200, "{\"items\":[1]}", "ETag", "\"v1\"");
        reply(304, "");
        ((com.fasterxml.jackson.databind.node.ArrayNode) c.listProjects().get("items")).add(99);
        assertEquals(1, c.listProjects().get("items").size());
    }

    @Test
    void urlsAreCachedSeparatelyAndTheCacheIsBounded() {
        Bablefy c = Bablefy.builder().apiKey("k").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).maxRetries(0).cacheSize(1).build();
        reply(200, "{\"p\":\"a\"}", "ETag", "\"a\"");
        reply(200, "{\"p\":\"b\"}", "ETag", "\"b\"");
        reply(200, "{\"p\":\"a\"}", "ETag", "\"a\"");
        c.getProject("a");
        c.getProject("b"); // evicts "a"
        c.getProject("a");
        assertEquals(java.util.Arrays.asList(null, null, null), validators);
    }

    @Test
    void canBeTurnedOffAndCleared() {
        Bablefy off = Bablefy.builder().apiKey("k").baseUrl("http://127.0.0.1:" + server.getAddress().getPort()).maxRetries(0).cache(false).build();
        reply(200, "{\"n\":1}", "ETag", "\"v1\"");
        reply(200, "{\"n\":1}", "ETag", "\"v1\"");
        off.listProjects();
        off.listProjects();
        assertEquals(null, validators.get(1));
        Bablefy c = cachingClient();
        reply(200, "{\"n\":1}", "ETag", "\"v1\"");
        reply(200, "{\"n\":1}", "ETag", "\"v1\"");
        c.listProjects();
        c.clearCache();
        c.listProjects();
        assertEquals(null, validators.get(3));
    }
}
