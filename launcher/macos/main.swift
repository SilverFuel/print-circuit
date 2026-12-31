import AppKit

// Stay in the Dock while the local board is open. A second click reopens the
// browser instead of starting another monitor. macOS owns the Dock icon.
final class Launcher: NSObject, NSApplicationDelegate {
    private let testing = CommandLine.arguments.contains("--self-test")
    private let address = URL(string: "http://127.0.0.1:49731/")!
    private let server = Process()
    private let input = Pipe()
    private let output = Pipe()
    private var ready = false
    private var closing = false
    private let serverExited = DispatchSemaphore(value: 0)

    func applicationDidFinishLaunching(_ notification: Notification) {
        let bar = NSMenu()
        let menu = NSMenu()
        let item = NSMenuItem()
        bar.addItem(item)
        item.submenu = menu
        menu.addItem(withTitle: "Open Dashboard", action: #selector(showBoard), keyEquivalent: "o").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Print Circuit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        NSApp.mainMenu = bar

        let contents = Bundle.main.bundleURL.appendingPathComponent("Contents")
        let folder = contents.appendingPathComponent("Resources/app")
        let files = FileManager.default
        // Self-tests use a nonexistent Studio profile and never start discovery.
        let home = testing ? files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                           : files.homeDirectoryForCurrentUser
        let data = home.appendingPathComponent("Library/Application Support/Print Circuit")
        server.executableURL = contents.appendingPathComponent("MacOS/node")
        server.currentDirectoryURL = folder
        var arguments = ["server.mjs", "--browser", "--parent-pipe"]
        if !testing {
            arguments.append("--private-host")
            if !CommandLine.arguments.contains("--library-only") { arguments.append("--monitor") }
        }
        server.arguments = arguments
        server.environment = ["HOME": home.path, "PRINT_CIRCUIT_DATA": data.path, "PATH": "/usr/bin:/bin",
                              "TMPDIR": files.temporaryDirectory.path]
        server.standardInput = input
        server.standardOutput = output
        server.terminationHandler = { process in
            self.serverExited.signal()
            DispatchQueue.main.async {
                if self.closing { return }
                if process.terminationStatus == 0 && self.ready {
                    NSApp.terminate(nil)
                } else {
                    self.fail("Close any other copies of Print Circuit and try again. The dashboard needs local port 49731.")
                }
            }
        }
        do {
            try server.run()
        } catch {
            fail("The built-in runtime could not start. Download Print Circuit again and open the entire app.")
            return
        }

        DispatchQueue.global().async {
            // Only open the browser after our own child has bound the port.
            let response = self.output.fileHandleForReading.readData(ofLength: 6)
            guard response == Data("READY\n".utf8) else { return }
            DispatchQueue.main.async {
                guard !self.closing && self.server.isRunning else { return }
                self.ready = true
                if self.testing {
                    FileHandle.standardOutput.write(response)
                    DispatchQueue.global().async {
                        _ = readLine()
                        DispatchQueue.main.async { NSApp.terminate(nil) }
                    }
                } else {
                    self.showBoard()
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
            if !self.ready && !self.closing { self.fail("The dashboard took too long to start. Please reopen Print Circuit.") }
        }
    }

    @objc func showBoard() {
        if ready && !closing && !testing && !NSWorkspace.shared.open(address) {
            let alert = NSAlert()
            alert.messageText = "Open your browser"
            alert.informativeText = "Enter \(address.absoluteString) to see your printers."
            alert.runModal()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showBoard()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        let normal = ready && !closing
        closing = true
        guard server.isRunning else { return }
        if normal {
            try? input.fileHandleForWriting.write(contentsOf: Data("quit\n".utf8))
        }
        try? input.fileHandleForWriting.close()
        // This signal comes directly from the child termination handler.
        // The main queue may already be draining its final Quit event.
        if normal && serverExited.wait(timeout: .now() + 14) == .success { return }
        if server.isRunning { server.terminate() }
    }

    private func fail(_ message: String) {
        closing = true
        if testing {
            FileHandle.standardError.write(Data((message + "\n").utf8))
            exit(1)
        }
        let alert = NSAlert()
        alert.messageText = "Print Circuit couldn’t start"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
let launcher = Launcher()
app.delegate = launcher
app.setActivationPolicy(CommandLine.arguments.contains("--self-test") ? .accessory : .regular)
app.run()
