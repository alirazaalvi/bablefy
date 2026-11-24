# Bablefy for Swift

Over-the-air translations for iOS, macOS, tvOS and watchOS (Swift 5.9+). Get the distribution URL from Project → Over-the-air delivery. Strings are cached on disk, so the app starts instantly and works offline. Caching follows HTTP: a stored copy is used without asking while its `Cache-Control: max-age` lasts, then checked with `If-None-Match` (a 304 downloads nothing), and kept when the network fails; `refresh()` and polling always check.

Add the package (`https://github.com/alirazaalvi/bablefy`, path `sdk/swift`) or copy `Sources/Bablefy/Bablefy.swift`.

```swift
import Bablefy

let bablefy = Bablefy(url: URL(string: DISTRIBUTION_URL)!, locale: "es", fallbackLocale: "en-US")
try await bablefy.start()                       // cached strings are used first; throws only if nothing is cached
bablefy.t("home.title")                         // "Bienvenido"
bablefy.t("greeting", ["name": "Ada"])          // "Hola, Ada" for "Hola, {name}"
try await bablefy.setLocale("de")
bablefy.startPolling()                          // checks every 5 minutes; stopPolling() to end
```

SwiftUI:

```swift
@StateObject var model = BablefyModel(bablefy)
var body: some View { Text(model.t("home.title")) }   // re-renders on language or content changes
```

`updates` is an `AsyncStream` of the active locale; `addObserver` is the callback equivalent. A missing key falls back to `fallbackLocale`, then to the key itself. Tests (`Tests/`) use XCTest: `swift test` with Xcode installed.
