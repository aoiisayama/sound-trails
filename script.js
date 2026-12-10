'use strict';

// Palette goes from the top of the canvas to the bottom.
const COLORS = ['#ff527d', '#ff805d', '#ffbd70', '#fff1a8', '#81ebd4', '#59beff', '#797eff', '#bb82ff'];
const SCALE = [48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72]; // C major pentatonic, MIDI notes
const MIN_WIDTH = 2;
const MAX_WIDTH = 12;
const MAX_SPEED = 1.25; // CSS pixels per millisecond
const MAX_VOLUME = 0.24;
const OVERTONE_GAIN = 0.14;
const GLOW_LAYERS = [[26, 0.017], [22, 0.021], [18, 0.028], [14, 0.038],
  [10, 0.055], [7, 0.075], [4, 0.11], [2, 0.16]];
const MAX_CANVAS_PIXELS = 12_000_000;

const canvas = document.querySelector('#art');
const surface = document.querySelector('#surface');
const ctx = canvas.getContext('2d');
const cursor = document.querySelector('#cursor');
const prompt = document.querySelector('#prompt');
const volume = document.querySelector('#volume');
const brightness = document.querySelector('#brightness');
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const palette = COLORS.map(color => [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16)));
const rgb = channels => `rgb(${channels.map(Math.round).join(', ')})`;
const stops = COLORS.map((_, index) => `${rgb(palette[index])} ${index * 100 / (COLORS.length - 1)}%`);
surface.style.setProperty('--pitch-gradient', `linear-gradient(to bottom, ${stops.join(', ')})`);

let width = 0;
let height = 0;
let trailGradient;
let coreGradient;
let resizeSource;
let pointerId = null;
let previous = null;
let direction = null;
let speed = 0;
let keyboardDrawing = false;
let virtual = null;
let frame = 0;
let lastFrame = 0;
const arrows = new Set();
const directions = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

let audio;
let master;
let voice;
let tone;
let harmonic;

// Browsers permit audio initialization once the participant clicks or presses Space.
function startAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  if (!audio) {
    audio = new Audio();
    master = audio.createGain();
    voice = audio.createGain();
    tone = audio.createOscillator();
    harmonic = audio.createOscillator();
    const overtone = audio.createGain();
    tone.type = 'sine';
    harmonic.type = 'sine';
    overtone.gain.value = OVERTONE_GAIN;
    voice.gain.value = 0;
    master.gain.value = MAX_VOLUME * volume.value / 100;
    tone.connect(voice);
    harmonic.connect(overtone).connect(voice);
    voice.connect(master).connect(audio.destination);
    tone.start();
    harmonic.start();
  }
  if (audio.state !== 'running') audio.resume().catch(() => {});
}

function playAt(point, energy) {
  // A browser may suspend audio when the page is hidden or interrupted.
  if (audio?.state !== 'running') return;
  const index = Math.round((1 - point.y / height) * (SCALE.length - 1));
  const frequency = 440 * 2 ** ((SCALE[index] - 69) / 12);
  const now = audio.currentTime;
  // Glide between scale notes and ease the gain to prevent clicks.
  tone.frequency.setTargetAtTime(frequency, now, 0.025);
  harmonic.frequency.setTargetAtTime(frequency * 2, now, 0.025);
  voice.gain.setTargetAtTime(0.08 + energy * 0.59, now, 0.045);
}

function fadeSound() {
  if (!audio) return;
  const now = audio.currentTime;
  if (audio.state === 'running') {
    voice.gain.setTargetAtTime(0, now, 0.045);
  } else {
    // Discard a stale note before a paused audio clock starts ticking again.
    voice.gain.cancelScheduledValues(now);
    voice.gain.setValueAtTime(0, now);
  }
}

let idleTimer;
function scheduleSilence() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(fadeSound, 100);
}

