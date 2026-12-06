import { type Op, pascal, camel, HEADER } from "./model";

function method(op: Op): string {
  const fields = op.body ?? op.query;
  const kind = op.body ? "body" : "query";
  const params = [
    ...op.pathParams.map((p) => `string ${camel(p)}`),
    ...(fields.length ? [`IDictionary<string, object?>? ${kind} = null`] : []),
    "CancellationToken ct = default",
  ];
  const path = op.pathParams.reduce((s, p) => s.replace(`{${p}}`, `{Enc(${camel(p)})}`), op.path);
  const doc = [
    `    /// <summary>${op.summary}.</summary>`,
    ...fields.map(
      (f) =>
        `    /// <remarks>${kind} <c>${f.name}</c>${f.required ? " (required)" : ""}${f.description ? `: ${f.description}` : ""}${f.enum ? ` One of: ${f.enum.join(", ")}.` : ""}</remarks>`,
    ),
  ].join("\n");
  return `${doc}
    public Task<JsonElement> ${pascal(op.id)}Async(${params.join(", ")}) =>
        RequestAsync("${op.method}", $"${path}", ${fields.length && kind === "query" ? "query" : "null"}, ${fields.length && kind === "body" ? "body" : "null"}, ct);
`;
}

export function csharp(ops: Op[]): string {
  return `// ${HEADER}
#nullable enable
using System.Net;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Bablefy;

/// <summary>The API answered with an error status, or could not be reached (Status 0).</summary>
public sealed class BablefyException : Exception
{
    public int Status { get; }
    public JsonElement? Details { get; }

    public BablefyException(int status, string message, JsonElement? details = null)
        : base(status == 0 ? message : $"{status}: {message}")
    {
        Status = status;
        Details = details;
    }
}

/// <summary>
/// Bablefy API client for an organization API key (Settings &gt; API keys). Thread-safe; create one and reuse it.
/// <code>
/// var client = new BablefyClient("lk_...");
/// await foreach (var key in client.IterKeysAsync(projectId)) Console.WriteLine(key.GetProperty("name"));
/// </code>
/// Reads are cached the way HTTP says (RFC 9111): the server's ETag is sent back as <c>If-None-Match</c> and a 304 reuses
/// the stored body, a response is used without asking while its <c>Cache-Control: max-age</c> lasts, and any write clears
/// the cache. Pass <c>cache: false</c> to turn it off; <see cref="ClearCache"/> empties it.
/// </summary>
public sealed class BablefyClient : IDisposable
{
    public const string Version = "0.1.0";
    public const string DefaultUrl = "https://bablefy.aliraza432.workers.dev";

    private readonly HttpClient _http;
    private readonly bool _ownsHttp;
    private readonly string _baseUrl;
    private readonly int _maxRetries;
    private readonly bool _cacheEnabled;
    private readonly int _cacheSize;
    private readonly Func<DateTimeOffset> _now;
    private readonly object _cacheLock = new();
    private readonly Dictionary<string, CacheEntry> _cache = new();
    private readonly LinkedList<string> _recent = new(); // most recently used first

    /// <summary>A stored response; the body stays text so callers never share one parsed value.</summary>
    private sealed record CacheEntry(string Etag, string Body, DateTimeOffset StoredAt, TimeSpan MaxAge);

    private static readonly Regex MaxAgePattern = new(@"(?:^|[\\s,])max-age=(\\d+)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>Options: <c>cache</c> (GET caching, default true), <c>cacheSize</c> (responses kept, default 256), <c>clock</c> (freshness clock, for tests).</summary>
    public BablefyClient(string? apiKey = null, string? baseUrl = null, HttpClient? http = null, int maxRetries = 3, TimeSpan? timeout = null,
        bool cache = true, int cacheSize = 256, Func<DateTimeOffset>? clock = null)
    {
        _cacheEnabled = cache && cacheSize > 0;
        _cacheSize = cacheSize;
        _now = clock ?? (() => DateTimeOffset.UtcNow);
        apiKey ??= Environment.GetEnvironmentVariable("BABLEFY_API_KEY");
        if (string.IsNullOrEmpty(apiKey)) throw new ArgumentException("Pass apiKey or set BABLEFY_API_KEY");
        var mode = Environment.GetEnvironmentVariable("BABLEFY_DEPLOYMENT_MODE") ?? "";
        if (mode != "" && mode != "hosted" && mode != "self-hosted") throw new ArgumentException("BABLEFY_DEPLOYMENT_MODE must be hosted or self-hosted");
        var destination = baseUrl ?? Environment.GetEnvironmentVariable("BABLEFY_URL");
        if (mode == "self-hosted" && string.IsNullOrEmpty(destination)) throw new ArgumentException("Self-hosted mode requires an explicit destination URL");
        if (string.IsNullOrEmpty(destination) && mode != "hosted") throw new ArgumentException("Select hosted mode explicitly or provide an explicit destination URL");
        destination = string.IsNullOrEmpty(destination) ? DefaultUrl : destination;
        if (!Uri.TryCreate(destination, UriKind.Absolute, out var parsed) || !string.IsNullOrEmpty(parsed.UserInfo) || !string.IsNullOrEmpty(parsed.Query) || !string.IsNullOrEmpty(parsed.Fragment) || !(parsed.Scheme == "https" || (parsed.Scheme == "http" && (parsed.Host == "localhost" || parsed.Host == "127.0.0.1" || parsed.Host == "[::1]" || parsed.Host == "::1"))))
            throw new ArgumentException("Destination must be HTTPS without credentials, query or fragment (HTTP is allowed for localhost)");
        _baseUrl = destination.TrimEnd('/');
        _maxRetries = maxRetries;
        _ownsHttp = http is null;
        _http = http ?? new HttpClient { Timeout = timeout ?? TimeSpan.FromSeconds(30) };
        _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"bablefy-dotnet/{Version}");
    }

    public void Dispose()
    {
        if (_ownsHttp) _http.Dispose();
    }

    /// <summary>Forgets every stored response.</summary>
    public void ClearCache()
    {
        lock (_cacheLock)
        {
            _cache.Clear();
            _recent.Clear();
        }
    }

    private CacheEntry? CacheGet(string key)
    {
        if (!_cacheEnabled) return null;
        lock (_cacheLock)
        {
            if (!_cache.TryGetValue(key, out var entry)) return null;
            _recent.Remove(key);
            _recent.AddFirst(key);
            return entry;
        }
    }

    private void CacheStore(string key, string? etag, string body, string? cacheControl)
    {
        if (!_cacheEnabled || string.IsNullOrEmpty(etag)) return;
        if (cacheControl is not null && cacheControl.Contains("no-store", StringComparison.OrdinalIgnoreCase)) return;
        var m = cacheControl is null ? null : MaxAgePattern.Match(cacheControl);
        var maxAge = m is { Success: true } ? TimeSpan.FromSeconds(long.Parse(m.Groups[1].Value)) : TimeSpan.Zero;
        lock (_cacheLock)
        {
            _recent.Remove(key);
            _recent.AddFirst(key);
            _cache[key] = new CacheEntry(etag, body, _now(), maxAge);
            while (_recent.Count > _cacheSize)
            {
                _cache.Remove(_recent.Last!.Value);
                _recent.RemoveLast();
            }
        }
    }

    private static JsonElement Parse(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return default;
        using var doc = JsonDocument.Parse(raw);
        return doc.RootElement.Clone();
    }

    /// <summary>Every key of a project, fetched page by page as you iterate.</summary>
    public async IAsyncEnumerable<JsonElement> IterKeysAsync(string projectId, IDictionary<string, object?>? query = null, [EnumeratorCancellation] CancellationToken ct = default)
    {
        var q = new Dictionary<string, object?>(query ?? new Dictionary<string, object?>());
        while (true)
        {
            var page = await ListKeysAsync(projectId, q, ct).ConfigureAwait(false);
            if (page.TryGetProperty("keys", out var keys))
                foreach (var key in keys.EnumerateArray()) yield return key;
            if (page.TryGetProperty("next_cursor", out var next) && next.ValueKind == JsonValueKind.String && next.GetString() is { Length: > 0 } c)
                q["cursor"] = c;
            else
                yield break;
        }
    }

    private static string Enc(string s) => Uri.EscapeDataString(s);

    private async Task<JsonElement> RequestAsync(string method, string path, IDictionary<string, object?>? query, IDictionary<string, object?>? body, CancellationToken ct)
    {
        var url = new StringBuilder(_baseUrl).Append("/api/public/v1").Append(path);
        if (query is not null)
        {
            var sep = '?';
            foreach (var (k, v) in query)
            {
                if (v is null) continue;
                var text = v is bool b ? (b ? "true" : "false") : Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture);
                url.Append(sep).Append(Enc(k)).Append('=').Append(Enc(text ?? ""));
                sep = '&';
            }
        }
        string? payload = body is null ? null : JsonSerializer.Serialize(body.Where(kv => kv.Value is not null).ToDictionary(kv => kv.Key, kv => kv.Value));
        var key = url.ToString();
        var cached = method == "GET" ? CacheGet(key) : null;
        if (cached is not null && cached.MaxAge > TimeSpan.Zero && _now() - cached.StoredAt < cached.MaxAge) return Parse(cached.Body);
        for (var attempt = 0; ; attempt++)
        {
            using var req = new HttpRequestMessage(new HttpMethod(method), key);
            if (payload is not null) req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
            if (cached is not null) req.Headers.TryAddWithoutValidation("If-None-Match", cached.Etag);
            HttpResponseMessage res;
            try
            {
                res = await _http.SendAsync(req, ct).ConfigureAwait(false);
            }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                if (method == "GET" && attempt < _maxRetries) { await PauseAsync(null, attempt, ct).ConfigureAwait(false); continue; }
                throw new BablefyException(0, $"Could not reach {_baseUrl}: {e.Message}");
            }
            using (res)
            {
                var raw = await res.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
                var code = (int)res.StatusCode;
                if (code == 304 && cached is not null)
                {
                    // Unchanged: keep the stored body and start its freshness over (RFC 9111: a 304 without
                    // Cache-Control keeps the lifetime the stored response had).
                    var refreshed = res.Headers.TryGetValues("Cache-Control", out var kept) ? string.Join(", ", kept) : $"max-age={(long)cached.MaxAge.TotalSeconds}";
                    CacheStore(key, cached.Etag, cached.Body, refreshed);
                    return Parse(cached.Body);
                }
                if (code < 400)
                {
                    if (method == "GET")
                        CacheStore(key, res.Headers.TryGetValues("ETag", out var tag) ? tag.FirstOrDefault() : null, raw,
                            res.Headers.TryGetValues("Cache-Control", out var control) ? string.Join(", ", control) : null);
                    else
                        ClearCache(); // a write may change anything we have stored
                    return Parse(raw);
                }
                var retriable = code == 429 || (code >= 500 && method is "GET" or "PUT" or "DELETE");
                if (retriable && attempt < _maxRetries)
                {
                    await PauseAsync(res.Headers.TryGetValues("Retry-After", out var v) ? v.FirstOrDefault() : null, attempt, ct).ConfigureAwait(false);
                    continue;
                }
                string message = ((HttpStatusCode)code).ToString();
                JsonElement? details = null;
                try
                {
                    using var err = JsonDocument.Parse(raw);
                    if (err.RootElement.TryGetProperty("error", out var m) && m.GetString() is { } s) message = s;
                    if (err.RootElement.TryGetProperty("details", out var d)) details = d.Clone();
                }
                catch (JsonException) { /* not JSON */ }
                throw new BablefyException(code, message, details);
            }
        }
    }

    private static Task PauseAsync(string? retryAfter, int attempt, CancellationToken ct)
    {
        var seconds = Math.Min(0.5 * Math.Pow(2, attempt), 8.0);
        if (double.TryParse(retryAfter, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var r)) seconds = Math.Min(r, 30.0);
        return Task.Delay(TimeSpan.FromSeconds(seconds), ct);
    }

    // Operations ------------------------------------------------------------------------------------------------------

${ops.map(method).join("\n")}}
`;
}
