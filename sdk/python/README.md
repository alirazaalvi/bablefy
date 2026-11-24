# Bablefy for Python

Zero-dependency client (Python 3.8+) for the Bablefy API, authenticated with an organization API key (Settings → API keys).

```python
from bablefy import Bablefy, BablefyError

client = Bablefy(api_key="lk_...", base_url="https://your-host")  # or BABLEFY_API_KEY / BABLEFY_URL

for key in client.iter_keys(project_id, environment="production"):   # follows the cursor
    print(key["name"])

client.save_translation(project_id, key_id, "es", value="Hola")      # stored as a draft
client.import_file(project_id, locale="es", format="json", filename="es.json", text=open("es.json").read())
try:
    client.export_file(project_id, locale="es", format="xliff")
except BablefyError as e:
    print(e.status, e.message, e.details)
```

Rate limits (429) and server errors on safe requests are retried with backoff. Reads are cached the way HTTP says: the server's `ETag` is sent back as `If-None-Match` and a 304 reuses the stored body, a response is used without asking while its `Cache-Control: max-age` lasts, and any write clears the cache. Pass `cache=False` to turn it off. `clear_cache()` empties it. Methods are generated from the API, so the full list is in `bablefy/client.py`; keyword arguments are the request fields.

Run the tests: `python -m unittest discover -s tests`.
