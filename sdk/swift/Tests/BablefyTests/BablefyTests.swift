import XCTest
@testable import Bablefy
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Answers requests from an in-memory "server" so tests never touch the network.
final class StubProtocol: URLProtocol {
    static let lock = NSLock()
    nonisolated(unsafe) static var files: [String: String] = [:]
    nonisolated(unsafe) static var version = "v1"
    nonisolated(unsafe) static var down = false
    /// When set, every response carries `Cache-Control: public, max-age=N`.
    nonisolated(unsafe) static var maxAge: Int? = nil
    nonisolated(unsafe) static var hits: [(path: String, ifNoneMatch: String?)] = []

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        StubProtocol.lock.lock()
        defer { StubProtocol.lock.unlock() }
        let url = request.url!
        let path = String(url.path.split(separator: "/").last ?? "")
        StubProtocol.hits.append((path, request.value(forHTTPHeaderField: "If-None-Match")))
        func reply(_ status: Int, _ body: String, headers: [String: String] = [:]) {
            let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
        if StubProtocol.down { return reply(500, "no") }
        var cacheHeaders: [String: String] = [:]
        if let maxAge = StubProtocol.maxAge { cacheHeaders["Cache-Control"] = "public, max-age=\(maxAge), stale-while-revalidate=300" }
        if path == "manifest.json" {
            let etag = "\"m:\(StubProtocol.version)\""
            if request.value(forHTTPHeaderField: "If-None-Match") == etag { return reply(304, "", headers: cacheHeaders) }
            return reply(200, #"{"source_locale":"en-US","locales":["es","de"],"version":"\#(StubProtocol.version)"}"#,
                         headers: cacheHeaders.merging(["ETag": etag]) { $1 })
        }
        let locale = String(path.dropLast(".json".count))
        guard let body = StubProtocol.files[locale] else { return reply(404, "{}") }
        let etag = "\"\(locale):\(body)\""
        if request.value(forHTTPHeaderField: "If-None-Match") == etag { return reply(304, "", headers: cacheHeaders) }
        reply(200, body, headers: cacheHeaders.merging(["ETag": etag]) { $1 })
    }

    static func reset() {
        lock.lock(); defer { lock.unlock() }
        files = ["en-US": #"{"hello":"Hello, {name}!","only.en":"English only"}"#,
                 "es": #"{"hello":"Hola, {name}!"}"#,
                 "de": #"{"hello":"Hallo, {name}!"}"#]
        version = "v1"; down = false; hits = []; maxAge = nil
    }
}

final class BablefyTests: XCTestCase {
    let url = URL(string: "https://x.test/api/public/ota/bd_token")!
    var cache: URL!

    override func setUp() {
        StubProtocol.reset()
        cache = FileManager.default.temporaryDirectory.appendingPathComponent("bablefy-\(UUID().uuidString)")
    }

    override func tearDown() { try? FileManager.default.removeItem(at: cache) }

    func makeClient(locale: String = "es", cache: URL? = nil, now: @escaping () -> Date = Date.init) -> Bablefy {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        return Bablefy(url: url, locale: locale, session: URLSession(configuration: config), cacheDirectory: cache ?? self.cache, now: now)
    }

    func testFreshCopiesAreUsedWithoutAskingAndStaleOnesAreRevalidated() async throws {
        StubProtocol.maxAge = 60
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let b = makeClient(now: { clock })
        try await b.start()
        XCTAssertEqual(Set(StubProtocol.hits.map(\.path)), ["manifest.json", "es.json", "en-US.json"])
        let first = StubProtocol.hits.count
        clock.addTimeInterval(30)
        try await b.start() // still fresh: nothing is requested
        XCTAssertEqual(StubProtocol.hits.count, first)
        clock.addTimeInterval(40)
        try await b.start() // stale: conditional requests, answered 304
        let revalidation = Array(StubProtocol.hits.dropFirst(first))
        XCTAssertEqual(revalidation.first?.path, "manifest.json")
        XCTAssertTrue(revalidation.allSatisfy { $0.ifNoneMatch != nil })
        XCTAssertEqual(b.t("hello", ["name": "Ada"]), "Hola, Ada!")
        let afterRevalidation = StubProtocol.hits.count
        clock.addTimeInterval(10) // the 304 made the copies fresh again
        try await b.start()
        XCTAssertEqual(StubProtocol.hits.count, afterRevalidation)
    }

