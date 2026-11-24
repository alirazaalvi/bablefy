// Bablefy for Apple platforms: over-the-air translations from a Bablefy distribution (Project → Over-the-air delivery).
// Fetches `manifest.json` and `<locale>.json` with conditional requests, keeps the strings on disk for instant starts and
// offline use, and looks them up synchronously so it works from SwiftUI, UIKit and background code alike.
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public struct BablefyManifest: Codable, Equatable, Sendable {
    public let sourceLocale: String
    public let locales: [String]
    public let version: String

    enum CodingKeys: String, CodingKey {
        case sourceLocale = "source_locale"
        case locales, version
    }
}

public enum BablefyError: Error, Equatable {
    case http(status: Int, locale: String?)
    case invalidResponse
}

/// Reads translations from a distribution URL: `https://<host>/api/public/ota/<token>`.
///
/// Caching follows HTTP (RFC 9111): a stored copy is used without asking while it is fresh (`Cache-Control: max-age`),
/// checked with a conditional request (`If-None-Match`, answered 304) when it is not, and kept when the network or the
/// server fails. Strings from disk are shown first and refreshed afterwards.
public final class Bablefy: @unchecked Sendable {
    private struct Entry: Codable {
        var etag: String?
        var data: [String: String]
        /// When it was fetched or last confirmed unchanged (seconds since 1970), and how many seconds it stays fresh.
        var at: Double?
        var maxAge: Int?
    }

    private let base: String
    private let session: URLSession
    private let cacheDirectory: URL?
    private let fallbackLocale: String?
    private let format: (String, [String: Any]?) -> String
    private let lock = NSLock()
    private let now: () -> Date
    private var manifestETag: String?
    private var manifestFreshUntil: Double = 0
    private var manifestMaxAge = 0
    private var strings: [String: Entry] = [:]
    private var _locale: String
    private var _manifest: BablefyManifest?
    private var observers: [UUID: (String) -> Void] = [:]
    private var pollingTask: Task<Void, Never>?

    /// - Parameters:
    ///   - url: the distribution URL.
    ///   - locale: the language to show, for example `"es"`.
    ///   - fallbackLocale: used for keys missing in `locale` (default: the project's source language).
    ///   - cacheDirectory: where strings are kept between launches (default: the app's Caches folder); `nil` disables it.
    ///   - format: turns a message and its parameters into text; the default fills `{name}` placeholders.
    public init(
        url: URL,
        locale: String,
        fallbackLocale: String? = nil,
        session: URLSession = .shared,
        cacheDirectory: URL? = Bablefy.defaultCacheDirectory,
        format: ((String, [String: Any]?) -> String)? = nil,
        now: @escaping () -> Date = Date.init
    ) {
        self.now = now
        self.base = url.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        self._locale = locale
        self.fallbackLocale = fallbackLocale
        self.session = session
        self.cacheDirectory = cacheDirectory
        self.format = format ?? Bablefy.fillPlaceholders
        if let dir = cacheDirectory { try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
    }

    public static var defaultCacheDirectory: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("Bablefy", isDirectory: true)
    }

    // MARK: State

    public var locale: String { lock.withLock { _locale } }
    public var manifest: BablefyManifest? { lock.withLock { _manifest } }

    /// Loads the manifest and the active and fallback languages. Strings from the disk cache are available first, so a
    /// failed request is only an error when nothing is cached for the active language.
    public func start() async throws {
        if !manifestIsFresh() {
            let manifest = try? await fetchManifest()
            lock.withLock { if let manifest { _manifest = manifest } }
        }
        let wanted = Array(Set([locale, fallbackLocale ?? self.manifest?.sourceLocale].compactMap { $0 }))
        var firstError: Error?
        for l in wanted {
            if let cached = readCache(l) { lock.withLock { if strings[l] == nil { strings[l] = cached } } }
            do { _ = try await load(l) } catch {
                if lock.withLock({ strings[l] == nil }) && firstError == nil { firstError = error }
            }
        }
        if let firstError { throw firstError }
        notify()
    }

    /// Switches language, downloading it when needed.
    public func setLocale(_ next: String) async throws {
        if lock.withLock({ strings[next] == nil }) {
            if let cached = readCache(next) { lock.withLock { strings[next] = cached } }
            _ = try await load(next)
        }
        lock.withLock { _locale = next }
        notify()
    }

