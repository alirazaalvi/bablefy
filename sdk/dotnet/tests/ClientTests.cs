using System.Net;
using System.Text;
using System.Text.Json;
using Bablefy;
using Xunit;

public sealed class FakeApi : IDisposable
{
    public record Seen(string Method, string Uri, string? Auth, string? Agent, string? Type, string Body, string? IfNoneMatch = null);
    public record Reply(int Status, string Body, Dictionary<string, string>? Headers = null);

    private readonly HttpListener _listener = new();
    public readonly List<Seen> Requests = new();
    public readonly Queue<Reply> Responses = new();
    public string Url { get; }

    public FakeApi()
    {
        var port = new Random().Next(20000, 40000);
        while (true)
        {
            try { _listener.Prefixes.Clear(); _listener.Prefixes.Add($"http://127.0.0.1:{port}/"); _listener.Start(); break; }
            catch (HttpListenerException) { port++; }
        }
        Url = $"http://127.0.0.1:{port}";
        _ = Task.Run(async () =>
        {
            while (_listener.IsListening)
            {
                HttpListenerContext ctx;
                try { ctx = await _listener.GetContextAsync(); } catch { return; }
                var body = await new StreamReader(ctx.Request.InputStream).ReadToEndAsync();
                lock (Requests) Requests.Add(new Seen(ctx.Request.HttpMethod, ctx.Request.RawUrl!, ctx.Request.Headers["Authorization"], ctx.Request.Headers["User-Agent"], ctx.Request.ContentType, body, ctx.Request.Headers["If-None-Match"]));
                Reply r;
                lock (Responses) r = Responses.Count > 0 ? Responses.Dequeue() : new Reply(200, "{}");
                ctx.Response.StatusCode = r.Status;
                ctx.Response.ContentType = "application/json";
                foreach (var (k, v) in r.Headers ?? new()) ctx.Response.Headers[k] = v;
                if (r.Status != 304) await ctx.Response.OutputStream.WriteAsync(Encoding.UTF8.GetBytes(r.Body));
                ctx.Response.Close();
            }
        });
    }

    public void Dispose() => _listener.Close();
}

public class ClientTests : IDisposable
{
    private readonly FakeApi _api = new();
    private readonly BablefyClient _client;

    public ClientTests() => _client = new BablefyClient("lk_test", _api.Url, maxRetries: 2);
    public void Dispose() { _client.Dispose(); _api.Dispose(); }

    [Fact]
    public void RequiresAKey()
    {
        Environment.SetEnvironmentVariable("BABLEFY_API_KEY", null);
        Assert.Throws<ArgumentException>(() => new BablefyClient());
    }

    [Fact]
    public async Task SendsTheKeyAndEncodesPathAndQuery()
    {
        _api.Responses.Enqueue(new(200, "{\"keys\":[]}"));
        await _client.ListKeysAsync("a/b c", new Dictionary<string, object?> { ["environment"] = "staging", ["limit"] = 5, ["skip"] = null });
        var r = _api.Requests[0];
        Assert.Equal("GET", r.Method);
        Assert.Equal("/api/public/v1/projects/a%2Fb%20c/keys?environment=staging&limit=5", r.Uri);
        Assert.Equal("Bearer lk_test", r.Auth);
        Assert.StartsWith("bablefy-dotnet/", r.Agent);
    }

    [Fact]
    public async Task LowercasesBooleans()
    {
        await _client.ExportFileAsync("p1", new Dictionary<string, object?> { ["locale"] = "es", ["all"] = true });
        Assert.Equal("/api/public/v1/projects/p1/export?locale=es&all=true", _api.Requests[0].Uri);
    }

    [Fact]
    public async Task SendsAJsonBodyWithoutNulls()
    {
        _api.Responses.Enqueue(new(201, "{\"id\":\"k1\"}"));
        var body = new Dictionary<string, object?> { ["locale"] = "es", ["format"] = "json", ["filename"] = "es.json", ["text"] = "{}", ["strategy"] = null };
        var res = await _client.ImportFileAsync("p1", body);
        Assert.Equal("k1", res.GetProperty("id").GetString());
        var r = _api.Requests[0];
        Assert.Equal("POST", r.Method);
        Assert.StartsWith("application/json", r.Type);
        Assert.Equal(4, JsonDocument.Parse(r.Body).RootElement.EnumerateObject().Count());
    }

