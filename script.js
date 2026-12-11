'use strict';

const COLORS = ['#d95850', '#dc982d', '#e2b53d', '#218f79', '#4787c3', '#6650b8'];
const SCALE = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72];
const MAX_VOLUME = 0.29;
const NOTE_EXTENSION = 0.5;
const MAX_SOUNDING_NOTES = 4;
const MAX_SPEED = 1.25; // CSS pixels per millisecond
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const get = id => document.getElementById(id);

const canvas = get('art');
const surface = get('surface');
const ctx = canvas.getContext('2d');
const volume = get('volume');
const instrumentButtons = [...get('instrument-guide').querySelectorAll('button')];
let selectedInstrument = 'piano';
let sampleVersion = 0;
const editor = get('note-editor');
const editTarget = get('edit-target');
const editShape = get('edit-shape');
const tempo = get('tempo');
const loop = get('loop');
const motion = get('reduce-motion');
const edits = [];
const history = [];
const ERASER_RADIUS = 18;
const particles = [];
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
motion.checked = systemMotion.matches;

let width = 0;
let height = 0;
let resizeBasis;
let projection = { scale: 1, x: 0, y: 0 };
let mode = 'shape';
let active = null;
let cursor;
let pointerId = null;
let erasing = false;
let eraserCursor;
let keyboardDrawing = false;
let frame = 0;
let lastFrame = 0;
let lastParticle = 0;
let highlighted = null;
let lastPlayed;
const noteMotions = new WeakMap();
const arrows = new Set();
const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

let audio;
let master;
let voice;
let tone;
let harmonic;
let idleTimer;
const soundingNotes = new Set();
let retiringNote;
let playing = false;
let sequenceIndex = 0;
let playbackTimer;
let transportVersion = 0;

function startAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return Promise.resolve(false);
  if (!audio) {
    audio = new Audio();
    master = audio.createGain();
    master.gain.value = MAX_VOLUME * volume.value / 100;
    master.connect(audio.destination);
    voice = audio.createGain();
    voice.gain.value = 0;
    voice.connect(master);
    tone = audio.createOscillator();
    harmonic = audio.createOscillator();
    const overtone = audio.createGain();
    overtone.gain.value = 0.12;
    harmonic.connect(overtone).connect(voice);
    tone.connect(voice);
    tone.start();
    harmonic.start();
  }
  return (audio.state === 'running' ? Promise.resolve() : audio.resume())
    .then(() => audio.state === 'running', () => false);
}
const frequency = midi => 440 * 2 ** ((midi - 69) / 12);

function playTrail(point, speed) {
  if (audio?.state !== 'running') return;
  const note = SCALE[Math.round((1 - clamp(point.y / height, 0, 1)) * (SCALE.length - 1))];
  const now = audio.currentTime;
  tone.frequency.setTargetAtTime(frequency(note), now, 0.025);
  harmonic.frequency.setTargetAtTime(2 * frequency(note), now, 0.025);
  voice.gain.setTargetAtTime(0.07 + speed * 0.52, now, 0.039);
  clearTimeout(idleTimer);
  idleTimer = setTimeout(fadeTrail, 110);
}

function fadeTrail() {
  clearTimeout(idleTimer);
  if (!audio) return;
  const now = audio.currentTime;
  if (audio.state === 'running') voice.gain.setTargetAtTime(0, now, 0.036);
  else {
    voice.gain.cancelScheduledValues(now);
    voice.gain.setValueAtTime(0, now);
  }
}

// Each partial is [frequency ratio, relative level, decay length].
const INSTRUMENTS = {
  piano: { attack: 0.014, partials: [[1, .59, .88], [2, .22, .59], [3.01, .12, .39], [4.02, .06, .24]] },
  marimba: { attack: 0.009, partials: [[1, .77, .55], [4, .16, .27], [9.2, .045, .12]] },
  synth: { attack: 0.043, partials: [[1, .52, .99], [2, .18, .93], [3, .14, .91], [5, .09, .83], [7, .04, .76]] },
  'music-box': { attack: 0.011, partials: [[1, .46, .72], [2, .24, .95], [4.2, .16, .53], [6.76, .09, .29]] },
};

