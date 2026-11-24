# Bablefy for PHP

Client for PHP 8.1+ (needs the curl and json extensions) for the Bablefy API, authenticated with an organization API key (Settings → API keys).

```php
$client = new \Bablefy\Client(apiKey: 'lk_...', baseUrl: 'https://your-host'); // or BABLEFY_API_KEY / BABLEFY_URL

foreach ($client->iterKeys($projectId) as $key) { echo $key['name'], "\n"; } // follows the cursor

$client->saveTranslation($projectId, $keyId, 'es', ['value' => 'Hola']); // stored as a draft
try {
    $client->exportFile($projectId, ['locale' => 'es', 'format' => 'xliff']);
} catch (\Bablefy\BablefyException $e) {
    echo $e->status, ' ', $e->getMessage();
}
```

Requests take arrays (query parameters or the JSON body); null values are omitted. Rate limits (429) and server errors on safe requests are retried with backoff. Reads are cached the way HTTP says: the server's `ETag` is sent back as `If-None-Match` and a 304 reuses the stored body, a response is used without asking while its `Cache-Control: max-age` lasts, and any write clears the cache. Pass `cache: false` to turn it off. `clearCache()` empties it. Methods are generated from the API; see `src/Client.php`. Tests: `php tests/run.php`.
