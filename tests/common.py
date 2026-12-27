"""A local server and a browser for the tests. Needs: pip install playwright numpy pillow scipy, and Chrome."""
import contextlib, functools, http.server, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).parent.parent


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.webmanifest': 'application/manifest+json'}
    def log_message(self, *a): pass


@contextlib.contextmanager
def app(args=(), init=None, block=None, **context):
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', args=list(args))
        c = b.new_context(**{'viewport': {'width': 390, 'height': 844}, 'device_scale_factor': 2, 'has_touch': True, 'is_mobile': True, **context})
        page = c.new_page(); page.errors = []
        if init: page.add_init_script(init)
        if block: page.route(block, lambda r: r.abort())
        page.on('pageerror', lambda e: page.errors.append(str(e)))
        page.on('console', lambda m: m.type == 'error' and page.errors.append(m.text))
        page.goto(f'http://127.0.0.1:{srv.server_port}/')
        page.wait_for_function('window.mf && mf.peaks.length')
        page.wait_for_timeout(100); yield page
        b.close()
    srv.shutdown()


def open_view(page, name):
    page.evaluate('n => mf.openView(mf.peaks.find(p => p[0] === n))', name)
    page.wait_for_function('n => mf.view?.peak?.[0] === n && !mf.view.rough', arg=name, timeout=60000)
