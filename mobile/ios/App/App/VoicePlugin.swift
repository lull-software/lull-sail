import AVFoundation
import Capacitor
import Speech
import UIKit

/// Hears one press of the button and reads an answer out. Speech becomes text on this phone, with
/// the recognizer iOS runs on the device. Where there is none, the sound goes to the user's own PC.
/// It never goes to a recognizer in the cloud.
@objc(VoicePlugin)
class VoicePlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate {
    let identifier = "VoicePlugin"
    let jsName = "SailVoice"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(microphone(_:))),
        CAPPluginMethod(#selector(askMicrophone(_:))),
        CAPPluginMethod(#selector(openSettings(_:))),
        CAPPluginMethod(#selector(start(_:))),
        CAPPluginMethod(#selector(stop(_:))),
        CAPPluginMethod(#selector(drop(_:))),
        CAPPluginMethod(#selector(speak(_:))),
        CAPPluginMethod(#selector(hush(_:))),
        CAPPluginMethod(#selector(awake(_:)))
    ]

    private let audio = AVAudioSession.sharedInstance()
    private var press: Press?
    /// The on-device recognizer failed on this phone, so the PC writes down the rest.
    private var recognizerFails = false
    private let synthesizer = AVSpeechSynthesizer()
    private var speaking: (call: CAPPluginCall, utterance: AVSpeechUtterance)?

    override func load() {
        synthesizer.delegate = self
        // The microphone is never open while the app is not on screen.
        NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in
            self?.letGo()
            self?.hushNow()
        }
    }

    // ---- permission ----

    private var state: String {
        switch audio.recordPermission {
        case .granted: return "granted"
        case .denied: return "denied"
        default: return "prompt"
        }
    }

    @objc func microphone(_ call: CAPPluginCall) {
        call.resolve(["state": state])
    }

    @objc func askMicrophone(_ call: CAPPluginCall) {
        audio.requestRecordPermission { granted in
            DispatchQueue.main.async {
                // Only a phone that writes down speech itself needs the second permission.
                guard granted, Self.recognizer("en-US") != nil, SFSpeechRecognizer.authorizationStatus() == .notDetermined
                else { return call.resolve(["state": self.state]) }
                SFSpeechRecognizer.requestAuthorization { _ in call.resolve(["state": self.state]) }
            }
        }
    }

    /// Keeps the screen on while the app shows, for a workout.
    @objc func awake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    // ---- the button ----

    /// Nil when this phone cannot write down that language by itself.
    private static func recognizer(_ lang: String) -> SFSpeechRecognizer? {
        guard let found = SFSpeechRecognizer(locale: Locale(identifier: lang)), found.supportsOnDeviceRecognition
        else { return nil }
        return found
    }

    @objc func start(_ call: CAPPluginCall) {
        let lang = call.getString("lang") ?? "en-US"
        DispatchQueue.main.async {
            guard self.state == "granted" else { return call.reject("Sail may not use the microphone.", "no_microphone") }
            self.letGo()
            self.hushNow()
            let allowed = SFSpeechRecognizer.authorizationStatus() == .authorized
            let recognizer = allowed && !self.recognizerFails ? Self.recognizer(lang) : nil
            do {
                try self.audio.setCategory(.record, mode: .measurement)
                try self.audio.setActive(true)
                self.press = try Press(recognizer: recognizer) { [weak self] text in
                    self?.notifyListeners("heard", data: ["text": text])
                }
                call.resolve(["by": recognizer == nil ? "pc" : "phone"])
            } catch {
                self.letGo()
                call.reject("The microphone did not open.", "microphone_failed")
            }
        }
    }

    /// Closes the microphone. Answers with the text, or with the sound for the PC.
    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let was = self.press else { return call.resolve(["text": ""]) }
            self.press = nil
            was.finish { heard in
                self.release()
                switch heard {
                case .text(let text): call.resolve(["text": text])
                case .sound(let data): call.resolve(["audio": data.base64EncodedString()])
                case .failed:
                    self.recognizerFails = true
                    call.reject("Say that again.", "recognizer_failed")
                }
            }
        }
    }

    /// Closes the microphone and drops what it heard.
    @objc func drop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.letGo()
            call.resolve()
        }
    }

    private func letGo() {
        guard let was = press else { return }
        press = nil
        was.drop()
        release()
    }

    private func release() {
        guard press == nil, speaking == nil else { return }
        try? audio.setActive(false, options: .notifyOthersOnDeactivation)
    }

    // ---- the phone's own voice ----

    /// Answers when it is done or stopped. Every voice of iOS runs on the phone.
    @objc func speak(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let lang = call.getString("lang") ?? "en-US"
        DispatchQueue.main.async {
            self.hushNow()
            guard let voice = AVSpeechSynthesisVoice(language: lang) else {
                return call.reject("This phone has no voice for that language.", "no_voice")
            }
            let utterance = AVSpeechUtterance(string: text)
            utterance.voice = voice
            try? self.audio.setCategory(.playback, mode: .spokenAudio, options: .duckOthers)
            try? self.audio.setActive(true)
            self.speaking = (call, utterance)
            self.synthesizer.speak(utterance)
        }
    }

    @objc func hush(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.hushNow()
            call.resolve()
        }
    }

    private func hushNow() {
        guard let was = speaking else { return }
        speaking = nil
        synthesizer.stopSpeaking(at: .immediate)
        was.call.resolve()
        release()
    }

    private func ended(_ utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard let was = self.speaking, was.utterance === utterance else { return }
            self.speaking = nil
            was.call.resolve()
            self.release()
        }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        ended(utterance)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        ended(utterance)
    }
}

