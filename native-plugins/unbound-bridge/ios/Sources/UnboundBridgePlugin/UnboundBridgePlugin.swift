import Capacitor
import Foundation
import Security
import UIKit

/// Splits out any incomplete trailing UTF-8 sequence (1..3 bytes) so multi-byte CJK
/// characters split across network packets never decode into replacement characters.
private func splitCompleteUtf8Prefix(_ bytes: [UInt8]) -> (complete: [UInt8], remainder: [UInt8]) {
    let count = bytes.count
    if count == 0 { return ([], []) }

    let maxLookback = min(3, count)
    for back in 1...maxLookback {
        let idx = count - back
        let b = bytes[idx]
        if (b & 0x80) == 0x00 {
            return (bytes, [])
        }
        if (b & 0xC0) == 0xC0 {
            let expectedLen: Int
            if (b & 0xE0) == 0xC0 {
                expectedLen = 2
            } else if (b & 0xF0) == 0xE0 {
                expectedLen = 3
            } else if (b & 0xF8) == 0xF0 {
                expectedLen = 4
            } else {
                return (bytes, [])
            }
            if back < expectedLen {
                return (Array(bytes[0..<idx]), Array(bytes[idx..<count]))
            }
            return (bytes, [])
        }
    }
    return (bytes, [])
}

@MainActor
private final class ExportPickerCoordinator: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    private var activeCall: CAPPluginCall?
    private var activeFolder: URL?

    var isBusy: Bool {
        activeCall != nil
    }

    func present(
        from presenter: UIViewController,
        fileURL: URL,
        folder: URL,
        call: CAPPluginCall
    ) {
        let picker = UIDocumentPickerViewController(forExporting: [fileURL], asCopy: true)
        picker.delegate = self
        picker.presentationController?.delegate = self
        picker.isModalInPresentation = true
        if let popover = picker.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(
                x: presenter.view.bounds.midX,
                y: presenter.view.bounds.midY,
                width: 0,
                height: 0
            )
            popover.permittedArrowDirections = []
        }
        activeFolder = folder
        activeCall = call
        presenter.present(picker, animated: true)
    }

    func finish(_ saved: Bool) {
        let folder = activeFolder
        let call = activeCall
        activeFolder = nil
        activeCall = nil
        if let folder {
            try? FileManager.default.removeItem(at: folder)
        }
        call?.resolve(["saved": saved])
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(false)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(!urls.isEmpty)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(false)
    }
}

private final class ActiveStreamEntry {
    let streamId: String
    let encodeBase64: Bool
    var task: URLSessionDataTask?
    var carry: [UInt8] = []
    var cancelled = false
    var finished = false

    init(streamId: String, encodeBase64: Bool = false) {
        self.streamId = streamId
        self.encodeBase64 = encodeBase64
    }
}

