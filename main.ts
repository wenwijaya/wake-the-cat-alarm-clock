// World's Worst Alarm Clock: Wake the Cat
// Deterministic program: draws one cartoon scene into a PNG with a tiny
// built-in rasterizer. No network, no model calls, no text in the picture.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const SS = 2; // supersampling factor, downsampled for smooth edges
const SW = W * SS;
const SH = H * SS;
const px = new Uint8ClampedArray(SW * SH * 4);

type RGB = [number, number, number];

function hex(s: string): RGB {
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}

function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= SW || y >= SH) return;
  const i = (y * SW + x) * 4;
  px[i] = px[i] * (1 - a) + c[0] * a;
  px[i + 1] = px[i + 1] * (1 - a) + c[1] * a;
  px[i + 2] = px[i + 2] * (1 - a) + c[2] * a;
  px[i + 3] = 255;
}

// Fill every supersampled pixel whose centre satisfies test(x, y),
// where x and y are in final-image coordinates.
function fillRegion(
  minX: number, minY: number, maxX: number, maxY: number,
  c: RGB, alpha: number, test: (x: number, y: number) => boolean,
): void {
  const x0 = Math.max(0, Math.floor(minX * SS));
  const x1 = Math.min(SW - 1, Math.ceil(maxX * SS));
  const y0 = Math.max(0, Math.floor(minY * SS));
  const y1 = Math.min(SH - 1, Math.ceil(maxY * SS));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (test((x + 0.5) / SS, (y + 0.5) / SS)) blend(x, y, c, alpha);
    }
  }
}

function ellipse(
  cx: number, cy: number, rx: number, ry: number,
  fill: string, stroke: string | null, sw: number, rot: number, alpha: number,
): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.max(rx, ry) + sw + 2;
  const inside = (x: number, y: number, grow: number): boolean => {
    const dx = x - cx;
    const dy = y - cy;
    const u = (dx * cos + dy * sin) / (rx + grow);
    const v = (-dx * sin + dy * cos) / (ry + grow);
    return u * u + v * v <= 1;
  };
  if (stroke) {
    fillRegion(cx - ext, cy - ext, cx + ext, cy + ext, hex(stroke), alpha,
      (x, y) => inside(x, y, sw / 2));
  }
  fillRegion(cx - ext, cy - ext, cx + ext, cy + ext, hex(fill), alpha,
    (x, y) => inside(x, y, stroke ? -sw / 2 : 0));
}

function circle(cx: number, cy: number, r: number, fill: string, stroke: string | null, sw: number): void {
  ellipse(cx, cy, r, r, fill, stroke, sw, 0, 1);
}

function rrect(
  x: number, y: number, w: number, h: number, r: number,
  fill: string, stroke: string | null, sw: number,
): void {
  const inside = (pxx: number, pyy: number, grow: number): boolean => {
    const qx = Math.max(x - grow + r, Math.min(pxx, x + w + grow - r));
    const qy = Math.max(y - grow + r, Math.min(pyy, y + h + grow - r));
    const dx = pxx - qx;
    const dy = pyy - qy;
    return dx * dx + dy * dy <= r * r &&
      pxx >= x - grow && pxx <= x + w + grow && pyy >= y - grow && pyy <= y + h + grow;
  };
  if (stroke) {
    fillRegion(x - sw, y - sw, x + w + sw, y + h + sw, hex(stroke), 1,
      (a, b) => inside(a, b, sw / 2));
  }
  fillRegion(x - sw, y - sw, x + w + sw, y + h + sw, hex(fill), 1,
    (a, b) => inside(a, b, stroke ? -sw / 2 : 0));
}

function polygon(points: Array<[number, number]>, fill: string, stroke: string | null, sw: number): void {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const [x, y] of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const inside = (x: number, y: number): boolean => {
    let hit = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };
  fillRegion(minX - 2, minY - 2, maxX + 2, maxY + 2, hex(fill), 1, inside);
  if (stroke) {
    for (let i = 0; i < points.length; i++) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[(i + 1) % points.length];
      capsule(x1, y1, x2, y2, sw, stroke, 1);
    }
  }
}

