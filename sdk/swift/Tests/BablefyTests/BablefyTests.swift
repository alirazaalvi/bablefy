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
        if path == "manifest.json" {
            return reply(200, #"{"source_locale":"en-US","locales":["es","de"],"version":"\#(StubProtocol.version)"}"#)
        }
        let locale = String(path.dropLast(".json".count))
        guard let body = StubProtocol.files[locale] else { return reply(404, "{}") }
        let etag = "\"\(locale):\(body)\""
        if request.value(forHTTPHeaderField: "If-None-Match") == etag { return reply(304, "") }
        reply(200, body, headers: ["ETag": etag])
    }

    static func reset() {
        lock.lock(); defer { lock.unlock() }
        files = ["en-US": #"{"hello":"Hello, {name}!","only.en":"English only"}"#,
                 "es": #"{"hello":"Hola, {name}!"}"#,
                 "de": #"{"hello":"Hallo, {name}!"}"#]
        version = "v1"; down = false; hits = []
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

    func makeClient(locale: String = "es", cache: URL? = nil) -> Bablefy {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        return Bablefy(url: url, locale: locale, session: URLSession(configuration: config), cacheDirectory: cache ?? self.cache)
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