private final class StreamSessionManager: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias EventSink = @Sendable (String, [String: Any]) -> Void

    private let lock = NSLock()
    private var entriesById: [String: ActiveStreamEntry] = [:]
    private var entriesByTask: [Int: ActiveStreamEntry] = [:]
    private let emit: EventSink
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.waitsForConnectivity = false
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 600
        config.timeoutIntervalForResource = 3600
        let queue = OperationQueue()
        queue.name = "app.unbound.bridge.stream"
        queue.maxConcurrentOperationCount = 4
        return URLSession(configuration: config, delegate: self, delegateQueue: queue)
    }()

    init(emit: @escaping EventSink) {
        self.emit = emit
        super.init()
    }

    func start(streamId: String, request: URLRequest, encodeBase64: Bool = false) -> Bool {
        lock.lock()
        if entriesById[streamId] != nil {
            lock.unlock()
            return false
        }
        let entry = ActiveStreamEntry(streamId: streamId, encodeBase64: encodeBase64)
        let task = session.dataTask(with: request)
        entry.task = task
        entriesById[streamId] = entry
        entriesByTask[task.taskIdentifier] = entry
        lock.unlock()

        task.resume()
        return true
    }

    func cancel(streamId: String) {
        var taskToCancel: URLSessionDataTask?
        var shouldEmitDone = false

        lock.lock()
        if let entry = entriesById.removeValue(forKey: streamId) {
            entry.cancelled = true
            taskToCancel = entry.task
            if let taskId = entry.task?.taskIdentifier {
                entriesByTask.removeValue(forKey: taskId)
            }
            if !entry.finished {
                entry.finished = true
                shouldEmitDone = true
            }
        }
        lock.unlock()

        taskToCancel?.cancel()
        if shouldEmitDone {
            emit("streamDone", ["streamId": streamId])
        }
    }

    func invalidateAll() {
        var entries: [ActiveStreamEntry] = []
        lock.lock()
        entries = Array(entriesById.values)
        entriesById.removeAll()
        entriesByTask.removeAll()
        for entry in entries {
            entry.cancelled = true
            entry.finished = true
        }
        lock.unlock()

        session.invalidateAndCancel()
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        lock.lock()
        let entry = entriesByTask[dataTask.taskIdentifier]
        let alive = entry != nil && !(entry?.cancelled ?? true) && !(entry?.finished ?? true)
        let streamId = entry?.streamId
        lock.unlock()

        guard alive, let streamId else {
            completionHandler(.cancel)
            return
        }

        var status = 0
        var responseHeaders: [String: String] = [:]
        if let httpResp = response as? HTTPURLResponse {
            status = httpResp.statusCode
            for (k, v) in httpResp.allHeaderFields {
                responseHeaders[String(describing: k).lowercased()] = String(describing: v)
            }
        }

        emit("streamOpen", [
            "streamId": streamId,
            "status": status,
            "headers": responseHeaders,
        ])
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard !data.isEmpty else { return }

        var chunkText: String?
        var streamId: String?

        lock.lock()
        if let entry = entriesByTask[dataTask.taskIdentifier], !entry.cancelled, !entry.finished {
            streamId = entry.streamId
            var combined: [UInt8]
            if entry.carry.isEmpty {
                combined = [UInt8](data)
            } else {
                combined = entry.carry
                combined.append(contentsOf: data)
            }
            if entry.encodeBase64 {
                let usable = (combined.count / 3) * 3
                if usable > 0 {
                    chunkText = Data(combined[0..<usable]).base64EncodedString()
                }
                entry.carry = usable < combined.count ? Array(combined[usable..<combined.count]) : []
            } else {
                let (complete, remainder) = splitCompleteUtf8Prefix(combined)
                entry.carry = remainder
                if !complete.isEmpty {
                    chunkText = String(decoding: complete, as: UTF8.self)
                }
            }
        }
        lock.unlock()

        if let streamId, let chunkText {
            emit("streamChunk", [
                "streamId": streamId,
                "chunk": chunkText,
            ])
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        var streamId: String?
        var trailingText: String?
        var cancelled = false
        var shouldEmit = false

        lock.lock()
        if let entry = entriesByTask.removeValue(forKey: task.taskIdentifier) {
            if entriesById[entry.streamId] === entry {
                entriesById.removeValue(forKey: entry.streamId)
            }
            streamId = entry.streamId
            cancelled = entry.cancelled
            if !entry.finished {
                entry.finished = true
                shouldEmit = true
                if !cancelled && error == nil && !entry.carry.isEmpty {
                    trailingText = entry.encodeBase64
                        ? Data(entry.carry).base64EncodedString()
                        : String(decoding: entry.carry, as: UTF8.self)
                    entry.carry.removeAll()
                }
            }
        }
        lock.unlock()

        guard shouldEmit, let streamId else { return }

        if let trailingText {
            emit("streamChunk", [
                "streamId": streamId,
                "chunk": trailingText,
            ])
        }

        if cancelled {
            emit("streamDone", ["streamId": streamId])
            return
        }

        if let error {
            let nsErr = error as NSError
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
                emit("streamDone", ["streamId": streamId])
            } else {
                let desc = String(nsErr.localizedDescription.prefix(160))
                emit("streamError", [
                    "streamId": streamId,
                    "message": "Transport error (\(nsErr.domain) \(nsErr.code)): \(desc)",
                ])
            }
        } else {
            emit("streamDone", ["streamId": streamId])
        }
    }
}

