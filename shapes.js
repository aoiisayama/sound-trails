'use strict';

// Paths use local coordinates around the center of each shape.
const TAU = Math.PI * 2;
function radial(sides, radius, angle = -Math.PI / 2) {
  return Array.from({ length: sides }, (_, index) => {
    const a = angle + index * TAU / sides;
    const r = typeof radius === 'function' ? radius(index) : radius;
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  });
}

const SHAPES = {
  circle: { name: 'Circle', note: 'C4', solfege: 'Do', midi: 60, color: '#d85652', path: radial(64, 0.5) },
  square: { name: 'Square', note: 'D4', solfege: 'Re', midi: 62, color: '#d99219', path: radial(4, 0.69, -Math.PI / 4) },
  triangle: { name: 'Triangle', note: 'E4', solfege: 'Mi', midi: 64, color: '#455ad3', path: radial(3, 0.57) },
  diamond: { name: 'Diamond', note: 'F4', solfege: 'Fa', midi: 65, color: '#13836e', path: radial(4, 0.55) },
  star: { name: 'Star', note: 'G4', solfege: 'Sol', midi: 67, color: '#c27117', path: radial(10, i => i % 2 ? 0.25 : 0.56) },
  heart: { name: 'Heart', note: 'A4', solfege: 'La', midi: 69, color: '#cb4778', path: Array.from({ length: 80 }, (_, i) => {
    const t = i * TAU / 80;
    return { x: Math.sin(t) ** 3 / 2, y: -(13 * Math.cos(t) - 5 * Math.cos(2 * t) -
      2 * Math.cos(3 * t) - Math.cos(4 * t) + 2.5) / 34 };
  }) },
  plus: { name: 'Plus', note: 'B4', solfege: 'Ti', midi: 71, color: '#7653ba',
    path: [[-.16,-.5],[.16,-.5],[.16,-.16],[.5,-.16],[.5,.16],[.16,.16],
      [.16,.5],[-.16,.5],[-.16,.16],[-.5,.16],[-.5,-.16],[-.16,-.16]]
      .map(([x, y]) => ({ x, y })) },
  double: { name: 'Double circle', note: 'C5', solfege: 'High Do', midi: 72, color: '#087f9e', path: radial(64, 0.5) },
};

const SAMPLE_COUNT = 48;
const pointDistance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function measure(points) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { x: (left + right) / 2, y: (top + bottom) / 2,
    width: right - left, height: bottom - top, size: Math.max(right - left, bottom - top) };
}

// Equal-length sampling gives slow and fast parts of the same outline equal weight.
function sampleClosed(points) {
  const segments = [];
  let length = 0;
  for (let i = 0; i < points.length; i++) {
    const from = points[i];
    const to = points[(i + 1) % points.length];
    const lengthHere = pointDistance(from, to);
    if (!lengthHere) continue;
    segments.push({ from, to, start: length, lengthHere });
    length += lengthHere;
  }
  let index = 0;
  const samples = Array.from({ length: SAMPLE_COUNT }, (_, i) => {
    const target = i * length / SAMPLE_COUNT;
    while (target > segments[index].start + segments[index].lengthHere) index++;
    const { from, to, start, lengthHere } = segments[index];
    const amount = (target - start) / lengthHere;
    return { x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount };
  });
  const box = measure(samples);
  return { length: length / box.size, points: samples.map(({ x, y }) =>
    ({ x: (x - box.x) / box.size, y: (y - box.y) / box.size })) };
}

function rotated(points, degrees) {
  const a = degrees * Math.PI / 180;
  return points.map(({ x, y }) => ({
    x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a),
  }));
}

