"""Makes a camera picture with a known direction out of the app's own view."""
import numpy as np
from PIL import Image, ImageFilter

RENDER = """async ({w, h, az, pitch, fov}) => {
  const {fromAngles} = mf, b = fromAngles(az, pitch), F = h / 2 / Math.tan(fov / 2), v = mf.view, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = (x + .5 - w / 2) / F, u = -(y + .5 - h / 2) / F, d = b.f.map((q, i) => q + b.r[i] * a + b.u[i] * u);
    const c = (Math.round(Math.atan2(d[0], d[1]) / 2 / Math.PI * 7200) + 7200) % 7200, el = Math.atan2(d[2], Math.hypot(d[0], d[1]));
    let i = v.start[c]; const e = v.start[c + 1]; while (i < e && v.el[i] < el) i++;
    out[y * w + x] = i === e ? 0 : 1 + Math.min(250, Math.log2(1 + v.dist[i] / 1000) * 30);
  }
  let s = ''; for (let i = 0; i < out.length; i += 30000) s += String.fromCharCode(...out.subarray(i, i + 30000)); return btoa(s);
}"""


def picture(code, W=720, H=1080):
    """Hazy hills under a sky with soft clouds, plus grain."""
    rng = np.random.default_rng(1); y = np.linspace(0, 1, H)[:, None]
    cloud = np.asarray(Image.fromarray(rng.integers(0, 255, (24, 14), np.uint8)).resize((W, H), Image.BICUBIC), float) / 255
    t = np.clip(code / 200, 0, 1)
    tex = np.asarray(Image.fromarray(rng.integers(0, 255, (H // 6, W // 6), np.uint8)).resize((W, H)), float) / 255 - .5
    img = np.zeros((H, W, 3))
    for k, (sky0, sky1, near, far) in enumerate([(120, 205, 60, 165), (165, 215, 80, 182), (215, 225, 55, 200)]):
        img[..., k] = np.where(code == 0, sky0 + (sky1 - sky0) * y + (cloud > .6) * (cloud - .6) * 90, near + (far - near) * t + tex * 50 * (1 - t))
    im = Image.fromarray(np.clip(img + rng.normal(0, 5, img.shape), 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8))
    return im


def y4m(im, path):
    W, H = im.size
    yuv = np.asarray(im.convert('YCbCr'))
    planes = yuv[..., 0].tobytes() + yuv[::2, ::2, 1].tobytes() + yuv[::2, ::2, 2].tobytes()
    path.write_bytes(f'YUV4MPEG2 W{W} H{H} F10:1 Ip A1:1 C420jpeg\n'.encode() + (b'FRAME\n' + planes) * 3)
