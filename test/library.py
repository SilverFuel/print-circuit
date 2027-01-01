"""Owner library browsing and maintenance in two disposable browser profiles."""
from pathlib import Path
import os
import sys

from playwright.sync_api import expect, sync_playwright
from remote import devices, access, connect, host, mobile, SITE, TIMEOUT


def shape(n):
    text = f"v 0 0 0\nv {n} 0 0\nv 0 12 0\nv 0 0 8\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n"
    return dict(name=f"Spacer {n}.obj", mimeType="application/octet-stream", buffer=text.encode())


def shot(page, name):
    if os.environ.get("PC_SHOTS"):
        page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))")
        page.screenshot(path=str(Path(os.environ["PC_SHOTS"]) / (name + ".png")), animations="disabled")


def fits(page, device):
    for width, height in [(320, 568), (375, 740), (390, 844), (481, 720), (744, 1024), (844, 390),
                          (900, 740), (1280, 900), (390, 844)]:
        page.set_viewport_size(dict(width=width, height=height))
        errors = page.locator(".ml, .ml-grid, .ml-card, .ml-tools, .ml-buckets, .ml-branches").evaluate_all(
            """nodes=>nodes.filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>[n.className,n.scrollWidth,n.clientWidth])""")
        assert not errors, (width, device, errors)
        small = page.locator(".ml button:visible").evaluate_all("""nodes=>nodes.filter(n=>
            n.offsetHeight<44 || n.offsetWidth<44).map(n=>[n.dataset.ml,n.offsetWidth,n.offsetHeight])""")
        assert not small, (width, device, small)
        if width in (320, 390, 1280):
            shot(page, device + "-" + str(width))


