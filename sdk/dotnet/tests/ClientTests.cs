using System.Net;
using System.Text;
using System.Text.Json;
using Bablefy;
using Xunit;

public sealed class FakeApi : IDisposable
{
    public record Seen(string Method, string Uri, string? Auth, string? Agent, string? Type, string Body);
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
                lock (Requests) Requests.Add(new Seen(ctx.Request.HttpMethod, ctx.Request.RawUrl!, ctx.Request.Headers["Authorization"], ctx.Request.Headers["User-Agent"], ctx.Request.ContentType, body));
                Reply r;
                lock (Responses) r = Responses.Count > 0 ? Responses.Dequeue() : new Reply(200, "{}");
                ctx.Response.StatusCode = r.Status;
                ctx.Response.ContentType = "application/json";
                foreach (var (k, v) in r.Headers ?? new()) ctx.Response.Headers[k] = v;
                var bytes = Encoding.UTF8.GetBytes(r.Body);
                await ctx.Response.OutputStream.WriteAsync(bytes);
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