function synthesize(context, destination, profile, pitch, time, duration, level) {
  const gate = context.createGain();
  gate.connect(destination);
  const longestDecay = Math.max(...profile.partials.map(partial => partial[2]));
  const voices = profile.partials.map(([ratio, weight, decay]) => {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const peak = time + profile.attack;
    oscillator.frequency.value = pitch * ratio;
    envelope.gain.setValueAtTime(0, time);
    envelope.gain.linearRampToValueAtTime(level * weight, peak);
    // Extend the main decay and keep the faster loss of bright partials.
    const tail = (duration - profile.attack) * decay / longestDecay;
    const end = peak + tail;
    envelope.gain.exponentialRampToValueAtTime(level * weight * 0.20, peak + tail * 0.38);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    envelope.gain.linearRampToValueAtTime(0, end + 0.008);
    oscillator.connect(envelope).connect(gate);
    oscillator.start(time);
    oscillator.stop(end + 0.009);
    return { oscillator, envelope };
  });

  const note = { gate, voices, remaining: voices.length };
  for (const { oscillator, envelope } of voices) {
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
      if (--note.remaining === 0) {
        gate.disconnect();
        soundingNotes.delete(note);
        if (retiringNote === note) retiringNote = null;
      }
    };
  }
  return note;
}

function releaseNote(note) {
  if (note.releasing) return;
  note.releasing = true;
  const time = audio.currentTime;
  const end = time + (audio.state === 'running' ? 0.024 : 0);
  note.gate.gain.setValueAtTime(1, time);
  note.gate.gain.linearRampToValueAtTime(0, end);
}

function stopNotes() {
  for (const note of soundingNotes) releaseNote(note);
}

function playTone(midi, time, duration, level) {
  if (soundingNotes.size >= MAX_SOUNDING_NOTES) {
    const oldest = soundingNotes.values().next().value;
    soundingNotes.delete(oldest);
    if (retiringNote) retiringNote.gate.disconnect();
    retiringNote = oldest;
    releaseNote(oldest);
  }
  // Four sounding notes and one short release keep the mix below clipping.
  soundingNotes.add(synthesize(audio, master, INSTRUMENTS[selectedInstrument],
    frequency(midi), time, duration, level));
}

function shapeVolume(size) {
  const amount = clamp((size - 22) / 165, 0, 1);
  return 0.16 + 0.33 * amount * amount * (3 - 2 * amount);
}

function presentationTime(time) {
  // The audio render clock and animation clock have different origins.
  // When available, the output timestamp relates them at the speakers.
  const now = performance.now();
  const output = audio.getOutputTimestamp?.();
  if (output?.performanceTime > 0) {
    return clamp(output.performanceTime + (time - output.contextTime) * 1000, now, now + 85);
  }
  return now + Math.max(0, time - audio.currentTime) * 1000;
}

function hear(item, duration = 0.38 + NOTE_EXTENSION) {
  lastPlayed = item;
  const running = audio?.state === 'running';
  const time = running ? audio.currentTime + 0.006 : 0;
  const start = running ? presentationTime(time) : performance.now();
  highlighted = { item, start };
  noteMotions.set(item, { start, carry: noteReaction(item, start) });
  item.labelFrom = start;
  item.labelUntil = start + 1350;
  scheduleFrame();
  if (!running) return;
  fadeTrail();
  playTone(SHAPES[item.name].midi, time, duration, shapeVolume(item.loudnessSize));
}

function melody() {
  return edits.filter(item => item.kind === 'shape');
}

function redrawControls() {
  const count = melody().length;
  get('note-count').textContent = `${count} ${count === 1 ? 'note' : 'notes'}`;
  get('play').disabled = !count || playing;
  get('pause').disabled = !playing;
  get('edit-note').disabled = !count;
  get('undo').disabled = !history.length;
  get('clear').disabled = !edits.length && !active?.points?.length;
  get('prompt').hidden = Boolean(edits.length || active?.points?.length > 1);
}

function pausePlayback(reset = false, fade = true) {
  transportVersion++;
  playing = false;
  clearTimeout(playbackTimer);
  if (reset) sequenceIndex = 0;
  if (fade) stopNotes();
  highlighted = null;
  redrawControls();
  scheduleFrame();
}

function nextBeat(due) {
  if (!playing) return;
  const notes = melody();
  if (!notes.length || (sequenceIndex >= notes.length && !loop.checked)) {
    pausePlayback(true, false);
    return;
  }
  sequenceIndex %= notes.length;
  const beat = 60_000 / Number(tempo.value);
  hear(notes[sequenceIndex++], Math.min(0.55, beat * 0.83 / 1000) + NOTE_EXTENSION);
  // Keep a stable beat and skip catch-up bursts if the browser is busy.
  const now = performance.now();
  const next = due < now - beat / 2 ? now + beat : due + beat;
  playbackTimer = setTimeout(() => nextBeat(next), Math.max(0, next - now));
}

get('play').addEventListener('click', async () => {
  if (!melody().length || playing) return;
  const version = ++transportVersion;
  await startAudio();
  if (version !== transportVersion || document.hidden) return;
  playing = true;
  redrawControls();
  nextBeat(performance.now());
});
get('pause').addEventListener('click', () => pausePlayback());

