import XCTest

/// The app in the simulator against scripts/fake-pc.ts, which runs the real phone link. The code to
/// pair with comes in as SAIL_CODE.
final class SailUITests: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
    }

    func testPairAskAndLoseThePc() throws {
        let code = try XCTUnwrap(ProcessInfo.processInfo.environment["SAIL_CODE"])
        app.launch()
        // The first start on a fresh simulator took 8 to over 60 seconds on the Macs of GitHub.
        see("Pair with your PC", 180)
        shot("pair-start")

        tap("Type it")
        type("127.0.0.1", into: 0)
        type(String(code.dropLast()) + (code.hasSuffix("0") ? "1" : "0") + "\n", into: 1)
        see("That code is wrong.")
        shot("pair-wrong")
        clear(1)
        type(code + "\n", into: 1)
        see("What can I do for you?")
        shot("talk-ready")

        tap("Type")
        app.webViews.textFields.element(boundBy: 0).tap()
        shot("talk-typing")
        tap("Talk")

        ask("What is the time in Tokyo?")
        see("This made-up answer comes from the demo daemon")
        shot("talk-answer")

        ask("ask me")
        see("Use create_event from calendar")
        shot("talk-question")
        tap("Yes")
        gone("Use create_event from calendar")

        // The model came over from the PC and runs in the web view.
        app.webViews.buttons["Settings"].tap()
        see("Understood here", 60)
        shot("settings-model")
        app.webViews.buttons["Commands"].tap()
        see("Runs on this phone")
        shot("commands")
        tap("Start Stretch")
        see("Neck rolls")
        shot("running-reps")
        tap("Done")
        see("Reach for the sky")
        shot("running-time")
        tap("Stop")
        gone("Reach for the sky")

        app.webViews.buttons["Talk"].firstMatch.tap()
        tap("Timer")
        shot("timer-new")
        tap("5 min")
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let allow = system.alerts.buttons["Allow"]
        XCTAssert(allow.waitForExistence(timeout: 30), "never asked for notifications")
        shot("timer-asks-notifications")
        allow.tap()
        ask("set a tea timer for 8 seconds")
        see("Tea, 8 seconds, starting now")
        shot("timers")
        see("Time is up")
        shot("timer-up")
        ask("stop")
        gone("Time is up")
        // A busy simulator can take 20 seconds to leave the app, and it only notifies when away.
        ask("set an egg timer for 60 seconds")
        XCUIDevice.shared.press(.home)
        let egg = system.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Time is up'")).firstMatch
        XCTAssert(egg.waitForExistence(timeout: 90), "no notification with the app away")
        shot("timer-away")
        app.activate()
        see("Egg")
        ask("stop")
        ask("cancel all timers")
        gone("5 minutes")

        app.webViews.buttons["Hold to talk"].press(forDuration: 0.1)
        let refuse = system.alerts.buttons.element(boundBy: 0)
        XCTAssert(refuse.waitForExistence(timeout: 30), "never asked for the microphone")
        shot("talk-asks-microphone")
        refuse.tap()
        see("Sail may not use the microphone.")
        shot("talk-no-microphone")

        app.webViews.buttons["History"].tap()
        see("What is the capital of Australia?")
        shot("history")
        app.webViews.buttons["Settings"].tap()
        see("Forget this PC")
        shot("settings")
        app.webViews.buttons["Talk"].firstMatch.tap()

        // The key comes from the Keychain, so a new start needs no new code.
        app.terminate()
        app.launch()
        ready()

        ask("go away")
        see("Cannot reach", 40)
        shot("talk-away")
        ask("Time to stretch")
        see("Neck rolls")
        shot("running-away")
        tap("Stop")
        ready(60)

        ask("remove me")
        see("Your PC removed this phone", 40)
        shot("pair-removed")
        app.terminate()
        app.launch()
        see("Pair with your PC", 60)
    }

    private func element(_ text: String) -> XCUIElement {
        app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func see(_ text: String, _ seconds: Double = 40) {
        XCTAssert(element(text).waitForExistence(timeout: seconds), "never saw \(text)")
    }

    private func gone(_ text: String, _ seconds: Double = 30) {
        let left = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element(text))
        wait(for: [left], timeout: seconds)
    }

    /// Connected again, with the last answer on screen.
    private func ready(_ seconds: Double = 60) {
        see("This made-up answer comes from the demo daemon", seconds)
    }

    private func tap(_ name: String) {
        let button = app.webViews.buttons[name].firstMatch
        XCTAssert(button.waitForExistence(timeout: 30), "no button \(name)")
        button.tap()
    }

    private func type(_ text: String, into field: Int) {
        let box = app.webViews.textFields.element(boundBy: field)
        XCTAssert(box.waitForExistence(timeout: 30))
        box.tap()
        box.typeText(text)
    }

    private func clear(_ field: Int) {
        let box = app.webViews.textFields.element(boundBy: field)
        // At the end of the text, because deleting starts where the finger lands.
        box.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
        box.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 40))
    }

    private func ask(_ text: String) {
        tap("Type")
        type(text + "\n", into: 0)
        // The buttons move down with the keyboard, and a tap on the way misses them.
        XCTAssert(app.keyboards.firstMatch.waitForNonExistence(timeout: 30), "the keyboard stays")
        app.webViews.buttons["Talk"].firstMatch.tap()
    }

    private func shot(_ name: String) {
        Thread.sleep(forTimeInterval: 0.6)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
