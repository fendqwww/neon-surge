// Ввод: клавиатура, плавающий тач-джойстик, геймпад
export const input = {
  mx: 0, my: 0,
  dashQ: false, surgeQ: false, pauseQ: false,
  keys: Object.create(null),
  touchMode: false,
  joy: { active: false, id: null, ox: 0, oy: 0, x: 0, y: 0, vx: 0, vy: 0 },
  enabled: false,
  lastPad: { a: false, b: false, start: false },
  usingPad: false,
};

const JOY_R = 58;
let joyEl, knobEl;

export function initInput(surface, onAnyGesture) {
  joyEl = document.getElementById('joy');
  knobEl = joyEl.querySelector('.knob');

  window.addEventListener('keydown', (e) => {
    onAnyGesture();
    const c = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(c) && input.enabled) e.preventDefault();
    if (e.repeat) return;
    input.keys[c] = true;
    if (!input.enabled) return;
    if (c === 'Space' || c === 'ShiftLeft' || c === 'ShiftRight') input.dashQ = true;
    if (c === 'KeyE' || c === 'KeyQ') input.surgeQ = true;
    if (c === 'Escape' || c === 'KeyP') input.pauseQ = true;
  });
  window.addEventListener('keyup', (e) => { input.keys[e.code] = false; });
  window.addEventListener('blur', () => { input.keys = Object.create(null); releaseJoy(); });

  surface.addEventListener('pointerdown', (e) => {
    onAnyGesture();
    if (e.pointerType === 'touch' && !input.touchMode) {
      input.touchMode = true;
      document.body.classList.add('touch');
    }
    if (!input.enabled || input.joy.active) return;
    e.preventDefault();
    const j = input.joy;
    j.active = true; j.id = e.pointerId;
    j.ox = j.x = e.clientX; j.oy = j.y = e.clientY;
    j.vx = j.vy = 0;
    try { surface.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    showJoy();
  }, { passive: false });

  surface.addEventListener('pointermove', (e) => {
    const j = input.joy;
    if (!j.active || e.pointerId !== j.id) return;
    e.preventDefault();
    j.x = e.clientX; j.y = e.clientY;
    let dx = j.x - j.ox, dy = j.y - j.oy;
    const d = Math.hypot(dx, dy);
    if (d > JOY_R) {
      // база джойстика тянется за пальцем
      j.ox = j.x - dx / d * JOY_R; j.oy = j.y - dy / d * JOY_R;
      dx = j.x - j.ox; dy = j.y - j.oy;
    }
    const m = Math.min(d, JOY_R) / JOY_R;
    const dz = 0.14;
    const mag = m < dz ? 0 : Math.min(1, (m - dz) / (1 - dz) * 1.15);
    const len = Math.hypot(dx, dy) || 1;
    j.vx = dx / len * mag; j.vy = dy / len * mag;
    showJoy();
  }, { passive: false });

  const end = (e) => {
    if (e.pointerId === input.joy.id) releaseJoy();
  };
  surface.addEventListener('pointerup', end);
  surface.addEventListener('pointercancel', end);
  surface.addEventListener('lostpointercapture', end);

  // отключаем жесты масштабирования iOS
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  document.addEventListener('contextmenu', (e) => e.preventDefault());
}

function showJoy() {
  const j = input.joy;
  joyEl.style.display = 'block';
  joyEl.style.transform = `translate(${j.ox}px, ${j.oy}px)`;
  knobEl.style.transform = `translate(${j.x - j.ox}px, ${j.y - j.oy}px)`;
}

export function releaseJoy() {
  const j = input.joy;
  j.active = false; j.id = null; j.vx = j.vy = 0;
  if (joyEl) joyEl.style.display = 'none';
}

export function resetInput() {
  input.dashQ = input.surgeQ = input.pauseQ = false;
  input.keys = Object.create(null);
  releaseJoy();
}

export function pollInput() {
  const k = input.keys;
  let x = 0, y = 0;
  if (k.KeyA || k.ArrowLeft) x -= 1;
  if (k.KeyD || k.ArrowRight) x += 1;
  if (k.KeyW || k.ArrowUp) y -= 1;
  if (k.KeyS || k.ArrowDown) y += 1;
  if (x || y) { const l = Math.hypot(x, y); x /= l; y /= l; }
  if (input.joy.active) { x = input.joy.vx; y = input.joy.vy; }

  // геймпад
  const pads = navigator.getGamepads ? navigator.getGamepads() : null;
  if (pads) {
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      const m = Math.hypot(ax, ay);
      if (m > 0.2) { x = ax; y = ay; if (m > 1) { x /= m; y /= m; } input.usingPad = true; }
      const a = !!(p.buttons[0] && p.buttons[0].pressed) || !!(p.buttons[5] && p.buttons[5].pressed);
      const b = !!(p.buttons[1] && p.buttons[1].pressed) || !!(p.buttons[3] && p.buttons[3].pressed);
      const st = !!(p.buttons[9] && p.buttons[9].pressed);
      if (a && !input.lastPad.a) input.dashQ = true;
      if (b && !input.lastPad.b) input.surgeQ = true;
      if (st && !input.lastPad.start) input.pauseQ = true;
      input.lastPad = { a, b, start: st };
      break;
    }
  }
  input.mx = x; input.my = y;
}

// Для меню: опрос кнопок геймпада (A — подтвердить, B — назад)
export function padMenuButtons() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : null;
  if (!pads) return null;
  for (const p of pads) {
    if (!p || !p.connected) continue;
    return {
      a: !!(p.buttons[0] && p.buttons[0].pressed),
      b: !!(p.buttons[1] && p.buttons[1].pressed),
      up: !!(p.buttons[12] && p.buttons[12].pressed) || (p.axes[1] || 0) < -0.6,
      down: !!(p.buttons[13] && p.buttons[13].pressed) || (p.axes[1] || 0) > 0.6,
      left: !!(p.buttons[14] && p.buttons[14].pressed) || (p.axes[0] || 0) < -0.6,
      right: !!(p.buttons[15] && p.buttons[15].pressed) || (p.axes[0] || 0) > 0.6,
      start: !!(p.buttons[9] && p.buttons[9].pressed),
    };
  }
  return null;
}