for (const button of instrumentButtons) {
  button.addEventListener('click', async () => {
    selectedInstrument = button.dataset.instrument;
    for (const option of instrumentButtons) option.setAttribute('aria-pressed', option === button);
    const version = ++sampleVersion;
    const running = await startAudio();
    if (running && version === sampleVersion && !document.hidden) {
      playTone(64, audio.currentTime + 0.006, 0.48, 0.26);
    }
  });
}

function colorAt(y) {
  return COLORS[Math.round(clamp(y / height, 0, 1) * (COLORS.length - 1))];
}

function scheduleFrame() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(render);
}

function softPath(path, points, close = false) {
  if (!points.length) return;
  path.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    path.quadraticCurveTo(points[i].x, points[i].y,
      (points[i].x + points[i + 1].x) / 2, (points[i].y + points[i + 1].y) / 2);
  }
  const end = points.at(-1);
  path.lineTo(end.x, end.y);
  if (close) path.closePath();
}

// The filled ribbon uses the same speed samples as audio. Completed ribbons
// cache their paths and gradients, so animation can reuse their geometry.
function prepareTrail(item) {
  const points = item.points;
  const path = new Path2D();
  if (points.length < 2) return { path, paint: colorAt(points[0]?.y ?? 0) };
  const left = [];
  const right = [];
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const from = points[Math.max(0, i - 1)];
    const to = points[Math.min(points.length - 1, i + 1)];
    const length = pointDistance(from, to) || 1;
    const radius = (i === 0 || i === points.length - 1 ? 0.65 : 1.55 + current.speed * 4.5) * item.weight;
    const dx = (to.y - from.y) * radius / length;
    const dy = (from.x - to.x) * radius / length;
    left.push({ x: current.x + dx, y: current.y + dy });
    right.push({ x: current.x - dx, y: current.y - dy });
  }
  softPath(path, [...left, ...right.reverse()], true);
  const paint = ctx.createLinearGradient(0, item.gradientTop, 0, item.gradientTop + item.gradientHeight);
  COLORS.forEach((color, i) => paint.addColorStop(i / (COLORS.length - 1), color));
  return { path, paint };
}

function drawTrail(item, now, alpha = 1) {
  const { path, paint } = item.rendered || prepareTrail(item);
  ctx.save();
  const drift = !motion.checked && item !== active ? Math.sin(now / 1250 + item.created / 700) : 0;
  ctx.translate(drift * 0.9, drift * 1.9);
  const wave = !motion.checked && item !== active ? Math.cos(now / 1650 + item.created / 950) : 0;
  // A tiny shear travels through the ribbon without changing its stored path.
  ctx.transform(1, wave * 0.004, drift * 0.004, 1, 0, 0);
  ctx.globalAlpha = alpha * (0.78 + drift * 0.075);
  ctx.fillStyle = paint;
  ctx.fill(path);
  ctx.restore();
}

function traceShape(pen, path, scale = 1) {
  pen.beginPath();
  for (const [index, point] of path.entries()) {
    if (index === 0) pen.moveTo(point.x * scale, point.y * scale);
    else pen.lineTo(point.x * scale, point.y * scale);
  }
  pen.closePath();
}

function paintShape(pen, name, ripple = 0) {
  const shape = SHAPES[name];
  pen.fillStyle = shape.color;
  pen.strokeStyle = shape.color;
  pen.lineWidth = 0.047;
  pen.lineJoin = 'round';
  traceShape(pen, shape.path);
  if (name === 'double') {
    pen.stroke();
    traceShape(pen, shape.path, 0.62 + 0.19 * Math.sin(ripple * Math.PI) ** 2);
    pen.stroke();
  } else {
    pen.fill();
  }
}

function noteReaction(item, now) {
  const motion = noteMotions.get(item);
  if (!motion) return { spring: 0, jump: 0, ripple: 0 };
  const age = now - motion.start;
  if (age < 0) return motion.carry;
  const t = clamp(age / 650, 0, 1);
  const carry = (1 - clamp(age / 62, 0, 1)) ** 2;
  return {
    spring: Math.sin(t * Math.PI * 3) * (1 - t) ** 3 + motion.carry.spring * carry,
    jump: Math.sin(Math.PI * t) * (1 - t) ** 2 + motion.carry.jump * carry,
    ripple: t < 1 ? t : 0,
  };
}

