"""Sunset against the NOAA equations, favourites after a restart, save and share through the phone, and no signal.
Usage: python tests/features.py"""
import math
from datetime import datetime, timedelta, timezone
from common import app, open_view

r, d = math.radians, math.degrees


def noaa(day, lat, lon, zenith=90.833):
    """Sunset (UTC) and its azimuth by the NOAA day-angle series, which shares nothing with js/sun.js."""
    g = 2 * math.pi / 365 * (day.timetuple().tm_yday - 1 + (18 - 12) / 24)
    eq = 229.18 * (.000075 + .001868 * math.cos(g) - .032077 * math.sin(g) - .014615 * math.cos(2 * g) - .040849 * math.sin(2 * g))
    dec = .006918 - .399912 * math.cos(g) + .070257 * math.sin(g) - .006758 * math.cos(2 * g) + .000907 * math.sin(2 * g) - .002697 * math.cos(3 * g) + .00148 * math.sin(3 * g)
    ha = d(math.acos(math.cos(r(zenith)) / (math.cos(r(lat)) * math.cos(dec)) - math.tan(r(lat)) * math.tan(dec)))
    az = 360 - d(math.acos((math.sin(dec) - math.sin(r(lat)) * math.cos(r(zenith))) / (math.cos(r(lat)) * math.sin(r(zenith)))))
    return day.replace(tzinfo=timezone.utc) + timedelta(minutes=720 - 4 * (lon - ha) - eq), az


with app() as page:
    for day in (datetime(2026, 12, 27), datetime(2027, 3, 20), datetime(2027, 6, 21), datetime(2027, 9, 1)):
        want, az = noaa(day, 43.36, -5.85); start = day.replace(tzinfo=timezone.utc, hour=11).timestamp() * 1000
        s = page.evaluate("async t => { const {sunset} = await import('/js/sun.js'); const s = sunset(new Float32Array(7200), 43.36, -5.85, t); return [s.t, s.az * 180 / Math.PI]; }", start)
        off = s[0] / 60000 - want.timestamp() / 60; print(day.date(), 'sunset', want.strftime('%H:%M'), 'UTC, off by', round(off, 1), 'min and', round(s[1] - az, 2), 'degrees')
        assert abs(off) < 2.5 and abs(s[1] - az) < .6

PHONE = "window.Phone = {got: [], fov: () => 60, version: () => 9, ready() {}, buzz() {}, settings() {}, save(n, d) { this.got.push(['save', n, d.length]); return true; }, share(n, d) { this.got.push(['share', n, d.length]); return true; }};"
with app(init=PHONE) as page:
    open_view(page, 'Monte Naranco'); page.wait_for_function('mf.painted')
    for b in ('#save', '#share'):
        page.click('#shoot'); page.wait_for_selector(b, state='visible'); page.wait_for_timeout(400); page.click(b); page.wait_for_timeout(300)
    got = page.evaluate('Phone.got'); print(got); assert [g[0] for g in got] == ['save', 'share'] and all(g[2] > 50000 for g in got) and not page.errors, page.errors

with app() as page:
    open_view(page, 'Monte Naranco')
    page.evaluate("mf.pick ? mf.pick(mf.view.peaks[0]) : 0"); page.wait_for_timeout(300)
    if not page.is_visible('#star'):
        m = page.evaluate('mf.labels.map(l => [(l.box.l + l.box.r) / 2, (l.box.t + l.box.b) / 2])[0]'); page.mouse.click(*m)
    page.wait_for_selector('#star', state='visible'); page.click('#star')
    assert page.get_attribute('#star', 'aria-pressed') == 'true'; kept = page.evaluate("localStorage.getItem('mf.saved')")
    page.evaluate('navigator.serviceWorker.ready.then(() => 1)'); page.reload(); page.wait_for_function('window.mf && mf.peaks.length')
    assert page.evaluate("localStorage.getItem('mf.saved')") == kept and kept, kept
    open_view(page, 'Monte Naranco'); page.wait_for_timeout(500); page.errors.clear()
    page.context.set_offline(True); page.reload(); page.wait_for_function('window.mf && mf.peaks.length', timeout=20000)
    open_view(page, 'Monte Naranco'); page.wait_for_function('mf.painted'); print('favourite kept:', kept, '| works without signal, peaks in view:', page.evaluate('mf.view.peaks.length'))
print('ok')
