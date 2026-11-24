package dev.bablefy

import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield

/** A fake distribution: serves files with ETags, answers 304 to matching If-None-Match and records requests. */
class FakeServer {
    val files = mutableMapOf(
        "en-US" to """{"hello":"Hello, {name}!","only.en":"English only"}""",
        "es" to """{"hello":"Hola, {name}!"}""",
        "de" to """{"hello":"Hallo, {name}!"}""",
    )
    var version = "v1"
    var down = false
    /** When set, every response carries `Cache-Control: public, max-age=N`. */
    var maxAge: Int? = null
    val hits = mutableListOf<Pair<String, String?>>()
    private val cacheControl get() = maxAge?.let { "public, max-age=$it, stale-while-revalidate=300" }

    val fetcher = Fetcher { url, etag ->
        val path = url.substringAfterLast('/')
        hits += path to etag
        when {
            down -> FetchResult(500, null, "no")
            path == "manifest.json" -> {
                val tag = "\"m:$version\""
                if (etag == tag) FetchResult(304, null, "", cacheControl)
                else FetchResult(200, tag, """{"source_locale":"en-US","locales":["es","de"],"version":"$version"}""", cacheControl)
            }
            else -> {
                val locale = path.removeSuffix(".json")
                val body = files[locale]
                when {
                    body == null -> FetchResult(404, null, "{}")
                    etag == "\"$locale:$body\"" -> FetchResult(304, null, "", cacheControl)
                    else -> FetchResult(200, "\"$locale:$body\"", body, cacheControl)
                }
            }
        }
    }
}

class BablefyTest {
    private val server = FakeServer()
    private val dirs = mutableListOf<File>()
    private fun cacheDir() = Files.createTempDirectory("bablefy").toFile().also { dirs += it }
    private var now = 1_000_000L
    private fun client(locale: String = "es", cache: BablefyCache? = null) =
        Bablefy("https://x.test/api/public/ota/bd_token/", locale, cache = cache, fetcher = server.fetcher, clock = { now })

    @Test fun `uses fresh copies without asking and revalidates stale ones with If-None-Match`() = runBlocking {
        server.maxAge = 60
        val b = client().apply { start() }
        assertEquals(setOf("manifest.json", "es.json", "en-US.json"), server.hits.map { it.first }.toSet())
        val first = server.hits.size
        now += 30_000
        b.start() // still fresh: nothing is requested
        assertEquals(first, server.hits.size)
        now += 40_000
        b.start() // stale: conditional requests, answered 304
        val revalidation = server.hits.drop(first)
        assertEquals("manifest.json", revalidation.first().first)
        assertTrue(revalidation.all { it.second != null })
        assertEquals("Hola, Ada!", b.t("hello", mapOf("name" to "Ada")))
        val after = server.hits.size
        now += 10_000 // the 304 made the copies fresh again
        b.start()
        assertEquals(after, server.hits.size)
    }

    @Test fun `refresh always checks even while fresh`() = runBlocking {
        server.maxAge = 3600
        val b = client().apply { start() }
        server.hits.clear()
        b.refresh()
        assertEquals(listOf("manifest.json"), server.hits.map { it.first })
        assertTrue(server.hits.first().second != null)
    }

    @Test fun `keeps serving the stored copy when the server fails`() = runBlocking {
        server.maxAge = 1
        val dir = cacheDir()
        client(cache = FileCache(dir)).start()
        now += 10_000
        server.down = true
        val offline = client(cache = FileCache(dir)).apply { start() }
        assertEquals("Hola, Ada!", offline.t("hello", mapOf("name" to "Ada")))
    }

    @AfterTest fun cleanup() { dirs.forEach { it.deleteRecursively() } }

    @Test fun `translates with placeholders and falls back per key`() = runBlocking {
        val b = client().apply { start() }
        assertEquals("en-US", b.manifest?.sourceLocale)
        assertEquals("Hola, Ada!", b.t("hello", mapOf("name" to "Ada")))
        assertEquals("Hola, {name}!", b.t("hello"))
        assertEquals("English only", b.t("only.en"))
        assertEquals("missing.key", b.t("missing.key"))
        assertFalse(b.has("only.en"))
    }

    @Test fun `switches language, bumps the version and emits an update`() = runBlocking {
        val b = client().apply { start() }
        val before = b.version.value
        b.setLocale("de")
        assertEquals("Hallo, Ada!", b.t("hello", mapOf("name" to "Ada")))
        assertEquals(before + 1, b.version.value)
        assertFailsWith<BablefyException> { b.setLocale("fr") }.also { assertEquals(404, it.status) }
        assertEquals("de", b.locale)
    }

    @Test fun `refresh uses conditional requests and picks up changes`() = runBlocking {
        val b = client().apply { start() }
        assertFalse(b.refresh()) // manifest version unchanged: no locale requests
        server.version = "v2"
        assertFalse(b.refresh())
        assertTrue(server.hits.any { it.first == "es.json" && it.second != null })
        server.files["es"] = """{"hello":"Buenas, {name}!"}"""
        server.version = "v3"
        assertTrue(b.refresh())
        assertEquals("Buenas, Ada!", b.t("hello", mapOf("name" to "Ada")))
    }

    @Test fun `uses the disk cache when offline`() = runBlocking {
        val cache = FileCache(cacheDir())
        client(cache = cache).start()
        server.down = true
        val offline = client(cache = cache).apply { start() } // requests fail, cached strings are enough
        assertEquals("Hola, Ada!", offline.t("hello", mapOf("name" to "Ada")))
        assertFailsWith<BablefyException> { client(cache = FileCache(cacheDir())).start() } // nothing cached
        Unit // a test must return Unit, not the exception assertFailsWith returns
    }

    @Test fun `fillPlaceholders leaves unknown placeholders and handles unicode`() {
        assertEquals("Olá, Zoë! {missing} 🎉 3", Bablefy.fillPlaceholders("Olá, {name}! {missing} 🎉 { count }", mapOf("name" to "Zoë", "count" to 3)))
        assertEquals("plain", Bablefy.fillPlaceholders("plain", null))
    }

    @Test fun `updates flow emits the locale after a switch`() = runBlocking {
        val b = client().apply { start() }
        val first = async { b.updates.first() }
        yield()
        b.setLocale("de")
        assertEquals("de", first.await())
    }
}