function pose(item, now) {
  const time = (now - item.created) / 1000;
  const transition = motion.checked ? 1 : clamp(time / 0.32, 0, 1);
  const progress = transition * (2 - transition);
  const baseScale = 0.87 + progress * 0.13;
  const result = { x: item.x, y: item.y, angle: item.angle, scaleX: baseScale, scaleY: baseScale,
    progress, ripple: 0 };
  if (motion.checked) return result;

  const wave = Math.sin(time * 1.65);
  switch (item.name) {
    case 'circle': result.y -= Math.abs(wave) * 2.3; break;
    case 'square': result.angle += time * 0.09; break;
    case 'triangle': result.x += wave * 2; result.angle += wave * 0.05; break;
    case 'diamond': result.y += wave * 2.5; break;
    case 'star': result.scaleX *= 1 + wave * 0.022; result.scaleY *= 1 + wave * 0.022; break;
    case 'heart': result.scaleX *= 1 + wave * 0.014; result.scaleY *= 1 + wave * 0.014; break;
    case 'plus': result.angle -= time * 0.08; break;
  }

  const { spring, jump, ripple } = noteReaction(item, now);
  result.y -= Math.min(32, item.size * 0.30) * jump * 2.6;
  result.scaleX *= 1 - spring * 0.19 + jump * 0.15;
  result.scaleY *= 1 + spring * 0.35 + jump * 0.19;
  if (item.name === 'square' || item.name === 'plus') result.angle += spring * 0.33;
  if (item.name === 'triangle' || item.name === 'diamond') result.x += spring * 7;
  if (item.name === 'heart' || item.name === 'star') {
    result.scaleX *= 1 + jump * 0.21;
    result.scaleY *= 1 + jump * 0.21;
  }
  if (item.name === 'double') result.ripple = ripple;
  return result;
}

function drawShape(item, now) {
  const animation = pose(item, now);
  const { progress } = animation;
  if (progress < 1) {
    for (const sketch of item.sketches) drawTrail(sketch, now, 1 - progress);
  }
  ctx.save();
  ctx.globalAlpha = progress;
  ctx.translate(animation.x, animation.y);
  ctx.rotate(animation.angle);
  ctx.scale(item.size * animation.scaleX, item.size * animation.scaleY);
  paintShape(ctx, item.name, animation.ripple);
  ctx.restore();

  if (now >= item.labelFrom && now < item.labelUntil && progress > 0.4) {
    const { note, solfege } = SHAPES[item.name];
    const label = `${solfege} · ${note}`;
    ctx.font = '600 12px system-ui';
    const box = ctx.measureText(label).width + 12;
    const x = clamp(animation.x, box / 2 + 4, width - box / 2 - 4);
    const y = Math.max(17, animation.y - item.size * 0.58 - 9);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fffcf4';
    ctx.fillRect(x - box / 2, y - 9, box, 18);
    ctx.fillStyle = '#26242c';
    ctx.fillText(label, x, y);
  }
}

