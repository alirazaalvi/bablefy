package dev.bablefy

import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/** What a distribution says about itself: `GET <url>/manifest.json`. */
data class Manifest(val sourceLocale: String, val locales: List<String>, val version: String)

/** The server answered with an unexpected status, or the response was unusable. */
class BablefyException(val status: Int, message: String) : Exception(message)

/** Where strings are kept between launches. Implement it over SharedPreferences, DataStore or files. */
interface BablefyCache {
    fun read(key: String): String?
    fun write(key: String, value: String)
}

/** A cache in a directory (on Android: `context.cacheDir`). */
class FileCache(private val dir: File) : BablefyCache {
    init { dir.mkdirs() }
    private fun file(key: String) = File(dir, key.map { if (it.isLetterOrDigit()) it else '_' }.joinToString("") + ".json")
    override fun read(key: String): String? = runCatching { file(key).takeIf { it.exists() }?.readText() }.getOrNull()
    override fun write(key: String, value: String) { runCatching { file(key).writeText(value) } } // a full disk must never break translation
}

/** The transport; replace it to use OkHttp, Ktor or a test double. */
fun interface Fetcher {
    suspend fun get(url: String, etag: String?): FetchResult
}

class FetchResult(val status: Int, val etag: String?, val body: String, val cacheControl: String? = null)

private object UrlFetcher : Fetcher {
    override suspend fun get(url: String, etag: String?): FetchResult = withContext(Dispatchers.IO) {
        val c = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 15_000
            c.readTimeout = 15_000
            c.useCaches = false
            c.setRequestProperty("Accept", "application/json")
            if (etag != null) c.setRequestProperty("If-None-Match", etag)
            val status = c.responseCode
            val stream = if (status >= 400) c.errorStream else c.inputStream
            FetchResult(status, c.getHeaderField("ETag"), stream?.bufferedReader()?.use { it.readText() } ?: "", c.getHeaderField("Cache-Control"))
        } finally {
            c.disconnect()
        }
    }
}

/**
 * Over-the-air translations from a Bablefy distribution (Project → Over-the-air delivery) for Android and the JVM.
 *
 *     val i18n = Bablefy("https://host/api/public/ota/bd_xxx", locale = "es", cache = FileCache(context.cacheDir))
 *     i18n.start()                       // suspend; strings from the cache are used first
 *     i18n.t("home.title")               // "Bienvenido"
 *     i18n.t("greeting", mapOf("name" to "Ada"))
 *
 * In Jetpack Compose, read [version] (`collectAsState()`) so composables re-run when strings change.
 *
 * Caching follows HTTP (RFC 9111): a stored copy is used without asking while it is fresh (`Cache-Control: max-age`),
 * checked with a conditional request (`If-None-Match`, answered 304) when it is not, and kept when the network or the
 * server fails. Strings from the cache are shown first and refreshed afterwards.
 */
