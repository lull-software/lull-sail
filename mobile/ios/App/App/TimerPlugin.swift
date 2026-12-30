import Capacitor
import UserNotifications

/// Rings when a timer is up, also when the app is closed by then. While the app is on screen, iOS
/// shows no notification and the app rings itself.
@objc(TimerPlugin)
class TimerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "TimerPlugin"
    let jsName = "SailTimers"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(allowed(_:))),
        CAPPluginMethod(#selector(ask(_:))),
        CAPPluginMethod(#selector(plan(_:))),
        CAPPluginMethod(#selector(hush(_:)))
    ]

    private let center = UNUserNotificationCenter.current()

    @objc func allowed(_ call: CAPPluginCall) {
        center.getNotificationSettings { settings in
            let state: String
            switch settings.authorizationStatus {
            case .notDetermined: state = "prompt"
            case .denied: state = "denied"
            default: state = "granted"
            }
            call.resolve(["state": state])
        }
    }

    @objc func ask(_ call: CAPPluginCall) {
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            call.resolve(["state": granted ? "granted" : "denied"])
        }
    }

    /// All the timers that run, in place of the ones before.
    @objc func plan(_ call: CAPPluginCall) {
        center.removeAllPendingNotificationRequests()
        for timer in call.getArray("timers", JSObject.self) ?? [] {
            guard let id = timer["id"] as? Int, let at = timer["at"] as? Double else { continue }
            let content = UNMutableNotificationContent()
            content.title = timer["title"] as? String ?? ""
            content.body = "Time is up."
            content.sound = UNNotificationSound(named: UNNotificationSoundName("ring.wav"))
            let left = max(0.1, at / 1000 - Date().timeIntervalSince1970)
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: left, repeats: false)
            center.add(UNNotificationRequest(identifier: String(id), content: content, trigger: trigger))
        }
        call.resolve()
    }

    /// Ends the ring of these timers.
    @objc func hush(_ call: CAPPluginCall) {
        let ids = call.getArray("ids", Int.self) ?? []
        center.removeDeliveredNotifications(withIdentifiers: ids.map(String.init))
        call.resolve()
    }
}