    /// Looks a key up in the active language, then the fallback; returns the key when nothing matches.
    public func t(_ key: String, _ params: [String: Any]? = nil) -> String {
        let message = lock.withLock { () -> String? in
            let fallback = fallbackLocale ?? _manifest?.sourceLocale
            return strings[_locale]?.data[key] ?? fallback.flatMap { strings[$0]?.data[key] }
        }
        guard let message else { return key }
        return format(message, params)
    }

    public func has(_ key: String) -> Bool { lock.withLock { strings[_locale]?.data[key] != nil } }

    // MARK: Updates

    /// Checks for newer translations (one small request when nothing changed). Returns true when content changed.
    @discardableResult
    public func refresh() async throws -> Bool {
        let next = try await fetchManifest()
        let known = lock.withLock { _manifest }
        if let known, known.version == next.version { return false }
        lock.withLock { _manifest = next }
        var changed = false
        for l in lock.withLock({ Array(strings.keys) }) {
            if (try? await load(l, force: true)) == true { changed = true }
        }
        if changed { notify() }
        return changed
    }

    /// Polls in the background until `stopPolling()`. The interval is at least ten seconds.
    public func startPolling(interval: TimeInterval = 300) {
        stopPolling()
        let task = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: UInt64(max(interval, 10) * 1_000_000_000))
                if Task.isCancelled { break }
                _ = try? await self?.refresh()
            }
        }
        lock.withLock { pollingTask = task }
    }

    public func stopPolling() {
        lock.withLock {
            pollingTask?.cancel()
            pollingTask = nil
        }
    }

    /// Called (on an arbitrary thread) after a language switch or new content. Returns a token for `removeObserver`.
    @discardableResult
    public func addObserver(_ callback: @escaping (String) -> Void) -> UUID {
        let id = UUID()
        lock.withLock { observers[id] = callback }
        return id
    }

    public func removeObserver(_ id: UUID) { lock.withLock { observers[id] = nil } }

    /// The same notifications as an async sequence of the active locale.
    public var updates: AsyncStream<String> {
        AsyncStream { continuation in
            let id = addObserver { continuation.yield($0) }
            continuation.onTermination = { [weak self] _ in self?.removeObserver(id) }
        }
    }

    private func notify() {
        let (callbacks, l) = lock.withLock { (Array(observers.values), _locale) }
        callbacks.forEach { $0(l) }
    }

    // MARK: Network and cache

    private func get(_ path: String, etag: String? = nil) async throws -> (Data, HTTPURLResponse) {
        guard let url = URL(string: "\(base)/\(path)") else { throw BablefyError.invalidResponse }
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        request.cachePolicy = .reloadIgnoringLocalCacheData // conditional requests are made explicitly
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw BablefyError.invalidResponse }
        return (data, http)
    }

    /// Seconds the server says a response stays fresh (`Cache-Control: max-age`), when it says so.
    private func maxAge(of http: HTTPURLResponse) -> Int? {
        guard let value = http.value(forHTTPHeaderField: "Cache-Control"),
              let regex = try? NSRegularExpression(pattern: #"(?:^|[\s,])max-age=(\d+)"#, options: .caseInsensitive),
              let match = regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)),
              let range = Range(match.range(at: 1), in: value) else { return nil }
        return Int(value[range])
    }

    private func isFresh(_ entry: Entry) -> Bool {
        guard let at = entry.at, let maxAge = entry.maxAge, maxAge > 0 else { return false }
        return now().timeIntervalSince1970 - at < Double(maxAge)
    }

    private func manifestIsFresh() -> Bool {
        lock.withLock { _manifest != nil && now().timeIntervalSince1970 < manifestFreshUntil }
    }

    /// A conditional request: a 304 hands back the manifest we already have.
    private func fetchManifest() async throws -> BablefyManifest {
        let (known, etag) = lock.withLock { (_manifest, manifestETag) }
        let (data, http) = try await get("manifest.json", etag: known == nil ? nil : etag)
        if http.statusCode == 304, let known {
            // A 304 without Cache-Control keeps the lifetime the stored response had (RFC 9111).
            lock.withLock {
                manifestMaxAge = maxAge(of: http) ?? manifestMaxAge
                manifestFreshUntil = now().timeIntervalSince1970 + Double(manifestMaxAge)
            }
            return known
        }
        guard http.statusCode == 200 else { throw BablefyError.http(status: http.statusCode, locale: nil) }
        let manifest = try JSONDecoder().decode(BablefyManifest.self, from: data)
        lock.withLock {
            manifestETag = http.value(forHTTPHeaderField: "ETag")
            manifestMaxAge = maxAge(of: http) ?? 0
            manifestFreshUntil = now().timeIntervalSince1970 + Double(manifestMaxAge)
        }
        return manifest
    }

    /// Returns true when new content arrived. A fresh copy is used without a request unless `force` is set.
    private func load(_ l: String, force: Bool = false) async throws -> Bool {
        let have = lock.withLock { strings[l] }
        if !force, let have, isFresh(have) { return false }
        let encoded = l.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? l
        let (data, http) = try await get("\(encoded).json", etag: have?.etag)
        if http.statusCode == 304, var renewed = have {
            renewed.at = now().timeIntervalSince1970
            renewed.maxAge = maxAge(of: http) ?? have?.maxAge
            lock.withLock { strings[l] = renewed }
            writeCache(l, renewed)
            return false
        }
        guard http.statusCode == 200 else { throw BablefyError.http(status: http.statusCode, locale: l) }
        let entry = Entry(
            etag: http.value(forHTTPHeaderField: "ETag"),
            data: try JSONDecoder().decode([String: String].self, from: data),
            at: now().timeIntervalSince1970,
            maxAge: maxAge(of: http)
        )
        lock.withLock { strings[l] = entry }
        writeCache(l, entry)
        return true
    }

    private func cacheFile(_ l: String) -> URL? {
        let name = base.unicodeScalars.reduce(into: "") { $0 += CharacterSet.alphanumerics.contains($1) ? String($1) : "_" }
        return cacheDirectory?.appendingPathComponent("\(name).\(l).json")
    }

    private func readCache(_ l: String) -> Entry? {
        guard let file = cacheFile(l), let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Entry.self, from: data)
    }

    private func writeCache(_ l: String, _ entry: Entry) {
        guard let file = cacheFile(l), let data = try? JSONEncoder().encode(entry) else { return }
        try? data.write(to: file, options: .atomic) // a full or unavailable disk must never break translation
    }

    // MARK: Formatting

    public static let fillPlaceholders: (String, [String: Any]?) -> String = { message, params in
        guard let params, !params.isEmpty,
              let regex = try? NSRegularExpression(pattern: #"\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}"#) else { return message }
        var result = ""
        var last = message.startIndex
        let whole = NSRange(message.startIndex..., in: message)
        for match in regex.matches(in: message, range: whole) {
            guard let all = Range(match.range, in: message), let name = Range(match.range(at: 1), in: message) else { continue }
            result += message[last..<all.lowerBound]
            result += params[String(message[name])].map { "\($0)" } ?? String(message[all])
            last = all.upperBound
        }
        return result + message[last...]
    }
}

#if canImport(Combine)
import Combine

/// SwiftUI: hold one of these in an `@StateObject`/`@EnvironmentObject`; views that call `t` re-render on updates.
///
///     Text(model.t("home.title"))
public final class BablefyModel: ObservableObject, @unchecked Sendable {
    public let client: Bablefy
    @Published public private(set) var version = 0
    @Published public private(set) var locale: String
    private var observer: UUID?

    public init(_ client: Bablefy) {
        self.client = client
        self.locale = client.locale
        observer = client.addObserver { [weak self] l in
            DispatchQueue.main.async {
                self?.locale = l
                self?.version += 1
            }
        }
    }

    deinit { observer.map(client.removeObserver) }

    public func t(_ key: String, _ params: [String: Any]? = nil) -> String {
        _ = version
        return client.t(key, params)
    }
}
#endif

extension NSLock {
    fileprivate func withLock<R>(_ body: () throws -> R) rethrows -> R {
        lock()
        defer { unlock() }
        return try body()
    }
}
