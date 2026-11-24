# Bablefy for Go

Standard-library client (Go 1.21+) for the Bablefy API, authenticated with an organization API key (Settings → API keys).

```go
client, err := bablefy.New("lk_...", bablefy.WithBaseURL("https://your-host")) // or BABLEFY_API_KEY / BABLEFY_URL

err = client.EachKey(ctx, projectID, bablefy.Params{"environment": "production"}, func(key map[string]any) error {
	fmt.Println(key["name"]) // follows the cursor
	return nil
})

_, err = client.SaveTranslation(ctx, projectID, keyID, "es", bablefy.Params{"value": "Hola"}) // stored as a draft
var apiErr *bablefy.Error
if errors.As(err, &apiErr) {
	fmt.Println(apiErr.Status, apiErr.Message, apiErr.Details)
}
```

Requests take `Params` (query parameters or the JSON body); nil values are omitted and results are decoded JSON (`any`). Rate limits (429) and server errors on safe requests are retried with backoff. Reads are cached the way HTTP says: the server's `ETag` is sent back as `If-None-Match` and a 304 reuses the stored body, a response is used without asking while its `Cache-Control: max-age` lasts, and any write clears the cache. `WithoutCache()` turns it off. `ClearCache()` empties it. Methods are generated from the API; see `client.go`. Tests: `go test ./...`.
