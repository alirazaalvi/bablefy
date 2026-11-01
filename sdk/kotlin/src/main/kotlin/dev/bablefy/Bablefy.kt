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
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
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

class FetchResult(val status: Int, val etag: String?, val body: String)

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
            FetchResult(status, c.getHeaderField("ETag"), stream?.bufferedReader()?.use { it.readText() } ?: "")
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
 */
class Bablefy(
    url: String,
    locale: String,
    private val fallbackLocale: String? = null,
    private val cache: BablefyCache? = null,
    private val format: (String, Map<String, Any?>?) -> String = ::fillPlaceholders,
    private val fetcher: Fetcher = UrlFetcher,
) {
    private class Entry(val etag: String?, val data: Map<String, String>)
    private class State(val locale: String, val manifest: Manifest?, val strings: Map<String, Entry>)

    private val base = url.trimEnd('/')
    private val state = AtomicReference(State(locale, null, emptyMap()))
    private val _version = MutableStateFlow(0)
    private val _updates = MutableSharedFlow<String>(extraBufferCapacity = 16)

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
        runCatching { fetchManifest() }.getOrNull()?.let { m -> update { State(it.locale, m, it.strings) } }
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
        for (l in state.get().strings.keys.toList()) if (runCatching { load(l) }.getOrDefault(false)) changed = true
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

    private suspend fun fetchManifest(): Manifest {
        val r = fetcher.get("$base/manifest.json", null)
        if (r.status != 200) throw BablefyException(r.status, "manifest returned ${r.status}")
        val o = Json.parseToJsonElement(r.body).jsonObject
        return Manifest(
            o.getValue("source_locale").jsonPrimitive.content,
            o.getValue("locales").jsonArray.map { it.jsonPrimitive.content },
            o.getValue("version").jsonPrimitive.content,
        )
    }

    /** True when new content arrived. */
    private suspend fun load(l: String): Boolean {
        val etag = state.get().strings[l]?.etag
        val r = fetcher.get("$base/${URLEncoder.encode(l, "UTF-8").replace("+", "%20")}.json", etag)
        if (r.status == 304) return false
        if (r.status != 200) throw BablefyException(r.status, "$l returned ${r.status}")
        val data = Json.parseToJsonElement(r.body).jsonObject.mapValues { it.value.jsonPrimitive.content }
        update { State(it.locale, it.manifest, it.strings + (l to Entry(r.etag, data))) }
        cache?.write(cacheKey(l), buildJsonObject {
            put("etag", r.etag?.let { JsonPrimitive(it) } ?: JsonPrimitive(null as String?))
            put("data", JsonObject(data.mapValues { JsonPrimitive(it.value) }))
        }.toString())
        return true
    }

    private fun cacheKey(l: String) = "$base.$l"

    private fun readCache(l: String): Entry? = runCatching {
        val o = Json.parseToJsonElement(cache?.read(cacheKey(l)) ?: return null).jsonObject
        Entry(o["etag"]?.jsonPrimitive?.contentOrNull, o.getValue("data").jsonObject.mapValues { it.value.jsonPrimitive.content })
    }.getOrNull()

    companion object {
        private val PLACEHOLDER = Regex("""\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}""")

        /** Replaces `{name}` with the matching parameter and leaves unknown placeholders as they are. */
        fun fillPlaceholders(message: String, params: Map<String, Any?>?): String =
            if (params.isNullOrEmpty()) message
            else PLACEHOLDER.replace(message) { m -> params[m.groupValues[1]]?.toString() ?: m.value }
    }
}
