# Bablefy for Java

Java 11+ client (Jackson for JSON) for the Bablefy API, authenticated with an organization API key (Settings → API keys).

```java
Bablefy client = Bablefy.builder().apiKey("lk_...").baseUrl("https://your-host").build(); // or BABLEFY_API_KEY / BABLEFY_URL

for (JsonNode key : client.iterKeys(projectId)) System.out.println(key.get("name").asText()); // follows the cursor

client.saveTranslation(projectId, keyId, "es", Map.of("value", "Hola")); // stored as a draft
try {
    client.exportFile(projectId, Map.of("locale", "es", "format", "xliff"));
} catch (Bablefy.BablefyException e) {
    System.out.println(e.status() + " " + e.getMessage() + " " + e.details());
}
```

Requests take a `Map` (query parameters or the JSON body); null values are omitted. Rate limits (429) and server errors on safe requests are retried with backoff. Reads are cached the way HTTP says: the server's `ETag` is sent back as `If-None-Match` and a 304 reuses the stored body, a response is used without asking while its `Cache-Control: max-age` lasts, and any write clears the cache. `Bablefy.builder().cache(false)` turns it off. `clearCache()` empties it. Methods are generated from the API; see `src/main/java/dev/bablefy/Bablefy.java`. Tests: `mvn test`.