function render(now) {
  frame = 0;
  updateKeyboard(now);
  ctx.clearRect(0, 0, width, height);
  for (const item of edits) {
    if (item.kind === 'shape') drawShape(item, now);
    else drawTrail(item, now);
  }
  if (active?.kind === 'trail') drawTrail(active, now);
  for (let i = particles.length - 1; i >= 0; i--) {
    const particle = particles[i];
    const age = (now - particle.time) / 520;
    if (age >= 1 || motion.checked) { particles.splice(i, 1); continue; }
    ctx.globalAlpha = Math.sin(Math.PI * clamp(age, 0, 1)) * 0.55;
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x + particle.dx * age, particle.y - 13 * age, particle.size, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const indicator = erasing ? eraserCursor ?? cursor : cursor;
  if (indicator) {
    ctx.beginPath();
    ctx.arc(indicator.x, indicator.y, erasing ? ERASER_RADIUS : 5.5, 0, TAU);
    ctx.strokeStyle = '#273db4';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  const labelsVisible = edits.some(item => item.labelUntil > now);
  if (arrows.size || particles.length || labelsVisible || (!motion.checked && (active || edits.length))) {
    scheduleFrame();
  }
}

function resize() {
  const nextWidth = surface.clientWidth;
  const nextHeight = surface.clientHeight;
  if (!nextWidth || !nextHeight) return;
  const dpr = Math.min(devicePixelRatio || 1, 3, Math.sqrt(10_000_000 / (nextWidth * nextHeight)));
  const pixelsWide = Math.round(nextWidth * dpr);
  const pixelsHigh = Math.round(nextHeight * dpr);
  if (width === nextWidth && height === nextHeight &&
      canvas.width === pixelsWide && canvas.height === pixelsHigh) return;
  finishStroke({ recognize: false });
  resizeBasis ??= { width: nextWidth, height: nextHeight };
  const newScale = Math.min(nextWidth / resizeBasis.width, nextHeight / resizeBasis.height);
  const nextProjection = { scale: newScale, x: (nextWidth - resizeBasis.width * newScale) / 2,
    y: (nextHeight - resizeBasis.height * newScale) / 2 };
  const scale = newScale / projection.scale;
  const offsetX = nextProjection.x - projection.x * scale;
  const offsetY = nextProjection.y - projection.y * scale;
  projection = nextProjection;
  width = nextWidth;
  height = nextHeight;
  canvas.width = pixelsWide;
  canvas.height = pixelsHigh;
  ctx.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
  // A single scale for both axes preserves proportions when the viewport changes.
  const move = point => {
    point.x = point.x * scale + offsetX;
    point.y = point.y * scale + offsetY;
  };
  const allItems = new Set([...edits, ...history.flat()]);
  const movedStrokes = new Set();
  for (const item of allItems) {
    if (item.kind === 'shape') {
      move(item);
      item.size *= scale;
    }
    for (const stroke of item.kind === 'shape' ? item.sketches : [item]) {
      if (movedStrokes.has(stroke)) continue;
      movedStrokes.add(stroke);
      stroke.points.forEach(move);
      stroke.weight *= scale;
      stroke.gradientTop = stroke.gradientTop * scale + offsetY;
      stroke.gradientHeight *= scale;
      stroke.rendered = prepareTrail(stroke);
    }
  }
  if (cursor) move(cursor);
  eraserCursor = null;
  particles.length = 0;
  scheduleFrame();
}

function shapeHit(item, point, now, padding = 0) {
  const { x, y, angle, scaleX, scaleY } = pose(item, now);
  const scale = Math.max(scaleX, scaleY);
  if (Math.hypot(point.x - x, point.y - y) > item.size * scale * 0.84 + padding) return false;
  const dx = point.x - x;
  const dy = point.y - y;
  const localX = (dx * Math.cos(angle) + dy * Math.sin(angle)) / (item.size * scaleX);
  const localY = (-dx * Math.sin(angle) + dy * Math.cos(angle)) / (item.size * scaleY);
  const path = new Path2D();
  const outline = SHAPES[item.name].path;
  path.moveTo(outline[0].x, outline[0].y);
  for (const corner of outline.slice(1)) path.lineTo(corner.x, corner.y);
  path.closePath();
  ctx.save();
  ctx.resetTransform();
  ctx.lineWidth = 0.11 + padding * 2 / (item.size * scale);
  ctx.lineJoin = 'round';
  const inside = ctx.isPointInPath(path, localX, localY) || ctx.isPointInStroke(path, localX, localY);
  ctx.restore();
  return inside;
}

function pickShape(point) {
  const now = performance.now();
  for (let index = edits.length - 1; index >= 0; index--) {
    const item = edits[index];
    if (item.kind === 'shape' && shapeHit(item, point, now)) return item;
  }
  return null;
}

function remember(items = [...edits]) {
  history.push(items);
  if (history.length > 40) history.shift();
}

function distanceToSweep(point, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? clamp(((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared, 0, 1) : 0;
  return Math.hypot(point.x - from.x - t * dx, point.y - from.y - t * dy);
}

// Split only the portions of a ribbon touched by the eraser sweep. Sample
// long segments near the sweep so fast mouse movement cannot skip over them.
function eraseTrail(item, from, to) {
  const radius = ERASER_RADIUS + 6 * item.weight;
  const nearby = (a, b) => Math.min(a.x, b.x) <= Math.max(from.x, to.x) + radius &&
    Math.max(a.x, b.x) >= Math.min(from.x, to.x) - radius &&
    Math.min(a.y, b.y) <= Math.max(from.y, to.y) + radius &&
    Math.max(a.y, b.y) >= Math.min(from.y, to.y) - radius;
  const runs = [[]];
  let hit = false;
  const sample = point => {
    if (distanceToSweep(point, from, to) <= radius) {
      hit = true;
      if (runs.at(-1).length) runs.push([]);
    } else {
      runs.at(-1).push(point);
    }
  };
  sample(item.points[0]);
  for (let i = 1; i < item.points.length; i++) {
    const a = item.points[i - 1];
    const b = item.points[i];
    const count = nearby(a, b) ? Math.ceil(pointDistance(a, b) / 3) : 1;
    for (let step = 1; step <= count; step++) {
      const t = step / count;
      sample(step === count ? b : { x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t, speed: a.speed + (b.speed - a.speed) * t });
    }
  }
  if (!hit) return [item];
  return runs.filter(run => run.length > 1).map(run => {
    const fragment = { ...item, points: run.map(point => ({ ...point })), canJoin: false };
    fragment.rendered = prepareTrail(fragment);
    return fragment;
  });
}

function eraseSweep(from, to) {
  const now = performance.now();
  const count = Math.max(1, Math.ceil(pointDistance(from, to) / (ERASER_RADIUS / 2)));
  const centers = Array.from({ length: count + 1 }, (_, i) => ({
    x: from.x + (to.x - from.x) * i / count, y: from.y + (to.y - from.y) * i / count,
  }));
  const remaining = edits.flatMap(item => item.kind === 'shape'
    ? (centers.some(point => shapeHit(item, point, now, ERASER_RADIUS)) ? [] : [item])
    : eraseTrail(item, from, to));
  if (remaining.length === edits.length && remaining.every((item, index) => item === edits[index])) return;
  active.changed = true;
  edits.splice(0, edits.length, ...remaining);
  sequenceIndex = 0;
  redrawControls();
}

function setShape(item, shape, sketches) {
  const placement = edits.indexOf(item);
  if (placement < 0) return;
  const object = { ...shape, kind: 'shape', sketches, loudnessSize: shape.loudnessSize ?? shape.size,
    created: performance.now(), labelUntil: 0 };
  edits[placement] = object;
  sequenceIndex = 0;
  const details = SHAPES[object.name];
  get('status').textContent = `${details.name}, ${details.note}, added to the melody.`;
  hear(object);
  redrawControls();
  scheduleFrame();
}

function beginStroke(point, target = null) {
  if (target) {
    startAudio();
    active = { kind: 'tap', target, point };
    return;
  }
  pausePlayback();
  if (erasing) {
    active = { kind: 'erase', before: [...edits], last: point, changed: false };
    eraseSweep(point, point);
    scheduleFrame();
    return;
  }
  startAudio();
  active = { kind: 'trail', points: [{ ...point, speed: 0 }], created: performance.now(),
    speed: 0, weight: 1, gradientTop: 0, gradientHeight: height };
  redrawControls();
  scheduleFrame();
}

function extendStroke(point) {
  if (!active) return;
  if (active.kind === 'tap') {
    if (pointDistance(active.point, point) < 7) return;
    beginStroke(active.point);
  }
  if (active.kind === 'erase') {
    eraseSweep(active.last, point);
    active.last = point;
    return;
  }
  const previous = active.points.at(-1);
  const distance = pointDistance(point, previous);
  if (distance < 1.8) return;
  const speed = clamp(distance / clamp(point.time - previous.time, 4, 80) / MAX_SPEED, 0, 1);
  active.speed += (speed - active.speed) * 0.36;
  active.points.push({ ...point, speed: active.speed });
  if (mode === 'free') playTrail(point, active.speed);
  if (!motion.checked && point.time - lastParticle > 29 && particles.length < 25) {
    lastParticle = point.time;
    particles.push({ ...point, color: colorAt(point.y), size: 1.6 + active.speed * 2,
      dx: (Math.random() - 0.5) * 18 });
  }
  if (active.points.length === 2) redrawControls();
  scheduleFrame();
}

function finishStroke({ recognize = true, cancel = false } = {}) {
  const captured = pointerId;
  pointerId = null;
  keyboardDrawing = false;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
  fadeTrail();
  if (!active) return;
  const item = active;
  active = null;
  if (item.kind === 'tap') {
    if (!cancel && recognize) {
      pausePlayback();
      hear(item.target);
    }
  } else if (item.kind === 'erase') {
    if (cancel) edits.splice(0, edits.length, ...item.before);
    else if (item.changed) remember(item.before);
  } else if (!cancel && item.points.length === 1) {
    const target = pickShape(item.points[0]);
    if (target) hear(target);
  } else if (!cancel) {
    remember();
    // New ink makes the current framing the reference for future resizes.
    resizeBasis = { width, height };
    projection = { scale: 1, x: 0, y: 0 };
    item.rendered = prepareTrail(item);
    const first = edits.at(-1);
    const matching = recognize && mode === 'shape';
    const shape = matching ? recognizeShape(item.points) : null;
    const joined = matching && !shape && first?.canJoin
      ? (recognizeJoinedShape(first.points, item.points) || recognizePlus(first.points, item.points))
      : null;
    if (isDoubleCircle(first, shape, first?.sketches?.[0]?.points, item.points)) {
      const outer = first.size >= shape.size ? first : shape;
      setShape(first, { ...shape, x: outer.x, y: outer.y, size: outer.size, loudnessSize: outer.loudnessSize ?? outer.size, name: 'double' },
        [...first.sketches, item]);
    } else if (joined) {
      setShape(first, joined, [first, item]);
    } else {
      item.canJoin = matching && !shape;
      edits.push(item);
      if (shape) setShape(item, shape, [item]);
    }
  }
  redrawControls();
  scheduleFrame();
}

function canvasPoint(event, bounds = canvas.getBoundingClientRect()) {
  return { x: clamp(event.clientX - bounds.left, 0, width),
    y: clamp(event.clientY - bounds.top, 0, height), time: event.timeStamp };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointerId !== null) return;
  canvas.focus({ preventScroll: true });
  if (keyboardDrawing) finishStroke();
  arrows.clear();
  cursor = null;
  eraserCursor = erasing ? canvasPoint(event) : null;
  pointerId = event.pointerId;
  if (event.pointerType !== 'mouse') canvas.setPointerCapture(pointerId);
  const point = canvasPoint(event);
  beginStroke(point, erasing ? null : pickShape(point));
});
canvas.addEventListener('pointermove', event => {
  if (!erasing && event.pointerId !== pointerId) return;
  const bounds = canvas.getBoundingClientRect();
  if (erasing) {
    eraserCursor = canvasPoint(event, bounds);
    scheduleFrame();
  }
  if (event.pointerId !== pointerId) return;
  const samples = event.getCoalescedEvents?.() || [];
  for (const sample of samples.length ? samples : [event]) extendStroke(canvasPoint(sample, bounds));
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) finishStroke();
});
canvas.addEventListener('pointerup', event => {
  // Touch release can be the first audio-unlocking gesture on mobile.
  const wasSuspended = audio?.state !== 'running';
  const ready = event.pointerType !== 'mouse' && !erasing ? startAudio() : null;
  if (event.pointerId === pointerId) {
    extendStroke(canvasPoint(event));
    finishStroke();
    const preview = highlighted;
    if (ready && wasSuspended && preview) {
      ready.then(running => {
        if (running && highlighted === preview && !document.hidden) hear(preview.item);
      });
    }
  }
});
canvas.addEventListener('touchend', () => { if (!erasing) startAudio(); }, { passive: true });
canvas.addEventListener('pointerleave', event => {
  eraserCursor = null;
  scheduleFrame();
  if (pointerId === event.pointerId) finishStroke({ recognize: active?.kind !== 'tap' });
});
canvas.addEventListener('pointercancel', event => {
  if (pointerId === event.pointerId) finishStroke({ recognize: false });
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointerId === event.pointerId && !canvas.hasPointerCapture(pointerId)) finishStroke({ recognize: false });
});

