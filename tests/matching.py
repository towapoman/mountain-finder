"""Tries the skyline matching from many wrong starting directions. Usage: python tests/matching.py OUT_DIR
(needs the pictures that tests/camera.py leaves in OUT_DIR)"""
import base64, json, sys
from pathlib import Path
from common import app
from camera_cases import CASES
OUT = Path(sys.argv[1])
JS = """async ({png, top, az, pitch, fov, gain}) => {
  const {autoAlign} = await import('/js/align.js'), D = Math.PI / 180, im = new Image(); im.src = 'data:image/png;base64,' + png; await im.decode();
  const h = 240, w = Math.round(240 * im.width / im.height), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.filter = `contrast(${gain})`; g.drawImage(im, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, out = []; let ms = 0;
  for (const dy of [-13, -8, -3, 0, 4, 9, 14]) for (const dp of [-2.5, 0, 2]) for (const guess of [fov, 63]) {
    const b = mf.fromAngles((az + dy) * D, (pitch + dp) * D), t = performance.now(), r = autoAlign(px, w, h, top, b, 120 / Math.tan(guess * D / 2)); ms += performance.now() - t;
    out.push([dy, dp, guess, r.ok, r.ok || r.yaw != null ? r.yaw / D + dy : 99, r.pitch / D + dp, r.score, r.rival]);
  }
  return [out, ms / out.length];
}"""
bad = 0
with app() as page:
    for place, az, pitch, fov, *_, unsure, gain in [(*c, g) for c in CASES for g in (.6, 1, 1.2)]:
        if not (OUT / f'frame{az}.png').exists(): print('no picture for', az); continue
        r, ms = page.evaluate(JS, dict(png=base64.b64encode((OUT / f'frame{az}.png').read_bytes()).decode(), top=json.loads((OUT / f'top{az}.json').read_text()), az=az, pitch=pitch, fov=fov, gain=gain))
        ok = [x for x in r if x[3]]; right = [x for x in ok if abs(x[4]) < 1 and abs(x[5]) < 1]; near = [x for x in r if abs(x[4]) < .5 and abs(x[5]) < .5]
        print(f'direction {az}, contrast {gain}: {len(r)} tries, {len(ok)} accepted, {len(ok) - len(right)} of them wrong, {len(near)} truly right; {ms:.0f} ms each; ratios', sorted(round(x[6] / max(x[7], .01), 2) for x in near)[:3], 'wrong', sorted(round(x[6] / max(x[7], .01), 2) for x in r if x not in near)[-3:])
        bad += len(ok) - len(right) > 0 or (not unsure and len(right) < .7 * len(r))
assert not bad
print('ok')