/// The microphone while the button is held.
private final class Press {
    enum Heard {
        case text(String)
        case sound(Data)
        case failed
    }
    struct NoSound: Error {}

    private static let maxBytes = 60 * 16_000 * 2
    /// How long the recognizer may take for the last words.
    private static let lastWords = 3.0

    private let engine = AVAudioEngine()
    private let lock = NSLock()
    private var sound = Data()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var text = ""
    private var ended = false
    private var failed = false
    private var waiting: ((Heard) -> Void)?

    init(recognizer: SFSpeechRecognizer?, onText: @escaping (String) -> Void) throws {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw NoSound() }
        if let recognizer {
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.requiresOnDeviceRecognition = true
            request.shouldReportPartialResults = true
            request.addsPunctuation = true
            self.request = request
            input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in request.append(buffer) }
            task = recognizer.recognitionTask(with: request) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self, !self.ended else { return }
                    // The last result can come empty after words that were heard, so those stay.
                    if let words = result?.bestTranscription.formattedString, !words.isEmpty {
                        self.text = words
                        onText(self.text)
                    }
                    if error != nil || result?.isFinal == true {
                        self.ended = true
                        self.failed = error != nil && self.text.isEmpty
                        self.tell()
                    }
                }
            }
        } else {
            guard
                let wanted = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true),
                let converter = AVAudioConverter(from: format, to: wanted)
            else { throw NoSound() }
            input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
                self?.keep(buffer, converter, wanted)
            }
        }
        engine.prepare()
        try engine.start()
    }

    private func keep(_ buffer: AVAudioPCMBuffer, _ converter: AVAudioConverter, _ wanted: AVAudioFormat) {
        let frames = AVAudioFrameCount(Double(buffer.frameLength) * wanted.sampleRate / buffer.format.sampleRate) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: wanted, frameCapacity: frames) else { return }
        var given = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : buffer
        }
        guard let samples = out.int16ChannelData?[0] else { return }
        lock.lock()
        defer { lock.unlock() }
        let room = Self.maxBytes - sound.count
        sound.append(Data(bytes: samples, count: Int(out.frameLength) * 2).prefix(max(0, room)))
    }

    private func closeMicrophone() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }

    func finish(_ done: @escaping (Heard) -> Void) {
        closeMicrophone()
        guard let request else {
            lock.lock()
            defer { lock.unlock() }
            return done(.sound(sound))
        }
        waiting = done
        if ended { return tell() }
        request.endAudio()
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.lastWords) {
            self.ended = true
            self.task?.cancel()
            self.tell()
        }
    }

    private func tell() {
        guard let done = waiting else { return }
        waiting = nil
        done(failed ? .failed : .text(text))
    }

    func drop() {
        ended = true
        closeMicrophone()
        task?.cancel()
    }
}