function updateKeyboard(now) {
  const elapsed = lastFrame ? clamp(now - lastFrame, 0, 32) : 16;
  lastFrame = now;
  if (!arrows.size || !cursor) return;
  eraserCursor = null;
  let dx = 0;
  let dy = 0;
  for (const key of arrows) {
    dx += directions[key][0];
    dy += directions[key][1];
  }
  const step = elapsed * 0.56 / (Math.hypot(dx, dy) || 1);
  cursor.x = clamp(cursor.x + dx * step, 0, width);
  cursor.y = clamp(cursor.y + dy * step, 0, height);
  if (keyboardDrawing) extendStroke({ ...cursor, time: now });
}

canvas.addEventListener('keydown', event => {
  if (event.key in directions) {
    event.preventDefault();
    if (pointerId !== null) finishStroke({ recognize: false });
    if (!arrows.size) lastFrame = 0;
    cursor ??= { x: width / 2, y: height / 2 };
    arrows.add(event.key);
    scheduleFrame();
  } else if (event.code === 'Space') {
    event.preventDefault();
    if (event.repeat) return;
    if (keyboardDrawing) finishStroke();
    else if (pointerId === null) {
      cursor ??= { x: width / 2, y: height / 2 };
      keyboardDrawing = true;
      beginStroke({ ...cursor, time: performance.now() });
    }
  }
});
window.addEventListener('keyup', event => arrows.delete(event.key));
canvas.addEventListener('blur', () => {
  if (active) finishStroke({ recognize: false });
  arrows.clear();
  cursor = null;
  eraserCursor = null;
  scheduleFrame();
});