    [Fact]
    public async Task ErrorsCarryStatusMessageAndDetails()
    {
        _api.Responses.Enqueue(new(400, "{\"error\":\"Invalid request\",\"details\":[\"locale: required\"]}"));
        var e = await Assert.ThrowsAsync<BablefyException>(() => _client.PreTranslateAsync("p1"));
        Assert.Equal(400, e.Status);
        Assert.Equal("locale: required", e.Details!.Value[0].GetString());
        Assert.Single(_api.Requests);
    }

    [Fact]
    public async Task RetriesRateLimitsAndServerErrorsOnSafeCalls()
    {
        _api.Responses.Enqueue(new(429, "{\"error\":\"slow\"}", new() { ["Retry-After"] = "0" }));
        _api.Responses.Enqueue(new(503, "{\"error\":\"x\"}"));
        _api.Responses.Enqueue(new(200, "{\"projects\":[]}"));
        var res = await _client.ListProjectsAsync();
        Assert.True(res.TryGetProperty("projects", out _));
        Assert.Equal(3, _api.Requests.Count);
    }

    [Fact]
    public async Task DoesNotRetryAFailedPost()
    {
        _api.Responses.Enqueue(new(500, "{\"error\":\"boom\"}"));
        _api.Responses.Enqueue(new(200, "{\"id\":\"x\"}"));
        await Assert.ThrowsAsync<BablefyException>(() => _client.CreateKeyAsync("p1", new Dictionary<string, object?> { ["name"] = "a" }));
        Assert.Single(_api.Requests);
    }

    [Fact]
    public async Task IterKeysFollowsTheCursor()
    {
        _api.Responses.Enqueue(new(200, "{\"keys\":[{\"name\":\"a\"},{\"name\":\"b\"}],\"next_cursor\":\"c1\"}"));
        _api.Responses.Enqueue(new(200, "{\"keys\":[{\"name\":\"c\"}],\"next_cursor\":null}"));
        var names = new List<string>();
        await foreach (var k in _client.IterKeysAsync("p1", new Dictionary<string, object?> { ["limit"] = 2 })) names.Add(k.GetProperty("name").GetString()!);
        Assert.Equal(new[] { "a", "b", "c" }, names);
        Assert.Contains("cursor=c1", _api.Requests[1].Uri);
    }

    [Fact]
    public async Task UnreachableServerIsAnErrorWithStatusZero()
    {
        using var dead = new BablefyClient("k", "http://127.0.0.1:1", maxRetries: 0);
        var e = await Assert.ThrowsAsync<BablefyException>(() => dead.ListProjectsAsync());
        Assert.Equal(0, e.Status);
    }
}

/// <summary>Reads are cached the way HTTP says: validators, freshness, and invalidation by writes.</summary>
public class CacheTests : IDisposable
{
    private readonly FakeApi _api = new();
    private DateTimeOffset _now = DateTimeOffset.FromUnixTimeSeconds(1000);
    private readonly Dictionary<string, string> _etag = new();

    public void Dispose() => _api.Dispose();

    private BablefyClient Client(bool cache = true, int size = 256) => new("lk_test", _api.Url, maxRetries: 0, cache: cache, cacheSize: size, clock: () => _now);
    private static FakeApi.Reply Ok(string body, string etag, string? cacheControl = null) =>
        new(200, body, cacheControl is null ? new() { ["ETag"] = etag } : new() { ["ETag"] = etag, ["Cache-Control"] = cacheControl });
    private string?[] Validators() => _api.Requests.Select(r => r.IfNoneMatch).ToArray();

    [Fact]
    public async Task RevalidatesWithIfNoneMatchAndReusesTheBodyOn304()
    {
        _api.Responses.Enqueue(Ok("{\"projects\":[{\"id\":\"a\"}]}", "\"v1\""));
        _api.Responses.Enqueue(new(304, "", new() { ["ETag"] = "\"v1\"" }));
        using var c = Client();
        var first = await c.ListProjectsAsync();
        var second = await c.ListProjectsAsync();
        Assert.Equal(first.GetRawText(), second.GetRawText());
        Assert.Equal("a", first.GetProperty("projects")[0].GetProperty("id").GetString());
        Assert.Equal(new string?[] { null, "\"v1\"" }, Validators());
    }

