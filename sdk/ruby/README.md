# Bablefy for Ruby

Zero-dependency client (Ruby 2.6+) for the Bablefy API, authenticated with an organization API key (Settings → API keys).

```ruby
require "bablefy"

client = Bablefy::Client.new(api_key: "lk_...", base_url: "https://your-host") # or BABLEFY_API_KEY / BABLEFY_URL

client.each_key(project_id) { |key| puts key["name"] }                # follows the cursor
client.save_translation(project_id, key_id, "es", value: "Hola")       # stored as a draft
client.import_file(project_id, locale: "es", format: "json", filename: "es.json", text: File.read("es.json"))

begin
  client.export_file(project_id, locale: "es", format: "xliff")
rescue Bablefy::Error => e
  puts e.status, e.message, e.details
end
```

Rate limits (429) and server errors on safe requests are retried with backoff. Reads are cached the way HTTP says: the server's `ETag` is sent back as `If-None-Match` and a 304 reuses the stored body, a response is used without asking while its `Cache-Control: max-age` lasts, and any write clears the cache. Pass `cache: false` to turn it off. `clear_cache` empties it. Methods are generated from the API; see `lib/bablefy.rb`. Run the tests: `ruby -Itest test/client_test.rb`.