@objc(UnboundBridgePlugin)
public class UnboundBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "UnboundBridgePlugin"
    public let jsName = "UnboundBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "exportCopy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startStream", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "abortStream", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultCopy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultDelete", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vaultListKeys", returnType: CAPPluginReturnPromise),
    ]

    private let keychainService = "app.unbound.story.vault"
    private let vaultRefPrefix = "__UB_VAULT_REF__"
    private let vaultRefSuffix = "__"
    private var exportCoordinator: ExportPickerCoordinator?
    private lazy var streamManager = StreamSessionManager { [weak self] eventName, data in
        self?.notifyListeners(eventName, data: data)
    }

    private func normalizeOrigin(_ urlOrOrigin: String?) -> String? {
        guard let raw = urlOrOrigin?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty,
              let url = URL(string: raw) else {
            return nil
        }
        return normalizeOrigin(url)
    }

    private func normalizeOrigin(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = url.host?.lowercased(),
              !host.isEmpty else {
            return nil
        }
        if let port = url.port {
            let isDefault = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
            return isDefault ? "\(scheme)://\(host)" : "\(scheme)://\(host):\(port)"
        }
        return "\(scheme)://\(host)"
    }

    private func encodeVaultRecord(value: String, allowedOrigin: String?) -> String {
        var obj: [String: Any] = ["v": 1, "s": value]
        if let norm = normalizeOrigin(allowedOrigin) {
            obj["o"] = norm
        } else {
            obj["o"] = NSNull()
        }
        guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
              let str = String(data: data, encoding: .utf8) else {
            return value
        }
        return str
    }

    private func decodeVaultRecord(_ raw: String) -> (value: String, allowedOrigin: String?) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("{"), trimmed.hasSuffix("}"),
           let data = trimmed.data(using: .utf8),
           let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
           (obj["v"] as? Int) == 1,
           let secret = obj["s"] as? String {
            let origin = normalizeOrigin(obj["o"] as? String)
            return (secret, origin)
        }
        return (raw, nil)
    }

    private func readRawSecret(key: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data {
            return String(decoding: data, as: UTF8.self)
        }
        return nil
    }

    private func writeRawSecret(key: String, raw: String) -> OSStatus {
        let data = Data(raw.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
        ]
        let update = [kSecValueData as String: data] as CFDictionary
        let updateStatus = SecItemUpdate(query as CFDictionary, update)
        if updateStatus == errSecSuccess {
            return errSecSuccess
        }
        guard updateStatus == errSecItemNotFound else {
            return updateStatus
        }
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(addQuery as CFDictionary, nil)
    }

    private func isAuthHeaderName(_ name: String) -> Bool {
        let lower = name.lowercased()
        return lower == "authorization" || lower == "x-goog-api-key" || lower == "x-api-key"
    }

    private func resolveHeaderVaultRefs(headerName: String, headerValue: String, targetUrl: URL) -> Result<String, String> {
        guard isAuthHeaderName(headerName), headerValue.contains(vaultRefPrefix) else {
            return .success(headerValue)
        }
        guard let regex = try? NSRegularExpression(pattern: "__UB_VAULT_REF__([A-Za-z0-9_.:-]+)__") else {
            return .success(headerValue)
        }
        let targetOrigin = normalizeOrigin(targetUrl)
        let nsStr = headerValue as NSString
        let matches = regex.matches(in: headerValue, range: NSRange(location: 0, length: nsStr.length))
        var result = headerValue
        for match in matches.reversed() {
            let slot = nsStr.substring(with: match.range(at: 1))
            guard let raw = readRawSecret(key: slot) else {
                return .failure("Blocked: unknown credential reference")
            }
            let record = decodeVaultRecord(raw)
            if let allowed = record.allowedOrigin, !allowed.isEmpty, allowed != targetOrigin {
                return .failure("Blocked: credential origin mismatch")
            }
            if let swiftRange = Range(match.range, in: result) {
                result.replaceSubrange(swiftRange, with: record.value)
            }
        }
        return .success(result)
    }

    deinit {
        streamManager.invalidateAll()
    }

    @objc func exportCopy(_ call: CAPPluginCall) {
        guard let token = call.getString("token"), token.count == 32,
              token.allSatisfy({ $0.isHexDigit && $0.isASCII }),
              let name = call.getString("name"), !name.isEmpty,
              name != ".", name != "..",
              !name.contains("/"), !name.contains("\\"), !name.contains(":"), !name.contains("\0"),
              let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            call.reject("Invalid export")
            return
        }
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                let coordinator = self.exportCoordinator ?? ExportPickerCoordinator()
                self.exportCoordinator = coordinator
                guard !coordinator.isBusy,
                      let presenter = self.bridge?.viewController,
                      presenter.view.window != nil,
                      presenter.presentedViewController == nil else {
                    call.reject("Document picker unavailable")
                    return
                }
                let folder = cache.appendingPathComponent(UUID().uuidString, isDirectory: true)
                let output = folder.appendingPathComponent(name)
                do {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
                    try FileManager.default.moveItem(
                        at: cache.appendingPathComponent("unbound-export-" + token),
                        to: output
                    )
                    coordinator.present(from: presenter, fileURL: output, folder: folder, call: call)
                } catch {
                    try? FileManager.default.removeItem(at: folder)
                    call.reject("Cannot prepare export")
                }
            }
        }
    }

    @objc func startStream(_ call: CAPPluginCall) {
        guard let streamId = call.getString("streamId"), !streamId.isEmpty else {
            call.reject("Missing streamId")
            return
        }
        guard let urlString = call.getString("url"), let url = URL(string: urlString),
              let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              url.host != nil, url.user == nil, url.password == nil else {
            call.reject("Invalid url")
            return
        }

        let method = (call.getString("method") ?? "GET").uppercased()
        let headers = call.getObject("headers") ?? [:]
        let body = call.getString("body")
        let requestBase64 = (call.getString("requestEncoding") ?? "utf8").lowercased() == "base64"
        let encodeBase64 = (call.getString("responseEncoding") ?? "utf8").lowercased() == "base64"
        let timeoutMs = call.getDouble("timeoutMs") ?? 300_000

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = max(5.0, timeoutMs / 1000.0)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.httpShouldHandleCookies = false

        var hasAcceptEncoding = false
        for (key, value) in headers {
            if let str = value as? String {
                if key.caseInsensitiveCompare("Accept-Encoding") == .orderedSame {
                    hasAcceptEncoding = true
                }
                switch resolveHeaderVaultRefs(headerName: key, headerValue: str, targetUrl: url) {
                case .success(let resolved):
                    request.setValue(resolved, forHTTPHeaderField: key)
                case .failure(let message):
                    call.reject(message)
                    return
                }
            }
        }
        if !hasAcceptEncoding {
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        }
        if let body, method != "GET", method != "HEAD" {
            if requestBase64 {
                guard let decoded = Data(base64Encoded: body, options: .ignoreUnknownCharacters) else {
                    call.reject("Invalid base64 request body")
                    return
                }
                request.httpBody = decoded
            } else {
                request.httpBody = Data(body.utf8)
            }
        }

        if streamManager.start(streamId: streamId, request: request, encodeBase64: encodeBase64) {
            call.resolve(["streamId": streamId])
        } else {
            call.reject("Duplicate stream")
        }
    }

    @objc func abortStream(_ call: CAPPluginCall) {
        if let streamId = call.getString("streamId"), !streamId.isEmpty {
            streamManager.cancel(streamId: streamId)
        }
        call.resolve()
    }

    @objc func vaultInfo(_ call: CAPPluginCall) {
        // GenericPassword Keychain items are device-encrypted by iOS Data Protection
        // (AfterFirstUnlockThisDeviceOnly), not direct Secure Enclave signing keys.
        call.resolve([
            "backend": "ios-keychain",
            "hardwareBacked": false,
        ])
    }

    @objc func vaultSet(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty,
              let value = call.getString("value") else {
            call.reject("Missing key or value")
            return
        }
        let allowedOrigin = call.getString("allowedOrigin")
        let status = writeRawSecret(key: key, raw: encodeVaultRecord(value: value, allowedOrigin: allowedOrigin))
        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject("Keychain write failed: \(status)")
        }
    }

    @objc func vaultCopy(_ call: CAPPluginCall) {
        guard let fromKey = call.getString("fromKey"), !fromKey.isEmpty,
              let toKey = call.getString("toKey"), !toKey.isEmpty else {
            call.reject("Missing fromKey or toKey")
            return
        }
        guard let raw = readRawSecret(key: fromKey) else {
            call.resolve(["copied": false])
            return
        }
        let record = decodeVaultRecord(raw)
        let reqOrigin = normalizeOrigin(call.getString("allowedOrigin"))
        let effectiveOrigin: String?
        if let existingOrigin = record.allowedOrigin, !existingOrigin.isEmpty {
            if let req = reqOrigin, req != existingOrigin {
                call.reject("Blocked: cannot rebind credential origin")
                return
            }
            effectiveOrigin = existingOrigin
        } else {
            effectiveOrigin = reqOrigin
        }
        let status = writeRawSecret(key: toKey, raw: encodeVaultRecord(value: record.value, allowedOrigin: effectiveOrigin))
        if status == errSecSuccess {
            call.resolve(["copied": true])
        } else {
            call.reject("Keychain copy failed: \(status)")
        }
    }

    @objc func vaultGet(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty else {
            call.reject("Missing key")
            return
        }
        // Verify entry exists in Keychain; NEVER return plaintext to JS!
        if readRawSecret(key: key) != nil {
            call.resolve(["value": "\(vaultRefPrefix)\(key)\(vaultRefSuffix)"])
        } else {
            call.resolve(["value": NSNull()])
        }
    }

    @objc func vaultDelete(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty else {
            call.reject("Missing key")
            return
        }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: key,
        ]

        let status = SecItemDelete(query as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            call.resolve()
        } else {
            call.reject("Keychain delete failed: \(status)")
        }
    }

    @objc func vaultListKeys(_ call: CAPPluginCall) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitAll,
        ]

        var items: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &items)
        if status == errSecItemNotFound {
            call.resolve(["keys": []])
            return
        }
        guard status == errSecSuccess, let records = items as? [[String: Any]] else {
            call.reject("Keychain list failed: \(status)")
            return
        }
        let keys = records.compactMap { $0[kSecAttrAccount as String] as? String }.sorted()
        call.resolve(["keys": keys])
    }
}
