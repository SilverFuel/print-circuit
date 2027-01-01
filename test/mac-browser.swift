// Run against the packaged app's isolated first-run server. No browser profile or window.
import AppKit
import WebKit

let address = URL(string: "http://127.0.0.1:49731/")!
let steps = [
    ("first-run screen", "document.title === 'Print Circuit' && firstRun() && click('[data-do=workshop]')"),
    ("owner library", "click('[data-page=models]')"),
    ("isolated library setup", "document.querySelector('.ml-check')?.textContent === 'Create library' && click('.ml-check')"),
    ("temporary storage check", "document.querySelector('.ml-result')?.textContent.includes('Storage check passed')"),
    ("choose synthetic part", """
        (() => {
          const field=document.querySelector('.ml-input');
          if(!field)return false;
          const files=new DataTransfer();
          files.items.add(new File(['v 0 0 0\\nv 15 0 0\\nv 0 20 0\\nf 1 2 3\\n'],'triangle.obj'));
          field.files=files.files;
          field.dispatchEvent(new Event('change',{bubbles:true}));
          return true;
        })()
        """),
    ("confirm local import", "click('.ml-form [type=submit]')"),
    ("3D preview", """
        (() => {
          const canvas=document.querySelector('.mv-window canvas');
          if (!canvas || !document.querySelector('.ml-spec')?.textContent.includes('15 × 20 × 0 mm')
            || document.querySelector('.mv-scale')?.textContent !== '100%') return false;
          const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
          return pixels.some((v,i)=>i%4===3 && v>0) && click('[data-ml=back]');
        })()
        """),
    ("library view choices", """
        document.querySelectorAll('[data-ml=layout]').length === 3
          && document.querySelector('.ml-bounds')?.textContent === '15 × 20 × 0 mm'
          && click('[data-ml=layout][data-key=list]')
        """),
    ("list identifies original", """
        document.querySelector('.ml-list .ml-extra')?.textContent.includes('triangle.obj')
          && click('[data-ml=quick-edit]')
        """),
    ("cancel quick edit", "document.querySelector('.ml-form [name=title]')?.value === 'triangle' && click('[data-ml=cancel]')"),
    ("return to list", "document.querySelector('.ml-list .ml-open') && click('[data-ml=layout][data-key=large]')"),
    ("large preview", """
        document.querySelector('.ml-view-large canvas[data-ready=true]')
          && !document.querySelector('[data-ml=repeat]')
          && click('[data-ml=layout][data-key=grid]')
        """),
    ("stored thumbnail", "document.querySelector('.ml-card canvas[data-ready=true]') && click('[data-ml=jobs]')"),
    ("private slicing queue", """
        document.querySelector('.sl-empty')?.textContent.includes('No slices yet')
          && typeof window.CircuitSliceViewer?.mount === 'function'
          && typeof window.CircuitPrintReview?.mount === 'function'
          && typeof window.CircuitProduction?.mount === 'function'
          && typeof window.CircuitProductionInsights?.mount === 'function'
          && click('[data-sl=back]')
        """),
    ("production from the library", "document.querySelector('.ml-card canvas[data-ready=true]') && click('[data-ml=production]')"),
    ("optional Workshop comparison", "document.querySelector('.pd-setup') && click('[data-pd=compare]')"),
    ("explicit production setup", """
        document.querySelectorAll('.pd-counts>div').length === 7
          && click('[data-flow=enable] [name=confirmed]')
          && click('[data-flow=enable] [type=submit]')
        """),
    ("empty production schedule", """
        document.querySelector('.pd-empty')?.textContent.includes('No runs scheduled')
          && click('[data-pd=insights]')
        """),
    ("no implied inspection", """
        document.querySelector('.pci-empty')?.textContent.includes('No confirmed runs yet')
          && click('[data-pd=back]')
        """),
    ("return to models", "document.querySelector('.ml-card canvas[data-ready=true]') && click('#modal [data-do=close]')"),
    ("private access panel", "firstRun() && click('#fleet [data-do=remote]')"),
    ("mobile access off by default", """
        document.querySelector('#privateAccess h3')?.textContent === 'Phone access is off'
          && document.querySelector('[data-private=inspect]')
          && typeof window.CircuitAccessQR?.svg === 'function'
          && click('#modal [data-do=close]')
        """),
    ("open sample", "firstRun() && click('#fleet [data-do=preview]')"),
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