    [Fact]
    public async Task AChangedResourceReplacesTheStoredCopy()
    {
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\""));
        _api.Responses.Enqueue(Ok("{\"n\":2}", "\"v2\""));
        _api.Responses.Enqueue(new(304, ""));
        using var c = Client();
        Assert.Equal(1, (await c.ListProjectsAsync()).GetProperty("n").GetInt32());
        Assert.Equal(2, (await c.ListProjectsAsync()).GetProperty("n").GetInt32());
        Assert.Equal(2, (await c.ListProjectsAsync()).GetProperty("n").GetInt32());
        Assert.Equal("\"v2\"", Validators()[2]);
    }

    [Fact]
    public async Task AFreshResponseIsUsedWithoutARequest()
    {
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\"", "private, max-age=60"));
        _api.Responses.Enqueue(new(304, ""));
        using var c = Client();
        await c.ListProjectsAsync();
        _now += TimeSpan.FromSeconds(30);
        Assert.Equal(1, (await c.ListProjectsAsync()).GetProperty("n").GetInt32());
        Assert.Single(_api.Requests);
        _now += TimeSpan.FromSeconds(40); // stale: a conditional request, whose 304 makes it fresh again
        Assert.Equal(1, (await c.ListProjectsAsync()).GetProperty("n").GetInt32());
        Assert.Equal(2, _api.Requests.Count);
        Assert.Equal("\"v1\"", Validators()[1]);
        _now += TimeSpan.FromSeconds(10);
        await c.ListProjectsAsync();
        Assert.Equal(2, _api.Requests.Count);
    }

    [Fact]
    public async Task AWriteClearsEverythingStored()
    {
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\""));
        _api.Responses.Enqueue(new(201, "{\"id\":\"k\"}"));
        _api.Responses.Enqueue(Ok("{\"n\":2}", "\"v2\""));
        using var c = Client();
        await c.ListProjectsAsync();
        await c.CreateKeyAsync("p1", new Dictionary<string, object?> { ["name"] = "a.b" });
        Assert.Equal(2, (await c.ListProjectsAsync()).GetProperty("n").GetInt32());
        Assert.Null(Validators()[2]);
    }

    [Fact]
    public async Task ResponsesWithoutAValidatorOrWithNoStoreAreNotKept()
    {
        _api.Responses.Enqueue(new(200, "{\"n\":1}"));
        _api.Responses.Enqueue(Ok("{\"n\":2}", "\"v\"", "no-store"));
        _api.Responses.Enqueue(new(200, "{\"n\":3}"));
        using var c = Client();
        await c.ListProjectsAsync();
        await c.ListProjectsAsync();
        await c.ListProjectsAsync();
        Assert.Equal(new string?[] { null, null, null }, Validators());
    }

    [Fact]
    public async Task UrlsAreCachedSeparatelyAndTheCacheIsBounded()
    {
        _api.Responses.Enqueue(Ok("{\"p\":\"a\"}", "\"a\""));
        _api.Responses.Enqueue(Ok("{\"p\":\"b\"}", "\"b\""));
        _api.Responses.Enqueue(Ok("{\"p\":\"a\"}", "\"a\""));
        using var c = Client(size: 1);
        await c.GetProjectAsync("a");
        await c.GetProjectAsync("b"); // evicts "a"
        await c.GetProjectAsync("a");
        Assert.Equal(new string?[] { null, null, null }, Validators());
    }

    [Fact]
    public async Task CanBeTurnedOffAndCleared()
    {
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\""));
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\""));
        using (var off = Client(cache: false))
        {
            await off.ListProjectsAsync();
            await off.ListProjectsAsync();
        }
        Assert.Equal(new string?[] { null, null }, Validators());
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\""));
        _api.Responses.Enqueue(Ok("{\"n\":1}", "\"v1\""));
        using var c = Client();
        await c.ListProjectsAsync();
        c.ClearCache();
        await c.ListProjectsAsync();
        Assert.Null(Validators()[3]);
    }
}
