# Bablefy for .NET

.NET 8 client for the Bablefy API, authenticated with an organization API key (Settings → API keys).

```csharp
using var client = new BablefyClient("lk_...", "https://your-host"); // or BABLEFY_API_KEY / BABLEFY_URL

await foreach (var key in client.IterKeysAsync(projectId)) Console.WriteLine(key.GetProperty("name")); // follows the cursor

await client.SaveTranslationAsync(projectId, keyId, "es", new Dictionary<string, object?> { ["value"] = "Hola" }); // stored as a draft
try
{
    await client.ExportFileAsync(projectId, new Dictionary<string, object?> { ["locale"] = "es", ["format"] = "xliff" });
}
catch (BablefyException e)
{
    Console.WriteLine($"{e.Status} {e.Message}");
}
```

Requests take dictionaries (query parameters or the JSON body); null values are omitted and results are `JsonElement`. Rate limits (429) and server errors on safe requests are retried with backoff. Reads are cached the way HTTP says: the server's `ETag` is sent back as `If-None-Match` and a 304 reuses the stored body, a response is used without asking while its `Cache-Control: max-age` lasts, and any write clears the cache. Pass `cache: false` to turn it off. `ClearCache()` empties it. Methods are generated from the API; see `src/BablefyClient.cs`. Tests: `dotnet test tests`.
