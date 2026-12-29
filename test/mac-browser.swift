// Run against the packaged app's isolated first-run server. No browser profile or window.
import AppKit
import WebKit

let address = URL(string: "http://127.0.0.1:49731/")!
let steps = [
    ("first-run screen", "document.title === 'Print Circuit' && firstRun() && click('#fleet [data-do=preview]')"),
    ("11 sample printers", "document.querySelectorAll('#fleet .card').length === 11 && click('[data-do=real]')"),
    ("return to setup", "firstRun() && click('#fleet [data-do=recheck]')"),
    ("missing printers notice", "document.querySelector('#toast:not([hidden])')?.textContent.includes('No saved printers')")
]

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data("Mac WebKit check failed: \(reason)\n".utf8))
    exit(1)
}

@MainActor
final class Check: NSObject, WKNavigationDelegate {
    var step = 0

    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
        guard web.url == address else { fail("Unexpected page") }
        poll(web)
    }

    func poll(_ web: WKWebView) {
        let (name, condition) = steps[step]
        let script = """
        (() => {
          const firstRun = () => document.querySelector('#fleet h2')?.textContent === 'Connect your first printer';
          const click = selector => {
            const button = document.querySelector(selector);
            if (!button || button.disabled) return false;
            button.click();
            return true;
          };
          return Boolean(\(condition));
        })()
        """
        web.evaluateJavaScript(script) { result, error in
            if let error = error { fail("\(name), WebKit error \((error as NSError).code)") }
            if result as? Bool == true {
                print("WebKit passed \(name)")
                self.step += 1
                if self.step == steps.count { exit(0) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.poll(web) }
        }
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    let check = Check()
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800), configuration: config)
    web.navigationDelegate = check
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) { fail("Timed out waiting for \(steps[check.step].0)") }
    web.load(URLRequest(url: address))
    withExtendedLifetime((web, check)) { app.run() }
    fail("WebKit stopped before the last check")
}