// Thick round-capped line segment.
function capsule(
  x1: number, y1: number, x2: number, y2: number,
  width: number, color: string, alpha: number,
): void {
  const r = width / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  fillRegion(
    Math.min(x1, x2) - r - 2, Math.min(y1, y2) - r - 2,
    Math.max(x1, x2) + r + 2, Math.max(y1, y2) + r + 2,
    hex(color), alpha,
    (x, y) => {
      let t = ((x - x1) * dx + (y - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = x - (x1 + t * dx);
      const ey = y - (y1 + t * dy);
      return ex * ex + ey * ey <= r * r;
    },
  );
}

// Stroked arc: centre, radius, start/end angle in radians.
function arc(
  cx: number, cy: number, r: number, a0: number, a1: number,
  width: number, color: string, alpha: number,
): void {
  const steps = Math.max(8, Math.floor(Math.abs(a1 - a0) * r / 4));
  let prevX = cx + r * Math.cos(a0);
  let prevY = cy + r * Math.sin(a0);
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    capsule(prevX, prevY, x, y, width, color, alpha);
    prevX = x;
    prevY = y;
  }
}

function star(cx: number, cy: number, r: number, color: string, alpha: number): void {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? r : r * 0.45;
    pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  const keep = alpha;
  polygon(pts, color, null, 0);
  void keep;
}

const INK = "#3a2430";

function drawScene(): void {
  // Wall: deep teal gradient, warmer near the floor.
  for (let y = 0; y < SH; y++) {
    const t = y / SH;
    const top = hex("#173f4d");
    const bot = hex("#2e6b74");
    const c: RGB = [
      top[0] + (bot[0] - top[0]) * t,
      top[1] + (bot[1] - top[1]) * t,
      top[2] + (bot[2] - top[2]) * t,
    ];
    for (let x = 0; x < SW; x++) blend(x, y, c, 1);
  }
  // Faint wallpaper dots.
  for (let gy = 46; gy < 800; gy += 92) {
    for (let gx = 40 + ((gy / 92) % 2) * 46; gx < 1024; gx += 92) {
      ellipse(gx, gy, 5, 5, "#ffffff", null, 0, 0, 0.07);
    }
  }

  // Window with a sunrise the cat is sleeping straight through.
  rrect(726, 52, 248, 292, 26, "#f7c65c", INK, 9);
  rrect(746, 72, 208, 252, 16, "#ffd98a", null, 0);
  circle(884, 150, 46, "#ff9d45", null, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + 0.4;
    capsule(
      884 + 58 * Math.cos(a), 150 + 58 * Math.sin(a),
      884 + 78 * Math.cos(a), 150 + 78 * Math.sin(a), 9, "#ff9d45", 0.9,
    );
  }
  ellipse(800, 268, 62, 24, "#fff3d6", null, 0, 0, 0.95);
  ellipse(900, 292, 70, 26, "#fff3d6", null, 0, 0, 0.95);
  capsule(850, 62, 850, 334, 10, INK, 1);
  capsule(736, 198, 964, 198, 10, INK, 1);
  // Curtains.
  polygon([[714, 40], [782, 40], [756, 300], [714, 330]], "#c94f6d", INK, 7);
  polygon([[986, 40], [918, 40], [944, 300], [986, 330]], "#c94f6d", INK, 7);

  // Floor and rug.
  rrect(-10, 806, 1044, 228, 4, "#8a5a3b", null, 0);
  for (let i = 0; i < 5; i++) capsule(0, 850 + i * 42, 1024, 850 + i * 42, 5, "#74482c", 0.8);
  ellipse(520, 918, 430, 78, "#b5526b", INK, 7, 0, 1);
  ellipse(520, 918, 356, 56, "#cf7189", null, 0, 0, 1);
  ellipse(520, 918, 272, 38, "#e2a0b1", null, 0, 0, 1);

  // Bed: headboard, mattress, starry blanket, pillow.
  rrect(452, 392, 528, 372, 42, "#6d452a", INK, 9);
  rrect(484, 424, 464, 308, 30, "#7d5334", null, 0);
  rrect(408, 648, 592, 118, 34, "#fdf6e9", INK, 9);
  rrect(430, 692, 566, 128, 36, "#3d5a99", INK, 9);
  const blanketStars: Array<[number, number, number]> = [
    [500, 736, 17], [596, 778, 13], [688, 730, 19], [788, 780, 14],
    [884, 734, 17], [946, 782, 12], [548, 800, 11], [736, 806, 12],
  ];
  for (const [sx, sy, sr] of blanketStars) star(sx, sy, sr, "#ffd98a", 1);
  ellipse(852, 606, 138, 66, "#fffaf0", INK, 8, -0.08, 1);
  ellipse(852, 606, 104, 44, "#f3e7d3", null, 0, -0.08, 1);
  capsule(452, 764, 452, 852, 20, "#5d3a22", 1);
  capsule(962, 764, 962, 852, 20, "#5d3a22", 1);

  drawCat();
  drawClock();
  drawProps();
}

function drawCat(): void {
  const fur = "#f59a3c";
  const furDark = "#dd7c22";
  const cream = "#ffe3ba";
  // Tail curling off the bed, tip flicking in its sleep.
  arc(478, 618, 92, Math.PI * 0.55, Math.PI * 1.72, 44, fur, 1);
  arc(478, 618, 92, Math.PI * 0.55, Math.PI * 1.72, 44, INK, 0);
  arc(478, 618, 116, Math.PI * 0.62, Math.PI * 1.66, 7, INK, 0.85);
  arc(478, 618, 68, Math.PI * 0.62, Math.PI * 1.66, 7, INK, 0.85);
  capsule(428, 548, 452, 586, 15, furDark, 1);
  capsule(408, 596, 440, 618, 15, furDark, 1);
  // Sprawled body and round belly.
  ellipse(656, 632, 238, 122, fur, INK, 9, -0.05, 1);
  ellipse(648, 662, 150, 76, cream, null, 0, -0.05, 1);
  // Back stripes.
  arc(560, 566, 62, Math.PI * 1.08, Math.PI * 1.52, 16, furDark, 0.9);
  arc(632, 548, 66, Math.PI * 1.1, Math.PI * 1.5, 16, furDark, 0.9);
  arc(704, 556, 60, Math.PI * 1.12, Math.PI * 1.48, 16, furDark, 0.9);
  // Hind paw kicked up, toe beans showing.
  capsule(516, 640, 452, 540, 62, fur, 1);
  capsule(486, 612, 452, 540, 7, INK, 0.0);
  ellipse(444, 522, 46, 54, fur, INK, 8, -0.5, 1);
  ellipse(436, 534, 20, 24, "#f6a8b8", null, 0, -0.5, 1);
  circle(414, 500, 10, "#f6a8b8", null, 0);
  circle(442, 488, 10, "#f6a8b8", null, 0);
  circle(468, 500, 10, "#f6a8b8", null, 0);
  // Head resting on the pillow.
  polygon([[770, 452], [796, 372], [852, 430]], fur, INK, 8);
  polygon([[896, 424], [952, 366], [962, 452]], fur, INK, 8);
  polygon([[788, 436], [802, 398], [832, 430]], "#f6a8b8", null, 0);
  polygon([[910, 422], [940, 392], [946, 436]], "#f6a8b8", null, 0);
  circle(862, 516, 112, fur, INK, 9);
  ellipse(862, 562, 62, 44, cream, null, 0, 0, 1);
  // Forehead stripes.
  capsule(826, 424, 830, 458, 13, furDark, 1);
  capsule(862, 416, 862, 452, 13, furDark, 1);
  capsule(898, 424, 894, 458, 13, furDark, 1);
  // Blissfully closed eyes.
  arc(812, 506, 27, Math.PI * 0.12, Math.PI * 0.88, 10, INK, 1);
  arc(912, 506, 27, Math.PI * 0.12, Math.PI * 0.88, 10, INK, 1);
  // Nose, contented mouth, whiskers.
  polygon([[848, 542], [876, 542], [862, 558]], "#e56b8a", INK, 5);
  arc(846, 556, 17, Math.PI * 0.05, Math.PI * 0.95, 7, INK, 1);
  arc(878, 556, 17, Math.PI * 0.05, Math.PI * 0.95, 7, INK, 1);
  capsule(792, 546, 724, 532, 6, INK, 0.75);
  capsule(794, 564, 730, 570, 6, INK, 0.75);
  capsule(932, 546, 992, 530, 6, INK, 0.75);
  capsule(930, 564, 988, 572, 6, INK, 0.75);
  // One paw draped over its ear: not hearing a thing.
  capsule(748, 640, 806, 512, 70, INK, 1);
  capsule(748, 640, 806, 512, 56, fur, 1);
  ellipse(810, 496, 40, 34, fur, INK, 8, 0.5, 1);
  capsule(792, 478, 806, 500, 7, furDark, 1);
  capsule(814, 472, 824, 496, 7, furDark, 1);
  // The other paw hugging the blanket.
  capsule(700, 700, 776, 724, 54, fur, 1);
  ellipse(788, 726, 42, 32, fur, INK, 8, 0.25, 1);
  // Sleep bubbles drifting up, bigger as they rise.
  circle(742, 392, 17, "#cfeef5", INK, 6);
  circle(700, 330, 25, "#cfeef5", INK, 6);
  circle(644, 252, 36, "#cfeef5", INK, 7);
  ellipse(632, 240, 13, 8, "#ffffff", null, 0, -0.6, 0.9);
}

function drawClock(): void {
  const red = "#d63c3c";
  const redDark = "#b02a30";
  const gold = "#f2b33d";
  // Legs braced, leaning into the effort.
  capsule(196, 660, 156, 756, 30, redDark, 1);
  capsule(316, 660, 368, 748, 30, redDark, 1);
  ellipse(146, 766, 42, 18, INK, null, 0, 0, 1);
  ellipse(380, 758, 42, 18, INK, null, 0, 0, 1);
  // Left arm whacking its own bell with a drumstick.
  capsule(104, 540, 44, 452, 34, red, 1);
  circle(42, 444, 24, gold, INK, 7);
  capsule(42, 444, 96, 356, 15, "#c99a5b", 1);
  circle(100, 350, 17, "#c99a5b", INK, 6);
  arc(118, 292, 128, Math.PI * 0.9, Math.PI * 1.55, 9, "#ffd98a", 0.7);
  // Bells on top, ringing off their mounts.
  capsule(168, 372, 132, 306, 22, INK, 1);
  capsule(344, 372, 382, 306, 22, INK, 1);
  ellipse(118, 292, 72, 44, gold, INK, 9, -0.65, 1);
  ellipse(396, 292, 72, 44, gold, INK, 9, 0.65, 1);
  arc(118, 292, 104, Math.PI * 0.95, Math.PI * 1.6, 10, "#ffd98a", 0.95);
  arc(396, 292, 104, Math.PI * 1.4, Math.PI * 2.05, 10, "#ffd98a", 0.95);
  capsule(256, 330, 256, 292, 20, INK, 1);
  circle(256, 282, 22, red, INK, 7);
  // Body and face.
  circle(256, 516, 178, red, INK, 10);
  circle(256, 516, 146, "#fff6e3", INK, 8);
  // Hour dots instead of numerals: no text anywhere.
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    circle(256 + 124 * Math.sin(a), 516 - 124 * Math.cos(a), i % 3 === 0 ? 10 : 6, INK, null, 0);
  }
  // Hands stuck at nearly seven, long past wake-up time.
  capsule(256, 516, 316, 560, 17, INK, 1);
  capsule(256, 516, 216, 428, 13, INK, 1);
  // Wide panicked eyes staring at the cat.
  circle(206, 470, 34, "#ffffff", INK, 7);
  circle(298, 470, 34, "#ffffff", INK, 7);
  circle(222, 472, 13, INK, null, 0);
  circle(314, 472, 13, INK, null, 0);
  circle(227, 467, 4, "#ffffff", null, 0);
  circle(319, 467, 4, "#ffffff", null, 0);
  // Raised worried brows.
  arc(206, 446, 36, Math.PI * 1.15, Math.PI * 1.8, 10, INK, 1);
  arc(298, 446, 36, Math.PI * 1.2, Math.PI * 1.85, 10, INK, 1);
  // Screaming open mouth.
  ellipse(256, 586, 42, 52, "#7c2434", INK, 8, 0, 1);
  ellipse(256, 616, 27, 18, "#e56b8a", null, 0, 0, 1);
  rrect(232, 540, 48, 16, 7, "#ffffff", null, 0);
  circle(256, 516, 15, red, INK, 6);
  // Sweat flying off in every direction.
  const drops: Array<[number, number, number]> = [
    [92, 420, 0.7], [128, 356, 0.4], [420, 404, -0.7], [452, 486, -1.0], [84, 512, 1.1],
  ];
  for (const [dx, dy, rot] of drops) {
    ellipse(dx, dy, 13, 20, "#8fd8ef", INK, 5, rot, 1);
  }
  // Right arm thrusting a trumpet at the cat's ear.
  capsule(404, 566, 492, 512, 34, red, 1);
  circle(500, 508, 25, gold, INK, 7);
  capsule(500, 500, 656, 452, 26, gold, 1);
  capsule(516, 528, 640, 492, 15, "#d99a26", 1);
  circle(566, 462, 15, gold, INK, 6);
  circle(606, 450, 15, gold, INK, 6);
  polygon([[650, 402], [650, 500], [736, 534], [736, 370]], gold, INK, 9);
  ellipse(736, 452, 21, 82, "#ffd98a", INK, 9, 0, 1);
  ellipse(736, 452, 10, 55, "#d99a26", null, 0, 0, 1);
  // Sound waves slamming into the cat and bouncing off.
  arc(744, 452, 44, -Math.PI * 0.42, Math.PI * 0.42, 13, "#ffd23d", 1);
  arc(744, 452, 80, -Math.PI * 0.42, Math.PI * 0.42, 13, "#ffd23d", 0.85);
  arc(744, 452, 116, -Math.PI * 0.42, Math.PI * 0.42, 13, "#ffd23d", 0.65);
}