const starTips = radial(5, 0.56);
const pentagram = [0, 2, 4, 1, 3].map(i => starTips[i]);
const tallHeart = [
  [0.07, -0.02], [-0.03, -0.32], [-0.20, -0.49], [-0.38, -0.49],
  [-0.48, -0.40], [-0.49, -0.20], [-0.44, -0.01], [-0.30, 0.20],
  [-0.12, 0.36], [0.14, 0.50], [0.32, 0.27], [0.47, -0.02],
  [0.49, -0.21], [0.44, -0.41], [0.34, -0.50], [0.14, -0.44],
  [0.07, -0.34],
].map(([x, y]) => ({ x, y }));
const shapeTemplates = [
  ['circle', SHAPES.circle.path, [0]],
  // Hand-drawn circles are often tilted ovals, especially on a trackpad.
  ...[0.58, 0.73, 0.87].map(ratio => ['circle',
    SHAPES.circle.path.map(({ x, y }) => ({ x, y: y * ratio })),
    [0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5]]),
  ['square', SHAPES.square.path, [-16, 0, 16]],
  ...[0.78, 1.27].map(ratio => ['square',
    SHAPES.square.path.map(({ x, y }) => ({ x, y: y * ratio })), [-12, 0, 12]]),
  ['diamond', SHAPES.diamond.path, [-12, 0, 12]],
  ['triangle', SHAPES.triangle.path, [0, 15, 30, 45, 60, 75, 90, 105]],
  ['star', SHAPES.star.path, [0, 12, 24, 36, 48, 60]],
  ['star', pentagram, [0, 12, 24, 36, 48, 60]],
  ['heart', SHAPES.heart.path, [-15, 0, 15]],
  ['heart', tallHeart, [-18, 0, 18]],
  ['plus', SHAPES.plus.path, [0, 15, 30, 45, 60, 75]],
].map(([name, path, angles]) => ({
  name, variants: angles.map(angle => ({ angle, ...sampleClosed(rotated(path, angle)) })),
}));

// Compare each starting point in both directions. A perimeter penalty helps
// separate smooth loops from crossed or heavily retraced outlines.
function templateGap(candidate, template) {
  let best = Infinity;
  for (const direction of [-1, 1]) {
    for (let offset = 0; offset < SAMPLE_COUNT; offset++) {
      let error = 0;
      for (let i = 0; i < SAMPLE_COUNT; i++) {
        const a = candidate.points[i];
        const b = template.points[(offset + direction * i + SAMPLE_COUNT) % SAMPLE_COUNT];
        error += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (error >= best) break;
      }
      best = Math.min(best, error);
    }
  }
  return Math.sqrt(best / SAMPLE_COUNT) + 0.065 * Math.abs(candidate.length - template.length);
}


// When the pen crosses or retraces the seam, fit the loop between the two
// passes. Restrict the search to the ends so it cannot pick a random subshape.
function trimSeam(points, size) {
  const end = points.length - 1;
  const length = [0];
  for (let i = 1; i <= end; i++) length.push(length[i - 1] + pointDistance(points[i - 1], points[i]));
  const budget = Math.min(length[end] * 0.28, size * 1.24);
  let best = pointDistance(points[0], points[end]) / size;
  let splice;
  const step = Math.max(1, Math.ceil(points.length / 240));
  for (let i = 0; i < end && length[i] <= budget; i += step) {
    for (let j = end; j > i + 2 && length[i] + length[end] - length[j] <= budget; j -= step) {
      const gap = pointDistance(points[i], points[j]) / size;
      const trimmed = (length[i] + length[end] - length[j]) / size;
      const score = gap + trimmed * 0.045;
      if (gap < 0.13 && score + 0.02 < best) {
        best = score;
        splice = [i, j + 1];
      }
    }
  }
  return splice ? points.slice(...splice) : points;
}

// A continuous plus usually traces back through its intersection. Four
// occupied arms and a thin cross-shaped envelope distinguish it from a loop.
function recognizeContinuousPlus(points, box) {
  if (points.length < 5 || box.size < 25) return null;
  for (let angle = 0; angle < Math.PI / 2; angle += Math.PI / 12) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const arms = [0, 0, 0, 0];
    let centerVisits = 0;
    let inCenter = false;
    let fits = true;
    for (let i = 0; i < points.length && fits; i++) {
      const end = points[i];
      const start = points[Math.max(0, i - 1)];
      const steps = Math.max(1, Math.ceil(pointDistance(start, end) / (box.size * 0.075)));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        const dx = (start.x + (end.x - start.x) * t - box.x) / box.size;
        const dy = (start.y + (end.y - start.y) * t - box.y) / box.size;
        const x = dx * cos + dy * sin;
        const y = -dx * sin + dy * cos;
        const nearCenter = Math.hypot(x, y) < 0.15;
        if (nearCenter && !inCenter) centerVisits++;
        inCenter = nearCenter;
        if (Math.min(Math.abs(x), Math.abs(y)) > 0.105) {
          fits = false;
          break;
        }
        const arm = Math.abs(x) >= Math.abs(y) ? (x < 0 ? 0 : 1) : (y < 0 ? 2 : 3);
        arms[arm] = Math.max(arms[arm], Math.abs(x), Math.abs(y));
      }
    }
    if (fits && centerVisits >= 2 && Math.min(...arms) > 0.21) return { ...box, name: 'plus', angle };
  }
  return null;
}