function quietPage() {
  if (active) finishStroke({ recognize: false });
  arrows.clear();
  fadeTrail();
  pausePlayback();
}
window.addEventListener('blur', quietPage);
window.addEventListener('pagehide', quietPage);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(frame);
    frame = 0;
    quietPage();
  } else scheduleFrame();
});

function updateModeInstructions() {
  const drawing = mode === 'shape' ? 'Draw a shape. Tap it to replay its note and see it bounce.'
    : 'Drag to draw with sound. Higher strokes play higher notes.';
  get('mode-instructions').textContent = erasing ? 'Drag over artwork to erase it.' : drawing;
}

function setMode(next) {
  if (erasing) setEraser(false);
  if (mode === next) return;
  if (active) finishStroke({ recognize: false });
  mode = next;
  get('shape-mode').setAttribute('aria-pressed', mode === 'shape');
  get('free-mode').setAttribute('aria-pressed', mode === 'free');
  updateModeInstructions();
  get('prompt-title').textContent = mode === 'shape' ? 'Draw your first note' : 'Make a moving trail';
  get('prompt-copy').textContent = mode === 'shape'
    ? 'Try a circle, triangle, or another shape from the guide.'
    : 'Move faster to make a fuller stroke and a louder sound.';
}
get('shape-mode').addEventListener('click', () => setMode('shape'));
get('free-mode').addEventListener('click', () => setMode('free'));
function setEraser(next) {
  if (active) finishStroke({ recognize: false });
  erasing = next;
  eraserCursor = null;
  get('eraser').setAttribute('aria-pressed', erasing);
  canvas.classList.toggle('erasing', erasing);
  updateModeInstructions();
  get('status').textContent = erasing ? 'Eraser selected. Drag over a trail or shape to erase it.' : 'Drawing selected.';
  canvas.focus({ preventScroll: true });
  scheduleFrame();
}
get('eraser').addEventListener('click', () => setEraser(!erasing));
get('undo').addEventListener('click', () => {
  if (active) finishStroke({ cancel: true });
  pausePlayback(true);
  const previous = history.pop();
  if (previous) edits.splice(0, edits.length, ...previous);
  redrawControls();
  scheduleFrame();
});
get('clear').addEventListener('click', () => {
  if (active) finishStroke({ cancel: true });
  if (edits.length) remember();
  edits.length = 0;
  resizeBasis = { width, height };
  projection = { scale: 1, x: 0, y: 0 };
  particles.length = 0;
  pausePlayback(true);
  get('status').textContent = 'Canvas cleared.';
});
function noteName(name) {
  const shape = SHAPES[name];
  return `${shape.name} · ${shape.solfege} (${shape.note})`;
}

