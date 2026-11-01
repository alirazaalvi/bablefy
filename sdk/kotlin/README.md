# Bablefy for Kotlin (Android and JVM)

Over-the-air translations for Android and the JVM (Kotlin 2, coroutines). Get the distribution URL from Project → Over-the-air delivery. Strings are cached, so the app starts instantly and works offline.

```kotlin
val bablefy = Bablefy(
    url = DISTRIBUTION_URL,
    locale = "es",
    fallbackLocale = "en-US",
    cache = FileCache(context.cacheDir), // or your own BablefyCache over SharedPreferences/DataStore
)
bablefy.start()                           // suspend; cached strings first, throws only if nothing is cached
bablefy.t("home.title")                   // "Bienvenido"
bablefy.t("greeting", mapOf("name" to "Ada"))
bablefy.setLocale("de")
bablefy.startPolling(viewModelScope)      // every 5 minutes
```

Jetpack Compose: collect `version` so composables re-run when strings change.

```kotlin
val version by bablefy.version.collectAsState()
Text(bablefy.t("home.title"))   // reads the latest strings whenever `version` changes
```

`updates` is a `Flow` of the active locale. The transport is replaceable (`Fetcher`) if you prefer OkHttp or Ktor. A missing key falls back to `fallbackLocale`, then to the key itself. Tests: `gradle test`.