function resize() {
  const nextWidth = surface.clientWidth;
  const nextHeight = surface.clientHeight;
  if (!nextWidth || !nextHeight) return;
  // Keep high-density screens sharp while bounding the size of the backing canvas.
  const dpr = Math.min(window.devicePixelRatio || 1, 3,
    Math.sqrt(MAX_CANVAS_PIXELS / (nextWidth * nextHeight)));
  const pixelWidth = Math.round(nextWidth * dpr);
  const pixelHeight = Math.round(nextHeight * dpr);
  if (width === nextWidth && height === nextHeight &&
      canvas.width === pixelWidth && canvas.height === pixelHeight) return;
  stopDrawing();
  // Keep the original pixels until new ink is added. Each resize uses the
  // same source, so rotating back restores its original size and sharpness.
  if (prompt.hidden && !resizeSource) {
    const image = document.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    image.getContext('2d').drawImage(canvas, 0, 0);
    resizeSource = { image, width, height };
  }
  if (virtual) {
    virtual.x *= nextWidth / width;
    virtual.y *= nextHeight / height;
  }
  width = nextWidth;
  height = nextHeight;
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  trailGradient = ctx.createLinearGradient(0, 0, 0, height);
  coreGradient = ctx.createLinearGradient(0, 0, 0, height);
  palette.forEach((channels, index) => {
    const position = index / (palette.length - 1);
    trailGradient.addColorStop(position, rgb(channels));
    coreGradient.addColorStop(position, rgb(channels.map(channel => channel + (255 - channel) * 0.52)));
  });
  if (resizeSource) {
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min(width / resizeSource.width, height / resizeSource.height);
    const artWidth = resizeSource.width * scale;
    const artHeight = resizeSource.height * scale;
    ctx.drawImage(resizeSource.image, (width - artWidth) / 2, (height - artHeight) / 2,
      artWidth, artHeight);
  }
  if (virtual && !cursor.hidden) showCursor();
}

function colorAt(y) {
  const position = clamp(y / height, 0, 1) * (COLORS.length - 1);
  const first = Math.floor(position);
  const second = Math.min(first + 1, COLORS.length - 1);
  const mix = position - first;
  return rgb(palette[first].map((channel, index) =>
    channel + (palette[second][index] - channel) * mix));
}

function drawSegment(from, to, lineWidth, distance) {
  // A vertical gradient spans every palette stop crossed by this segment.
  ctx.lineCap = 'round';
  ctx.strokeStyle = trailGradient;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  // Follow the previous heading into a turn while still reaching each sample.
  // On sharp reversals use a straight segment to avoid overshooting the pointer.
  if (direction && direction.x * (to.x - from.x) + direction.y * (to.y - from.y) > 0) {
    const reach = Math.min(distance / 2, direction.distance / 2);
    ctx.quadraticCurveTo(from.x + direction.x * reach, from.y + direction.y * reach,
      to.x, to.y);
  } else {
    ctx.lineTo(to.x, to.y);
  }
  // A faint falloff surrounds the saturated trail and its narrow, bright core.
  for (const [extra, opacity] of GLOW_LAYERS) {
    ctx.lineWidth = lineWidth + extra;
    ctx.globalAlpha = opacity;
    ctx.stroke();
  }
  ctx.globalAlpha = 0.96;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.strokeStyle = coreGradient;
  ctx.lineWidth = lineWidth * 0.42;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function beginStroke(point) {
  startAudio();
  previous = point;
  speed = 0;
}

function extendStroke(point) {
  if (!previous) return;
  const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
  if (!distance) return;
  const elapsed = clamp(point.time - previous.time, 4, 65);
  const nextSpeed = clamp(distance / elapsed / MAX_SPEED, 0, 1);
  speed += (nextSpeed - speed) * 0.45;
  const lineWidth = MIN_WIDTH + speed * (MAX_WIDTH - MIN_WIDTH);
  drawSegment(previous, point, lineWidth, distance);
  direction = { x: (point.x - previous.x) / distance, y: (point.y - previous.y) / distance, distance };
  resizeSource = null;
  prompt.hidden = true;
  previous = point;
  return true;
}

function soundForLatestPoint() {
  playAt(previous, speed);
  scheduleSilence();
}

function stopDrawing() {
  const captured = pointerId;
  pointerId = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) {
    canvas.releasePointerCapture(captured);
  }
  keyboardDrawing = false;
  previous = null;
  direction = null;
  clearTimeout(idleTimer);
  fadeSound();
}