function drawProps(): void {
  // Everything else it already tried, strewn on the floor.
  // Tipped bucket and its puddle.
  ellipse(596, 880, 96, 22, "#8fd8ef", INK, 6, 0, 0.95);
  polygon([[668, 824], [748, 848], [730, 912], [656, 892]], "#7d8ca3", INK, 8);
  ellipse(660, 858, 18, 38, "#aebdd2", INK, 7, 0.35, 1);
  // Spilled coffee mug.
  rrect(118, 856, 64, 52, 12, "#3d5a99", INK, 8);
  arc(190, 882, 20, -Math.PI * 0.5, Math.PI * 0.5, 10, "#3d5a99", 1);
  ellipse(238, 916, 66, 16, "#5d3a22", null, 0, 0, 0.95);
  // Drum it beat until a stick snapped.
  ellipse(856, 862, 74, 30, "#fdf6e9", INK, 8, 0, 1);
  rrect(782, 862, 148, 62, 10, "#c94f6d", INK, 8);
  ellipse(856, 862, 74, 30, "#fdf6e9", INK, 8, 0, 1);
  capsule(800, 838, 868, 780, 13, "#c99a5b", 1);
  circle(874, 774, 14, "#c99a5b", INK, 6);
  capsule(906, 846, 952, 806, 13, "#c99a5b", 1);
  capsule(966, 862, 1000, 838, 13, "#c99a5b", 1);
  // A feather from the pillow it shook.
  ellipse(330, 880, 52, 17, "#ffffff", INK, 6, -0.45, 1);
  capsule(284, 902, 378, 860, 6, "#c9d4e2", 1);
  capsule(312, 888, 300, 866, 5, "#c9d4e2", 1);
  capsule(336, 878, 326, 856, 5, "#c9d4e2", 1);
  capsule(358, 868, 350, 848, 5, "#c9d4e2", 1);
}

// ---- PNG encoding (truecolour, no interlace) ----

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(): Buffer {
  // Downsample the supersampled buffer with a box filter.
  const raw = Buffer.alloc(H * (1 + W * 3));
  let o = 0;
  for (let y = 0; y < H; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * SW + x * SS + dx) * 4;
          r += px[i]; g += px[i + 1]; b += px[i + 2];
        }
      }
      const n = SS * SS;
      raw[o++] = Math.round(r / n);
      raw[o++] = Math.round(g / n);
      raw[o++] = Math.round(b / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function main(): void {
  drawScene();
  const png = encodePng();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  try {
    mkdirSync(outDir, { recursive: true });
  } catch {
    // The harness may own the directory already; writing is what matters.
  }
  writeFileSync(join(outDir, "entry.png"), png);
}

main();
