// Where the camera points, from the phone's motion sensors.
import { D2R } from './geo.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
export const wrap = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

// Rotation matrix (rows) of the W3C angles: device axes -> east, north, up
function matrix(alpha, beta, gamma) {
  const cA = Math.cos(alpha * D2R), sA = Math.sin(alpha * D2R), cB = Math.cos(beta * D2R), sB = Math.sin(beta * D2R);
  const cG = Math.cos(gamma * D2R), sG = Math.sin(gamma * D2R);
  return [
    [cA * cG - sA * sB * sG, -sA * cB, cA * sG + sA * sB * cG],
    [sA * cG + cA * sB * sG, cA * cB, sA * sG - cA * sB * cG],
    [-cB * sG, sB, cB * cG]];
}

// Camera axes in the world: r = right on screen, u = up on screen, f = into the scene
export function basis(alpha, beta, gamma, screenDeg) {
  const m = matrix(alpha, beta, gamma), c = Math.cos(screenDeg * D2R), s = Math.sin(screenDeg * D2R);
  return { r: m.map(v => v[0] * c - v[1] * s), u: m.map(v => v[0] * s + v[1] * c), f: m.map(v => -v[2]) };
}

export const fromAngles = (az, pitch, roll = 0) => {
  const f = [Math.sin(az) * Math.cos(pitch), Math.cos(az) * Math.cos(pitch), Math.sin(pitch)];
  const r0 = [Math.cos(az), -Math.sin(az), 0], u0 = cross(r0, f), c = Math.cos(roll), s = Math.sin(roll);
  return { f, r: r0.map((v, i) => v * c + u0[i] * s), u: u0.map((v, i) => v * c - r0[i] * s) };
};

// Turn a basis: yaw clockwise around the vertical, then pitch up and roll in the camera's own axes
export function adjust(b, yaw, pitch = 0, roll = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw), z = v => [v[0] * c + v[1] * s, v[1] * c - v[0] * s, v[2]];
  let r = z(b.r), u = z(b.u), f = z(b.f);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  [f, u] = [f.map((v, i) => v * cp + u[i] * sp), u.map((v, i) => v * cp - f[i] * sp)];
  const cr = Math.cos(roll), sr = Math.sin(roll);
  [r, u] = [r.map((v, i) => v * cr + u[i] * sr), u.map((v, i) => v * cr - r[i] * sr)];
  return { r, u, f };
}