function pointerPoint(event, bounds) {
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, time: event.timeStamp };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointerId !== null) return;
  canvas.focus({ preventScroll: true });
  stopDrawing();
  arrows.clear();
  cursor.hidden = true;
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  beginStroke(pointerPoint(event, canvas.getBoundingClientRect()));
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointerId) return;
  const bounds = canvas.getBoundingClientRect();
  const samples = event.getCoalescedEvents?.() || [];
  let moved = false;
  for (const sample of samples.length ? samples : [event]) {
    const point = pointerPoint(sample, bounds);
    const outside = point.x < 0 || point.x > width || point.y < 0 || point.y > height;
    point.x = clamp(point.x, 0, width);
    point.y = clamp(point.y, 0, height);
    if (extendStroke(point)) moved = true;
    if (outside) {
      stopDrawing();
      return;
    }
  }
  // Render every pointer sample, but schedule audio once per delivered event.
  if (moved) soundForLatestPoint();
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId === pointerId) stopDrawing();
  // Some mobile browsers allow Web Audio to start only after touch release.
  if (event.pointerType !== 'mouse' && audio && audio.state !== 'running') startAudio();
});

for (const name of ['pointercancel', 'lostpointercapture', 'pointerleave']) {
  canvas.addEventListener(name, event => {
    if (event.pointerId === pointerId) stopDrawing();
  });
}
canvas.addEventListener('touchend', () => {
  if (audio && audio.state !== 'running') startAudio();
}, { passive: true });

function showCursor() {
  if (!virtual) virtual = { x: width / 2, y: height / 2 };
  cursor.hidden = false;
  cursor.style.left = `${virtual.x}px`;
  cursor.style.top = `${virtual.y}px`;
  cursor.style.backgroundColor = colorAt(virtual.y);
}

function moveWithKeys(now) {
  frame = 0;
  if (!arrows.size) return;
  const elapsed = lastFrame ? clamp(now - lastFrame, 1, 32) : 16;
  lastFrame = now;
  let dx = 0;
  let dy = 0;
  for (const key of arrows) {
    dx += directions[key][0];
    dy += directions[key][1];
  }
  const step = elapsed * 0.66 / (Math.hypot(dx, dy) || 1);
  virtual.x = clamp(virtual.x + dx * step, 0, width);
  virtual.y = clamp(virtual.y + dy * step, 0, height);
  showCursor();
  if (keyboardDrawing && extendStroke({ ...virtual, time: now })) soundForLatestPoint();
  frame = requestAnimationFrame(moveWithKeys);
}

canvas.addEventListener('keydown', event => {
  if (event.key in directions) {
    event.preventDefault();
    if (pointerId !== null) stopDrawing();
    showCursor();
    arrows.add(event.key);
    if (!frame) {
      lastFrame = 0;
      frame = requestAnimationFrame(moveWithKeys);
    }
  } else if (event.code === 'Space') {
    event.preventDefault();
    if (event.repeat) return;
    if (keyboardDrawing || pointerId !== null) {
      stopDrawing();
    } else {
      showCursor();
      keyboardDrawing = true;
      beginStroke({ ...virtual, time: performance.now() });
    }
  }
});

window.addEventListener('keyup', event => arrows.delete(event.key));
function leaveCanvas() {
  stopDrawing();
  arrows.clear();
  cursor.hidden = true;
}
canvas.addEventListener('blur', leaveCanvas);
window.addEventListener('blur', leaveCanvas);
window.addEventListener('pagehide', leaveCanvas);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) leaveCanvas();
});

document.querySelector('#clear').addEventListener('click', () => {
  stopDrawing();
  resizeSource = null;
  ctx.clearRect(0, 0, width, height);
  prompt.hidden = false;
});

volume.addEventListener('input', () => {
  document.querySelector('#volume-value').value = `${volume.value}%`;
  if (audio) master.gain.setTargetAtTime(MAX_VOLUME * volume.value / 100, audio.currentTime, 0.035);
});
brightness.addEventListener('input', () => {
  document.querySelector('#brightness-value').value = `${brightness.value}%`;
  canvas.style.opacity = brightness.value / 100;
});

resize();
new ResizeObserver(resize).observe(surface);
window.addEventListener('resize', resize);