    func testRefreshAlwaysChecksEvenWhileFresh() async throws {
        StubProtocol.maxAge = 3600
        let b = makeClient()
        try await b.start()
        StubProtocol.hits = []
        _ = try await b.refresh()
        XCTAssertEqual(StubProtocol.hits.map(\.path), ["manifest.json"])
        XCTAssertNotNil(StubProtocol.hits.first?.ifNoneMatch)
    }

    func testKeepsServingTheStoredCopyWhenTheServerFails() async throws {
        StubProtocol.maxAge = 1
        var clock = Date(timeIntervalSince1970: 2_000_000)
        let online = makeClient(now: { clock })
        try await online.start()
        clock.addTimeInterval(10)
        StubProtocol.down = true
        let offline = makeClient(now: { clock })
        try await offline.start()
        XCTAssertEqual(offline.t("hello", ["name": "Ada"]), "Hola, Ada!")
    }

    func testTranslatesWithPlaceholdersAndFallsBackPerKey() async throws {
        let b = makeClient()
        try await b.start()
        XCTAssertEqual(b.manifest?.sourceLocale, "en-US")
        XCTAssertEqual(b.t("hello", ["name": "Ada"]), "Hola, Ada!")
        XCTAssertEqual(b.t("hello"), "Hola, {name}!")
        XCTAssertEqual(b.t("only.en"), "English only")
        XCTAssertEqual(b.t("missing.key"), "missing.key")
        XCTAssertFalse(b.has("only.en"))
    }

    func testSwitchesLanguageAndNotifies() async throws {
        let b = makeClient()
        try await b.start()
        let seen = Box<[String]>([])
        b.addObserver { l in seen.value.append(l) }
        try await b.setLocale("de")
        XCTAssertEqual(b.t("hello", ["name": "Ada"]), "Hallo, Ada!")
        XCTAssertEqual(seen.value, ["de"])
        do {
            try await b.setLocale("fr")
            XCTFail("expected an error")
        } catch let e as BablefyError {
            XCTAssertEqual(e, .http(status: 404, locale: "fr"))
        }
        XCTAssertEqual(b.locale, "de")
    }

    func testRefreshUsesConditionalRequestsAndPicksUpChanges() async throws {
        let b = makeClient()
        try await b.start()
        let unchanged = try await b.refresh()
        XCTAssertFalse(unchanged) // manifest version unchanged: no locale requests
        StubProtocol.version = "v2"
        let sameContent = try await b.refresh()
        XCTAssertFalse(sameContent)
        XCTAssertTrue(StubProtocol.hits.contains { $0.path == "es.json" && $0.ifNoneMatch != nil })
        StubProtocol.files["es"] = #"{"hello":"Buenas, {name}!"}"#
        StubProtocol.version = "v3"
        let changed = try await b.refresh()
        XCTAssertTrue(changed)
        XCTAssertEqual(b.t("hello", ["name": "Ada"]), "Buenas, Ada!")
    }

    func testUsesTheDiskCacheWhenOffline() async throws {
        let online = makeClient()
        try await online.start()
        StubProtocol.down = true
        let offline = makeClient()
        try await offline.start() // requests fail, but the cached strings are enough
        XCTAssertEqual(offline.t("hello", ["name": "Ada"]), "Hola, Ada!")
        let empty = makeClient(cache: FileManager.default.temporaryDirectory.appendingPathComponent("none-\(UUID().uuidString)"))
        do {
            try await empty.start()
            XCTFail("expected an error")
        } catch { /* nothing cached: a real failure */ }
    }

    func testFillPlaceholdersLeavesUnknownOnesAndHandlesUnicode() {
        XCTAssertEqual(Bablefy.fillPlaceholders("Olá, {name}! {missing} 🎉 { count }", ["name": "Zoë", "count": 3]), "Olá, Zoë! {missing} 🎉 3")
        XCTAssertEqual(Bablefy.fillPlaceholders("plain", nil), "plain")
    }

    func testUpdatesStream() async throws {
        let b = makeClient()
        try await b.start()
        let stream = b.updates
        Task { try? await Task.sleep(nanoseconds: 100_000_000); try? await b.setLocale("de") }
        for await locale in stream {
            XCTAssertEqual(locale, "de")
            break
        }
    }
}

final class Box<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
}