class Bablefy(
    url: String,
    locale: String,
    private val fallbackLocale: String? = null,
    private val cache: BablefyCache? = null,
    private val format: (String, Map<String, Any?>?) -> String = ::fillPlaceholders,
    private val fetcher: Fetcher = UrlFetcher,
    /** Milliseconds since 1970; replace it in tests. */
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /** [at]: when fetched or last confirmed unchanged (ms); [maxAge]: seconds it stays fresh (Cache-Control). */
    private class Entry(val etag: String?, val data: Map<String, String>, val at: Long = 0, val maxAge: Int = 0)
    private class State(val locale: String, val manifest: Manifest?, val strings: Map<String, Entry>)
    private class ManifestMeta(val etag: String?, val freshUntil: Long, val maxAge: Int)

    private val base = url.trimEnd('/')
    private val state = AtomicReference(State(locale, null, emptyMap()))
    private val _version = MutableStateFlow(0)
    private val _updates = MutableSharedFlow<String>(extraBufferCapacity = 16)
    private val manifestMeta = AtomicReference<ManifestMeta?>(null)

    val locale: String get() = state.get().locale
    val manifest: Manifest? get() = state.get().manifest

    /** Increases whenever the language or content changes; collect it to refresh the UI. */
    val version: StateFlow<Int> get() = _version

    /** Emits the active locale after each language switch or content update. */
    val updates: Flow<String> get() = _updates

    /**
     * Loads the manifest and the active and fallback languages. Cached strings are available first, so a failed request
     * only throws when nothing is cached for the active language.
     */
    suspend fun start() {
        if (!manifestIsFresh()) runCatching { fetchManifest() }.getOrNull()?.let { m -> update { State(it.locale, m, it.strings) } }
        val wanted = listOfNotNull(locale, fallbackLocale ?: manifest?.sourceLocale).distinct()
        var firstError: Throwable? = null
        for (l in wanted) {
            readCache(l)?.let { c -> update { s -> if (s.strings.containsKey(l)) s else State(s.locale, s.manifest, s.strings + (l to c)) } }
            try { load(l) } catch (e: Exception) {
                if (!state.get().strings.containsKey(l) && firstError == null) firstError = e
            }
        }
        firstError?.let { throw it }
        announce()
    }

    /** Switches language, downloading it when needed. */
    suspend fun setLocale(next: String) {
        if (!state.get().strings.containsKey(next)) {
            readCache(next)?.let { c -> update { s -> State(s.locale, s.manifest, s.strings + (next to c)) } }
            load(next)
        }
        update { State(next, it.manifest, it.strings) }
        announce()
    }

    /** The message for [key] in the active language, then the fallback; the key itself when nothing matches. */
    fun t(key: String, params: Map<String, Any?>? = null): String {
        val s = state.get()
        val fallback = fallbackLocale ?: s.manifest?.sourceLocale
        val message = s.strings[s.locale]?.data?.get(key) ?: fallback?.let { s.strings[it]?.data?.get(key) } ?: return key
        return format(message, params)
    }

    fun has(key: String): Boolean = state.get().let { it.strings[it.locale]?.data?.containsKey(key) == true }

    /** Checks for newer translations (one small request when nothing changed). True when content changed. */
    suspend fun refresh(): Boolean {
        val next = fetchManifest()
        if (manifest?.version == next.version) return false
        update { State(it.locale, next, it.strings) }
        var changed = false
        for (l in state.get().strings.keys.toList()) if (runCatching { load(l, force = true) }.getOrDefault(false)) changed = true
        if (changed) announce()
        return changed
    }

    /** Polls until the returned job (or [scope]) is cancelled. The interval is at least ten seconds. */
    fun startPolling(scope: CoroutineScope, intervalMs: Long = 300_000): Job = scope.launch {
        while (isActive) {
            delay(maxOf(intervalMs, 10_000))
            runCatching { refresh() }
        }
    }

    // Internals ------------------------------------------------------------------------------------------------------
    private fun update(f: (State) -> State) { while (true) { val cur = state.get(); if (state.compareAndSet(cur, f(cur))) return } }

    private fun announce() {
        _version.value += 1
        _updates.tryEmit(locale)
    }

    /** Seconds from `Cache-Control: max-age`, 0 when the server says nothing. */
    private fun maxAgeOf(r: FetchResult): Int = MAX_AGE.find(r.cacheControl ?: "")?.groupValues?.get(1)?.toIntOrNull() ?: 0

    private fun isFresh(e: Entry) = e.maxAge > 0 && clock() - e.at < e.maxAge * 1000L

    private fun manifestIsFresh() = manifest != null && (manifestMeta.get()?.freshUntil ?: 0L) > clock()

    /** A conditional request: a 304 hands back the manifest we already have. */
    private suspend fun fetchManifest(): Manifest {
        val known = manifest
        val r = fetcher.get("$base/manifest.json", if (known != null) manifestMeta.get()?.etag else null)
        if (r.status == 304 && known != null) {
            // A 304 without Cache-Control keeps the lifetime the stored response had (RFC 9111).
            val meta = manifestMeta.get()
            val maxAge = maxAgeOf(r).takeIf { it > 0 } ?: meta?.maxAge ?: 0
            manifestMeta.set(ManifestMeta(meta?.etag, clock() + maxAge * 1000L, maxAge))
            return known
        }
        if (r.status != 200) throw BablefyException(r.status, "manifest returned ${r.status}")
        val o = Json.parseToJsonElement(r.body).jsonObject
        manifestMeta.set(ManifestMeta(r.etag, clock() + maxAgeOf(r) * 1000L, maxAgeOf(r)))
        return Manifest(
            o.getValue("source_locale").jsonPrimitive.content,
            o.getValue("locales").jsonArray.map { it.jsonPrimitive.content },
            o.getValue("version").jsonPrimitive.content,
        )
    }

    /** True when new content arrived. A fresh copy is used without a request unless [force] is set. */
    private suspend fun load(l: String, force: Boolean = false): Boolean {
        val have = state.get().strings[l]
        if (!force && have != null && isFresh(have)) return false
        val r = fetcher.get("$base/${URLEncoder.encode(l, "UTF-8").replace("+", "%20")}.json", have?.etag)
        if (r.status == 304 && have != null) {
            store(l, Entry(have.etag, have.data, clock(), maxAgeOf(r).takeIf { it > 0 } ?: have.maxAge))
            return false
        }
        if (r.status != 200) throw BablefyException(r.status, "$l returned ${r.status}")
        val data = Json.parseToJsonElement(r.body).jsonObject.mapValues { it.value.jsonPrimitive.content }
        store(l, Entry(r.etag, data, clock(), maxAgeOf(r)))
        return true
    }

    private fun store(l: String, e: Entry) {
        update { State(it.locale, it.manifest, it.strings + (l to e)) }
        cache?.write(cacheKey(l), buildJsonObject {
            put("etag", e.etag?.let { JsonPrimitive(it) } ?: JsonPrimitive(null as String?))
            put("data", JsonObject(e.data.mapValues { JsonPrimitive(it.value) }))
            put("at", JsonPrimitive(e.at))
            put("maxAge", JsonPrimitive(e.maxAge))
        }.toString())
    }

    private fun cacheKey(l: String) = "$base.$l"

    private fun readCache(l: String): Entry? = runCatching {
        val o = Json.parseToJsonElement(cache?.read(cacheKey(l)) ?: return null).jsonObject
        Entry(
            o["etag"]?.jsonPrimitive?.contentOrNull,
            o.getValue("data").jsonObject.mapValues { it.value.jsonPrimitive.content },
            o["at"]?.jsonPrimitive?.longOrNull ?: 0,
            o["maxAge"]?.jsonPrimitive?.intOrNull ?: 0,
        )
    }.getOrNull()

    companion object {
        private val MAX_AGE = Regex("""(?:^|[\s,])max-age=(\d+)""", RegexOption.IGNORE_CASE)
        private val PLACEHOLDER = Regex("""\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}""")

        /** Replaces `{name}` with the matching parameter and leaves unknown placeholders as they are. */
        fun fillPlaceholders(message: String, params: Map<String, Any?>?): String =
            if (params.isNullOrEmpty()) message
            else PLACEHOLDER.replace(message) { m -> params[m.groupValues[1]]?.toString() ?: m.value }
    }
}
