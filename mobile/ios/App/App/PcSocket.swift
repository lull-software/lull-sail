import CryptoKit
import Foundation
import Network
import Security

/// A TLS 1.3 connection to the PC, which must show the key the pairing code named. Its certificate
/// is self-signed, so that key is all there is to check, and nothing is sent before it was.
final class PcSocket {
    enum Problem: Error {
        case unreachable
        case wrongPc
    }

    private static let maxLine = 8 * 1024 * 1024
    /// What stands before a P-256 key in SubjectPublicKeyInfo, which the fingerprint covers.
    private static let p256Header = Data([
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
        0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00
    ])

    let host: String
    var fingerprint: String { check.fingerprint }
    private let connection: NWConnection
    private let queue: DispatchQueue
    private var buffer = Data()
    private let check = Check()
    private var onLine: (String) -> Void = { _ in }
    private var onEnd: () -> Void = {}

    /// What the PC's certificate turned out to be.
    private final class Check {
        var fingerprint = ""
        var isWrongPc = false
    }

    private init(host: String, port: UInt16, pin: String, queue: DispatchQueue) {
        self.host = host
        self.queue = queue
        let tls = NWProtocolTLS.Options()
        let check = check
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, complete in
            let found = Self.fingerprint(of: sec_trust_copy_ref(trust).takeRetainedValue())
            // 25 digits are the 100 bits of a pairing code.
            let isPc = pin.count >= 25 && found?.hasPrefix(pin) == true
            if isPc { check.fingerprint = found ?? "" } else { check.isWrongPc = true }
            complete(isPc)
        }, queue)
        let tcp = NWProtocolTCP.Options()
        tcp.enableKeepalive = true
        tcp.noDelay = true
        // It copies the options, so they are complete before this.
        connection = NWConnection(
            host: NWEndpoint.Host(host),
            port: NWEndpoint.Port(rawValue: port) ?? 1,
            using: NWParameters(tls: tls, tcp: tcp)
        )
    }

    private static func fingerprint(of trust: SecTrust) -> String? {
        guard
            let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
            let leaf = chain.first,
            let key = SecCertificateCopyKey(leaf),
            let point = SecKeyCopyExternalRepresentation(key, nil) as Data?,
            point.count == 65
        else { return nil }
        return SHA256.hash(data: p256Header + point).map { String(format: "%02x", $0) }.joined()
    }

    /// Tries every address at once and keeps the first that is the PC. Answers on the queue.
    static func open(
        hosts: [String],
        port: UInt16,
        pin: String,
        within seconds: Double,
        queue: DispatchQueue,
        done: @escaping (Result<PcSocket, Problem>) -> Void
    ) {
        var tries = hosts.map { PcSocket(host: $0, port: port, pin: pin, queue: queue) }
        var problem = Problem.unreachable
        var finished = false
        func finish(_ found: PcSocket?) {
            if finished { return }
            finished = true
            for other in tries where other !== found { other.connection.cancel() }
            tries = []
            done(found.map { .success($0) } ?? .failure(problem))
        }
        func gaveUp(_ socket: PcSocket) {
            if socket.check.isWrongPc { problem = .wrongPc }
            socket.connection.cancel()
            tries.removeAll { $0 === socket }
            if tries.isEmpty { finish(nil) }
        }
        for socket in tries {
            socket.connection.stateUpdateHandler = { [weak socket] state in
                guard let socket, !finished else { return }
                switch state {
                case .ready: finish(socket)
                case .failed, .cancelled: gaveUp(socket)
                // Also the state while iOS asks the user about the local network, so only a clear no ends it.
                case .waiting(.tls), .waiting(.posix(.ECONNREFUSED)): gaveUp(socket)
                default: break
                }
            }
            socket.connection.start(queue: queue)
        }
        if tries.isEmpty { finish(nil) }
        queue.asyncAfter(deadline: .now() + seconds) { finish(nil) }
    }

    func start(onLine: @escaping (String) -> Void, onEnd: @escaping () -> Void) {
        listen(onLine: onLine, onEnd: onEnd)
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled: self?.end()
            default: break
            }
        }
        receive()
    }

    func listen(onLine: @escaping (String) -> Void, onEnd: @escaping () -> Void) {
        self.onLine = onLine
        self.onEnd = onEnd
    }

    private func end() {
        let tell = onEnd
        listen(onLine: { _ in }, onEnd: {})
        connection.cancel()
        tell()
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, over, error in
            guard let self else { return }
            if let data { self.buffer.append(data) }
            while let newline = self.buffer.firstIndex(of: 0x0a) {
                let line = String(decoding: self.buffer[self.buffer.startIndex..<newline], as: UTF8.self)
                self.buffer = Data(self.buffer[self.buffer.index(after: newline)...])
                self.onLine(line)
            }
            if over || error != nil || self.buffer.count > Self.maxLine { return self.end() }
            self.receive()
        }
    }

    func write(_ line: String, done: @escaping (Bool) -> Void) {
        connection.send(content: Data((line + "\n").utf8), completion: .contentProcessed { done($0 == nil) })
    }

    func close() {
        listen(onLine: { _ in }, onEnd: {})
        connection.cancel()
    }
}