def check(browser, phone_browser, origin, proxy):
    errors, calls = [], []
    control_page = browser.new_page(reduced_motion="reduce")
    board = browser.new_page(viewport=dict(width=1320, height=900), reduced_motion="reduce")
    context = mobile(phone_browser, proxy)
    phone = context.new_page()

    def record(request):
        if not request.url.startswith((origin + "/", SITE + "/", "data:", "blob:" + SITE, "blob:" + origin)):
            errors.append("Unexpected external request")
        if "/api/models/" in request.url:
            calls.append(request.url.rsplit("/", 1)[1])
            assert "?" not in request.url

    for page in (control_page, board, phone):
        page.set_default_timeout(TIMEOUT)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", record)

    control = access(control_page, origin)
    connect(control_page, control, phone)
    board.goto(origin)
    board.locator("[data-do=workshop]").click()
    board.locator("[data-page=models]").click()
    board.locator(".ml-input").set_input_files([shape(18), shape(25), shape(31)])
    board.locator("[name=folder]").fill("Shop / Bench / Small")
    submit = lambda page: page.locator(".ml-form button[type=submit]").click()
    submit(board)
    expect(board.locator(".ml-form-wrap")).to_contain_text("3 of 3 imported")
    board.locator("[data-ml=back]").click()
    expect(phone.locator(".ml-card")).to_have_count(4, timeout=TIMEOUT)
    board.locator("[data-ml=layout][data-key=list]").click()
    board.locator(".ml-search input").fill("Spacer 25")
    expect(board.locator(".ml-card")).to_have_count(1)
    board.locator("[data-ml=quick-edit]").click()
    title = "Gauge for a long name with matching versions " + "X" * 58 + " · Suffix 25"
    board.locator("[name=title]").fill(title)
    board.locator("[name=category]").fill("Fixtures")
    board.locator("[name=tags]").fill("Clearance, Keep, <i>inert</i>")
    submit(board)
    expect(board.locator(".ml-list .ml-open")).to_contain_text(title)
    expect(board.locator(".ml-search input")).to_have_value("Spacer 25")
    expect(board.locator(".ml-extra")).to_contain_text("Spacer 25.obj")
    board.locator("[data-ml=quick-edit]").click()
    board.locator("[name=title]").fill("Cancel this change")
    board.locator("[data-ml=cancel]").click()
    expect(board.locator(".ml-list .ml-open")).to_contain_text(title)
    board.locator(".ml-search input").clear()
    expect(phone.locator(".ml-open").filter(has_text=title)).to_have_count(1, timeout=TIMEOUT)

    for page, device in [(board, "desktop"), (phone, "phone")]:
        expect(page.locator(".ml-layouts button")).to_have_text(["Grid", "List", "Large"])
        expect(page.locator(".ml-open canvas[data-ready=true]")).to_have_count(4)
        for view in ("grid", "list", "large"):
            page.locator(f"[data-ml=layout][data-key={view}]").click()
            expect(page.locator(".ml-layouts [aria-pressed=true]")).to_have_attribute("data-key", view)
            expect(page.locator(".ml-card canvas[data-ready=true]")).to_have_count(4)
            row = page.locator(".ml-card").filter(has_text=title)
            expect(row.locator(".ml-bounds")).to_have_text("25 × 12 × 8 mm")
            expect(row.locator("i")).to_have_count(0)
            if view != "grid":
                expect(row.locator(".ml-extra")).to_contain_text("Fixtures")
                expect(row.locator(".ml-caption b")).to_contain_text("Suffix 25")
            fits(page, device + "-" + view)
        page.locator("[data-ml=layout][data-key=grid]").click()
        page.locator("[data-ml=folders]").click()
        expect(page.locator(".ml-branches [data-key=Shop] b")).to_have_text("3")
        page.locator(".ml-branches [data-key=Shop]").click()
        page.locator('.ml-branches [data-key="Shop/Bench"]').click()
        expect(page.locator(".ml-open")).to_have_count(3)
        expect(page.locator(".ml-crumbs [aria-current]")).to_have_text("Bench")
        page.locator("[data-ml=filters]").click()
        page.locator("[data-choice=show]").select_option("untagged")
        if page == phone:
            page.locator("[data-ml=done]").click()
        expect(page.locator(".ml-open")).to_have_count(2)
        page.locator("[data-ml=chip][data-key=show]").click()
        expect(page.locator(".ml-open")).to_have_count(3)
        page.locator(".ml-crumbs button").first.click()
        expect(page.locator(".ml-open")).to_have_count(4)
        page.locator("[data-ml=folders]").click()
    # One transaction, with a preview of the exact rows and an explicit
    # choice of labels to remove. Tags and names remain literal text.
    phone.locator("[data-ml=select]").tap()
    phone.locator("[data-ml=select-page]").tap()
    phone.locator("[data-ml=organize]").tap()
    phone.locator(".ml-review-selection summary").tap()
    expect(phone.locator(".ml-review-selection li")).to_have_count(4)
    phone.locator("[name=operation]").select_option("removeTags")
    expect(phone.locator(".ml-remove i")).to_have_count(0)
    expect(phone.locator(".ml-remove")).to_contain_text("<i>inert</i>")
    submit(phone)
    expect(phone.locator(".ml-notice")).to_contain_text("Choose 1 to 16")
    assert "organize" not in calls
    phone.locator('[name=removeTags][value="Clearance"]').check()
    submit(phone)
    expect(phone.locator(".ml-notice")).to_contain_text("1 model updated")
    assert calls.count("organize") == 1
    board.locator(".ml-open").filter(has_text=title).click()
    expect(board.locator(".ml-tags")).to_contain_text("Keep")
    expect(board.locator(".ml-tags")).not_to_contain_text("Clearance")
    # Shared production is still off. A saved slice can be inspected and
    # its setup reused. Neither action submits a second slice or a run.
    board.locator("[data-ml=prepare]").click()
    board.locator("[data-sl=start]").click()
    expect(board.locator(".sv-number")).to_have_value("3", timeout=TIMEOUT)
    result = phone.locator(".ml-card").filter(has_text=title)
    expect(result.locator(".ml-flag")).to_contain_text("Sliced", timeout=TIMEOUT)
    expect(phone.locator("[data-ml=repeat]")).to_have_count(0)
    result.locator("[data-ml=result]").tap()
    expect(phone.locator(".sv-number")).to_have_value("3")
    phone.locator("[data-sl=reuse]").tap()
    expect(phone.locator("[data-sl=start]")).to_be_visible()
    phone.locator("[data-sl=back]").tap()
    phone.locator("[data-sl=back]").tap()
    expect(result).to_be_visible()
    # Preview a mixed move, then a new branch. Clearing the input must
    # never silently unfile all four selected records.
    expect(phone.locator(".ml-readiness")).to_have_count(0)
    phone.locator("[data-ml=select]").tap()
    phone.locator("[data-ml=select-page]").tap()
    phone.locator("[data-ml=move]").tap()
    confirm = phone.locator(".ml-form [type=submit]")
    destination = phone.locator(".ml-form [name=folder]")
    preview = phone.locator(".ml-move-preview")
    expect(confirm).to_be_disabled()
    for branch in ("Shop", "Shop/Bench", "Shop/Bench/Small"):
        phone.locator(f'.ml-branches [data-ml=target-folder][data-key="{branch}"]').tap()
        expect(destination).to_have_value(branch)
    expect(preview).to_contain_text("1 model → Shop/Bench/Small · 3 already here")
    phone.locator(".ml-crumbs button").first.tap()
    expect(confirm).to_be_disabled()
    for invalid in ("Shop / / Missing", "../Test", "A/B/C/D/E/F/G", "A" * 65, "C:\\Temp"):
        destination.fill(invalid)
        expect(confirm).to_be_disabled()
    destination.fill("Shop / Bench / Small")
    expect(preview).to_contain_text("1 model → Shop/Bench/Small · 3 already here")
    expect(confirm).to_have_text("Move 1 model")
    destination.clear()
    expect(confirm).to_be_disabled()
    expect(phone.locator("[data-ml=unfiled]")).to_have_attribute("aria-pressed", "false")
    assert calls.count("organize") == 1
    destination.fill("Shop / Ready & reviewed")
    expect(preview).to_contain_text("4 models → Shop/Ready & reviewed (new folder)")
    fits(phone, "move")
    # Hold the synthetic response. Back must not cancel an in-flight move
    # or invite a second submission while the result is still unknown.
    delayed = []
    phone.route("**/api/models/organize", lambda route: delayed.append(route), times=1)
    with phone.expect_request("**/api/models/organize"):
        submit(phone)
    expect(phone.locator(".ml-form-wrap")).to_have_attribute("inert", "")
    expect(confirm).to_be_disabled()
    phone.keyboard.press("Escape")
    expect(preview).to_be_visible()
    assert len(delayed) == 1
    delayed[0].continue_()
    expect(phone.locator(".ml-notice")).to_contain_text("4 models updated")
    phone.locator("[data-ml=destination]").tap()
    expect(phone.locator(".ml-crumbs [aria-current]")).to_have_text("Ready & reviewed")
    expect(phone.locator(".ml-open")).to_have_count(4)
    expect(result.locator(".ml-flag")).to_contain_text("Sliced")
    phone.locator("[data-ml=select]").tap()
    result.locator(".ml-open").tap()
    phone.locator("[data-ml=move]").tap()
    phone.locator("[data-ml=use-folder]").tap()
    expect(preview).to_contain_text("already here")
    expect(confirm).to_be_disabled()
    phone.locator("[data-ml=unfiled]").tap()
    expect(preview).to_contain_text("1 model → Unfiled")
    submit(phone)
    phone.locator("[data-ml=destination]").tap()
    expect(phone.locator(".ml-open")).to_have_count(1)
    expect(result.locator(".ml-flag")).to_contain_text("Sliced")
    assert calls.count("organize") == 3
    assert calls.count("slice-queue") == 1
    assert not any(op.startswith(("print-", "production-")) for op in calls)
    assert phone.evaluate("!localStorage.length && !sessionStorage.length")
    assert not errors, errors
    context.close()
    control_page.close()
    board.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for name in sys.argv[1:] or ["chrome"]:
            with host() as (origin, proxy, pin):
                with devices(api, name, pin) as (browser, phone_browser):
                    check(browser, phone_browser, origin, proxy)
            print("Model views, folders, bulk tag cleanup and slice reuse passed on", name, flush=True)
