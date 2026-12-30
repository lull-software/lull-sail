import Capacitor
import Foundation

/// The connection to the PC, for the web view: lines of JSON in and out. The phone's key stays on
/// this side, also while it pairs.
@objc(LinkPlugin)
class LinkPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "LinkPlugin"
    let jsName = "SailLink"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(saved(_:))),
        CAPPluginMethod(#selector(pair(_:))),
        CAPPluginMethod(#selector(connect(_:))),
        CAPPluginMethod(#selector(send(_:))),
        CAPPluginMethod(#selector(close(_:))),
        CAPPluginMethod(#selector(forget(_:)))
    ]

    private struct Paired: Codable, Equatable {
        var pc: String
        var port: UInt16
        var hosts: [String]
        var pin: String
        var key: String
    }

    private static let answerWithin = 8.0
    /// The first time, iOS asks whether the app may use the local network.
    private static let pairWithin = 15.0
    private static let connectWithin = 5.0

    private let queue = DispatchQueue(label: "software.lull.sail.link")
    private var pc: PcSocket?
    /// Counts the attempts, so an attempt that was overtaken does not win.
    private var attempt = 0

    private var paired: Paired? {
        KeyVault.read().flatMap { try? JSONDecoder().decode(Paired.self, from: $0) }
    }

    /// Which PC this phone is paired with, without the key.
    @objc func saved(_ call: CAPPluginCall) {
        queue.async { call.resolve(self.paired.map { ["pc": $0.pc] } ?? [:]) }
    }

    @objc func pair(_ call: CAPPluginCall) {
        let hosts = call.getArray("hosts", String.self) ?? []
        let port = UInt16(clamping: call.getInt("port") ?? 0)
        let pin = call.getString("pin") ?? ""
        let params = ["code": call.getString("secret") ?? "", "name": UIDevice.current.name]
        queue.async {
            self.open(call, hosts: hosts, port: port, pin: pin, within: Self.pairWithin, method: "pair", params: params, key: nil)
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        queue.async {
            guard let to = self.paired else { return call.reject("This phone is not paired.", "not_paired") }
            self.open(
                call, hosts: to.hosts, port: to.port, pin: to.pin, within: Self.connectWithin,
                method: "hello", params: ["key": to.key], key: to.key
            )
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        let line = call.getString("line") ?? ""
        queue.async {
            guard let to = self.pc else { return call.reject("The PC is not reachable.", "unreachable") }
            to.write(line) { sent in
                if sent { call.resolve() } else { call.reject("The PC is not reachable.", "unreachable") }
            }
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        queue.async {
            self.hangUp()
            call.resolve()
        }
    }

    /// Forgets the PC and the key.
    @objc func forget(_ call: CAPPluginCall) {
        queue.async {
            self.hangUp()
            KeyVault.forget()
            call.resolve()
        }
    }

    private func hangUp() {
        attempt += 1
        pc?.close()
        pc = nil
    }

    // swiftlint:disable:next function_parameter_count
    private func open(
        _ call: CAPPluginCall, hosts: [String], port: UInt16, pin: String, within seconds: Double,
        method: String, params: [String: String], key: String?
    ) {
        hangUp()
        let mine = attempt
        PcSocket.open(hosts: hosts, port: port, pin: pin, within: seconds, queue: queue) { result in
            switch result {
            case .failure(.wrongPc): call.reject("Another computer answered.", "wrong_pc")
            case .failure(.unreachable): call.reject("The PC is not reachable.", "unreachable")
            case .success(let socket):
                guard mine == self.attempt else {
                    socket.close()
                    return call.reject("The PC is not reachable.", "unreachable")
                }
                self.greet(call, socket, method: method, params: params, key: key)
            }
        }
    }

    private func greet(_ call: CAPPluginCall, _ socket: PcSocket, method: String, params: [String: String], key: String?) {
        let mine = attempt
        var answered = false
        func fail(_ message: String, _ code: String) {
            if answered { return }
            answered = true
            socket.close()
            call.reject(message, code)
        }
        socket.start(
            onLine: { line in
                let said = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any]
                if let error = said?["error"] as? [String: Any] {
                    return fail(error["message"] as? String ?? "", error["code"] as? String ?? "failed")
                }
                guard
                    !answered, mine == self.attempt,
                    let hello = said?["result"] as? [String: Any],
                    let name = hello["pc"] as? String,
                    let port = hello["port"] as? Int,
                    let hosts = hello["hosts"] as? [String],
                    let key = key ?? hello["key"] as? String
                else { return fail("The PC said something else.", "failed") }
                // The PC tells where it is now. The address that worked stays, for one the PC does not know.
                let all = [socket.host] + hosts.filter { $0 != socket.host }
                let next = Paired(pc: name, port: UInt16(clamping: port), hosts: all, pin: socket.fingerprint, key: key)
                if next != self.paired {
                    guard let data = try? JSONEncoder().encode(next), KeyVault.save(data) else {
                        return fail("This phone could not keep the key.", "failed")
                    }
                }
                answered = true
                self.pc = socket
                socket.listen(
                    onLine: { [weak self] in self?.notifyListeners("line", data: ["line": $0]) },
                    onEnd: { [weak self] in
                        guard let self, self.pc === socket else { return }
                        self.pc = nil
                        self.notifyListeners("closed", data: [:])
                    }
                )
                call.resolve(["pc": name])
            },
            onEnd: { fail("The PC is not reachable.", "unreachable") }
        )
        let request: [String: Any] = ["id": 0, "method": method, "params": params]
        let line = (try? JSONSerialization.data(withJSONObject: request)).map { String(decoding: $0, as: UTF8.self) }
        socket.write(line ?? "") { _ in }
        queue.asyncAfter(deadline: .now() + Self.answerWithin) { fail("The PC does not answer.", "unreachable") }
    }
}
