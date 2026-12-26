"""Walks through the app and saves screenshots. Usage: python tests/screens.py OUT_DIR"""
import sys
from pathlib import Path
from common import app, open_view

OUT = Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
with app() as page:
    page.wait_for_timeout(300); page.screenshot(path=OUT / 'home.png')
    page.click('#browse'); page.fill('#q', 'ubina'); page.screenshot(path=OUT / 'search.png')
    page.click('#hits button >> nth=0'); page.wait_for_function('mf.view', timeout=60000); page.wait_for_timeout(500)
    page.screenshot(path=OUT / 'view.png')
    m = page.evaluate('(() => { const l = mf.labels.find(l => l.p.d > 5000) || mf.labels[0]; return {x: (l.box.l + l.box.r) / 2, y: l.box.t + 12, name: l.name} })()')
    page.mouse.click(m['x'], m['y']); page.wait_for_timeout(200)
    assert page.inner_text('#card h2') == m['name']
    page.screenshot(path=OUT / 'card.png')
    page.click('#go'); page.wait_for_function('n => mf.view.peak[0] === n', arg=m['name'], timeout=60000); page.wait_for_timeout(500)
    page.screenshot(path=OUT / 'second.png')
    page.click('#back'); page.wait_for_timeout(300); assert 'Ubi' in page.inner_text('#title')
    page.mouse.move(200, 500); page.mouse.wheel(0, -900); page.wait_for_timeout(300); page.screenshot(path=OUT / 'zoomed.png')
    page.click('#zoom'); page.wait_for_timeout(100); assert page.inner_text('#zoom') == '1×'
    page.click('#in'); page.wait_for_timeout(600); assert page.inner_text('#zoom') == '1.6×', page.inner_text('#zoom')
    page.click('#back'); page.wait_for_timeout(200); assert page.evaluate('document.body.dataset.mode') == 'home'
    page.set_viewport_size({'width': 844, 'height': 390}); page.wait_for_timeout(200); page.screenshot(path=OUT / 'home_wide.png')
    open_view(page, 'Peña Ubiña'); page.wait_for_timeout(500); page.screenshot(path=OUT / 'wide.png')
    assert not page.errors, page.errors
print('ok')