function editSelection() {
  return melody()[Number(editTarget.value)];
}

get('edit-note').addEventListener('click', () => {
  const notes = melody();
  if (!notes.length) return;
  pausePlayback();
  editTarget.replaceChildren(...notes.map((item, i) => new Option(`${i + 1}. ${noteName(item.name)}`, i)));
  editTarget.value = Math.max(0, notes.indexOf(lastPlayed));
  editShape.value = editSelection().name;
  editor.showModal();
});
editTarget.addEventListener('change', () => { editShape.value = editSelection().name; });
get('cancel-edit').addEventListener('click', () => editor.close());
get('preview-note').addEventListener('click', async () => {
  const item = editSelection();
  await startAudio();
  if (editor.open && item === editSelection()) hear(item);
});
get('note-form').addEventListener('submit', async event => {
  event.preventDefault();
  const original = editSelection();
  const name = editShape.value;
  if (!original || !SHAPES[name]) return;
  if (original.name === name) {
    editor.close();
    return;
  }
  const ready = startAudio();
  remember();
  const updated = { ...original, name, angle: 0, labelUntil: 0 };
  edits[edits.indexOf(original)] = updated;
  sequenceIndex = 0;
  editor.close();
  get('status').textContent = `Note changed to ${noteName(name)}.`;
  redrawControls();
  scheduleFrame();
  const version = transportVersion;
  await ready;
  if (version === transportVersion && edits.includes(updated) && !document.hidden) hear(updated);
});

volume.addEventListener('input', () => {
  get('volume-value').value = `${volume.value}%`;
  if (audio) master.gain.setTargetAtTime(MAX_VOLUME * volume.value / 100, audio.currentTime, 0.035);
});
tempo.addEventListener('input', () => { get('tempo-value').value = `${tempo.value} BPM`; });
motion.addEventListener('change', scheduleFrame);
systemMotion.addEventListener('change', event => { motion.checked = event.matches; scheduleFrame(); });

for (const [name, shape] of Object.entries(SHAPES)) {
  editShape.add(new Option(noteName(name), name));
  const row = document.createElement('li');
  const icon = document.createElement('canvas');
  icon.width = icon.height = 80;
  icon.setAttribute('aria-hidden', 'true');
  const pen = icon.getContext('2d');
  pen.translate(40, 40);
  pen.scale(53, 53);
  paintShape(pen, name);
  const title = document.createElement('strong');
  title.textContent = shape.name;
  const note = document.createElement('span');
  note.textContent = `${shape.note} · ${shape.solfege}`;
  row.append(icon, title, note);
  get('shape-guide').append(row);
}

resize();
new ResizeObserver(resize).observe(surface);
window.addEventListener('resize', resize);