function recognizeShape(points) {
  if (points.length < 3) return null;
  const box = measure(points);
  if (box.size < 20) return null;
  const outline = trimSeam(points, box.size);
  return matchOutline(outline) || recognizeContinuousPlus(points, box);
}

function matchOutline(points) {
  if (points.length < 3) return null;
  const box = measure(points);
  const gap = pointDistance(points[0], points.at(-1)) / box.size;
  if (box.size < 20 || Math.min(box.width, box.height) < box.size * 0.47 || gap > 0.38) return null;
  const candidate = sampleClosed(points);
  if (candidate.length < 2.25 || candidate.length > 6.1) return null;
  const scores = new Map();
  for (const { name, variants } of shapeTemplates) {
    for (const variant of variants) {
      const score = templateGap(candidate, variant);
      if (!scores.has(name) || score < scores.get(name).score) {
        scores.set(name, { name, score, angle: variant.angle * Math.PI / 180 });
      }
    }
  }
  const [best, next] = [...scores.values()].sort((a, b) => a.score - b.score);
  const threshold = best.name === 'circle' ? 0.108 : 0.112;
  const margin = 0.006;
  if (best.score > threshold || next.score - best.score < margin ||
      (best.name !== 'circle' && gap > 0.29)) return null;
  return { ...best, ...box };
}

// A lifted pen can split a single outline. Join only neighboring endpoints
// and require the remaining ends to nearly meet before matching the result.
function recognizeJoinedShape(first, second) {
  const size = measure([...first, ...second]).size;
  for (const start of [first, [...first].reverse()]) {
    for (const end of [second, [...second].reverse()]) {
      if (pointDistance(start.at(-1), end[0]) > size * 0.15 ||
          pointDistance(start[0], end.at(-1)) > size * 0.19) continue;
      const match = recognizeShape([...start, ...end]);
      if (match) return match;
    }
  }
  return null;
}

// The plus can also be drawn with two straight crossing strokes.
function recognizePlus(first, second) {
  const lines = [first, second].map(points => {
    const start = points[0];
    const end = points.at(-1);
    const x = end.x - start.x;
    const y = end.y - start.y;
    const length = Math.hypot(x, y);
    const straight = length >= 19 && points.every(point =>
      Math.abs(x * (point.y - start.y) - y * (point.x - start.x)) <= length ** 2 * 0.13);
    return { start, x, y, length, straight };
  });
  const [a, b] = lines;
  const cross = a.x * b.y - a.y * b.x;
  if (!a.straight || !b.straight || Math.min(a.length, b.length) < Math.max(a.length, b.length) * 0.48 ||
      Math.abs(cross) < a.length * b.length * 0.82) return null;
  const dx = b.start.x - a.start.x;
  const dy = b.start.y - a.start.y;
  const alongA = (dx * b.y - dy * b.x) / cross;
  const alongB = (dx * a.y - dy * a.x) / cross;
  if ([alongA, alongB].some(value => value < 0.21 || value > 0.79)) return null;
  return { name: 'plus', x: a.start.x + alongA * a.x, y: a.start.y + alongA * a.y,
    size: (a.length + b.length) / 2, angle: Math.atan2(a.y, a.x) };
}

function isDoubleCircle(first, second) {
  if (first?.name !== 'circle' || second?.name !== 'circle') return false;
  const outer = first.size >= second.size ? first : second;
  const inner = outer === first ? second : first;
  const ratio = inner.size / outer.size;
  const separation = pointDistance(outer, inner) / outer.size;
  return ratio >= 0.24 && ratio <= 0.88 && separation <= 0.23 &&
    separation + ratio / 2 <= 0.56;
}