export const heading = b => Math.atan2(b.f[0], b.f[1]);
export const elevation = b => Math.asin(Math.max(-1, Math.min(1, b.f[2])));
export const direction = (az, el) => [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
export const project = (b, d) => { const z = dot(d, b.f); return [dot(d, b.r) / z, dot(d, b.u) / z, z]; };

// Magnetic to true north around northern Spain (degrees east), linear fit good to about 0.5 degrees
export const declination = (lat, lon, date = new Date()) =>
  -0.4 + 0.17 * (date.getFullYear() + date.getMonth() / 12 - 2026) + 0.22 * (lon + 5.8);

// Camera axes between two readings, k from 0 to 1
export function blend(a, b, k) {
  const mix = (p, q) => p.map((v, i) => v + (q[i] - v) * k), f = norm(mix(a.f, b.f)), r0 = mix(a.r, b.r), o = dot(r0, f), r = norm(r0.map((v, i) => v - f[i] * o));
  return { f, r, u: cross(r, f) };
}

/* The gyroscope angles are smooth but start at a random heading. The compass knows north but is
   jumpy. So: follow the gyroscope, and learn its heading error slowly from the compass. */
export class Pose {
  constructor(onChange) {
    this.raw = null; this.smooth = null; this.offset = null; this.locked = false; this.samples = 0; this.stray = 0; this.trail = [];
    this.user = { yaw: 0, pitch: 0, roll: 0 }; this.place = [43.3, -5.8]; this.onChange = onChange; this.accuracy = null;
    this.relative = null;
  }
  static async allow() {
    if (typeof DeviceOrientationEvent === 'undefined') return false;
    if (DeviceOrientationEvent.requestPermission) return await DeviceOrientationEvent.requestPermission(true) === 'granted';   // true: with compass
    return true;
  }
  start() {
    if (this.on) return;
    this.on = true;
    addEventListener('deviceorientation', e => this.motion(e));
    addEventListener('deviceorientationabsolute', e => this.compass(e));
  }
  /* How fast the phone turns, in radians a second, over the last tenth of a second or so. Readings can arrive in
     bunches, which makes the step between two of them useless; and none arrive at all while it is quite still. */
  get speed() {
    const t = this.trail, n = t.length, now = performance.now(); if (n < 2 || now - t[n - 1].t > 250) return 0;
    const a = t[0].f, b = t[n - 1].f; return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / Math.max(60, t[n - 1].t - t[0].t) * 1000;
  }
  screen() { return screen.orientation?.angle ?? (window.orientation || 0); }
  motion(e) {
    if (e.alpha == null || e.beta == null) return;
    const b = basis(e.alpha, e.beta, e.gamma, this.screen());
    this.last = performance.now(); this.trail.push({ t: this.last, f: b.f }); while (this.trail.length > 2 && this.last - this.trail[1].t > 120) this.trail.shift();
    this.raw = b; this.relative = [e.alpha, e.beta, e.gamma]; this.onMotion?.(e.timeStamp || this.last, b);
    if (e.webkitCompassHeading != null && e.webkitCompassAccuracy >= 0) {
      this.accuracy = e.webkitCompassAccuracy;
      // iPhone: heading of the top edge of the phone. It equals the camera's while the phone leans back.
      const m = matrix(e.alpha, e.beta, e.gamma), flat = Math.hypot(m[0][1], m[1][1]);
      if (flat > 0.12 && m[2][2] > 0) this.learn(e.webkitCompassHeading * D2R - Math.atan2(m[0][1], m[1][1]));
      else if (this.offset == null) this.learn(e.webkitCompassHeading * D2R - heading(b), true);
    } else if (e.absolute && !this.gotAbsolute) this.learn(0);
    this.update();
  }
  compass(e) {
    if (e.alpha == null) return;
    this.gotAbsolute = true;
    if (!this.relative) {     // no gyroscope stream: use the compass one alone
      this.raw = basis(e.alpha, e.beta, e.gamma, this.screen()); this.last = performance.now(); this.learn(0); return this.update();
    }
    if (performance.now() - this.last > 150) return;
    const a = basis(e.alpha, e.beta, e.gamma, 0), g = basis(...this.relative, 0);
    // compare the axis that lies flattest, so it works in any grip
    const k = Math.abs(a.f[2]) < Math.abs(a.u[2]) ? 'f' : 'u';
    this.learn(Math.atan2(a[k][0], a[k][1]) - Math.atan2(g[k][0], g[k][1]));
  }
  learn(yaw, weak) {
    if (this.locked || (this.samples > 10 && this.speed > .15)) return;    // the compass lags while turning
    if (this.offset == null || this.weak) { this.offset = yaw; this.samples = weak ? 0 : 1; this.weak = weak; return; }
    const off = wrap(yaw - this.offset);
    // far from what was learnt: a stray reading, unless it keeps coming
    if (Math.abs(off) > 0.6) { if (++this.stray > 8) { this.offset = yaw; this.samples = 1; this.stray = 0; } return; }
    this.stray = 0; this.samples++;
    this.offset += off * Math.max(0.001, 1 / this.samples);      // settles in seconds, then hardly moves
  }
  update() { if (!this.smooth) this.smooth = this.raw; this.onChange?.(); }
  // Once per drawn frame, when there is no picture timing: glide towards the newest reading, faster when the phone really turns.
  // Returns true while still moving.
  step() {
    const b = this.raw, s = this.smooth;
    if (!b || b === s) return false;
    const move = Math.hypot(b.f[0] - s.f[0], b.f[1] - s.f[1], b.f[2] - s.f[2]) + Math.hypot(b.r[0] - s.r[0], b.r[1] - s.r[1], b.r[2] - s.r[2]);
    if (move < 1e-5) { this.smooth = b; return true; }
    this.smooth = blend(s, b, Math.min(1, 0.15 + move * 25));
    return true;
  }
  get ready() { return !!this.smooth; }
  current(user = this.user, seen = this.smooth) {
    return adjust(seen, (this.offset || 0) + declination(...this.place) * D2R + user.yaw, user.pitch, user.roll);
  }
}
