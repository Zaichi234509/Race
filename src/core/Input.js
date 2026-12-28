import { clamp, damp } from './math.js';

/**
 * Aggregates keyboard, gamepad and on-screen touch input into one control
 * state, and dispatches edge-triggered hotkeys.
 */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set(); // edge-triggered this frame
    this.handlers = new Map();
    this.touch = {
      steer: 0,
      throttle: 0,
      brake: 0,
      handbrake: false,
      lookBack: false,
      active: false,
    };
    this.orbit = { dx: 0, dy: 0, dragging: false };
    this.pointer = { x: 0, y: 0, down: false, ndcX: 0, ndcY: 0 };
    this.gamepadIndex = null;
    this.usingGamepad = false;
    this.usingTouch = false;
    this.enabled = true;

    this._steer = 0;
    this._throttle = 0;
    this._brake = 0;

    this._onKeyDown = (e) => {
      if (!this.enabled) return;
      const code = e.code;
      // Stop the browser from scrolling / tabbing away mid-race.
      if (
        [
          'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab',
          'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Slash', 'Quote',
        ].includes(code)
      ) {
        e.preventDefault();
      }
      if (!this.keys.has(code)) this.pressed.add(code);
      this.keys.add(code);
      this.usingTouch = false;
      this._fire(code, e);
    };
    this._onKeyUp = (e) => {
      this.keys.delete(e.code);
    };
    this._onBlur = () => {
      this.keys.clear();
      this.orbit.dragging = false;
      this.pointer.down = false;
    };

    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);

    // Mouse orbit / photo-mode look.
    const onDown = (e) => {
      if (e.button !== 0) return;
      this.orbit.dragging = true;
      this.pointer.down = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    };
    const onMove = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      if (!this.orbit.dragging) return;
      this.orbit.dx += (e.clientX - this._lastX) / rect.width;
      this.orbit.dy += (e.clientY - this._lastY) / rect.height;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
    };
    const onUp = () => {
      this.orbit.dragging = false;
      this.pointer.down = false;
    };
    this.canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadIndex = e.gamepad.index;
    });
    window.addEventListener('gamepaddisconnected', () => {
      this.gamepadIndex = null;
      this.usingGamepad = false;
    });
  }

  /** Register an edge-triggered handler for a KeyboardEvent.code. */
  bind(code, fn) {
    if (!this.handlers.has(code)) this.handlers.set(code, []);
    this.handlers.get(code).push(fn);
  }

  _fire(code, e) {
    const list = this.handlers.get(code);
    if (list) for (const fn of list) fn(e);
  }

  /** True once per physical press. */
  consume(code) {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  wasPressed(code) {
    return this.pressed.has(code);
  }

  down(...codes) {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  /** Call once per frame, before reading controls. */
  update(dt) {
    // ---- keyboard -----------------------------------------------------
    let kSteer = 0;
    if (this.down('KeyA', 'ArrowLeft')) kSteer -= 1;
    if (this.down('KeyD', 'ArrowRight')) kSteer += 1;
    const kThrottle = this.down('KeyW', 'ArrowUp') ? 1 : 0;
    const kBrake = this.down('KeyS', 'ArrowDown') ? 1 : 0;
    const kHand = this.down('Space');
    const kLook = this.down('ShiftLeft', 'ShiftRight');

    // ---- gamepad ------------------------------------------------------
    let gSteer = 0;
    let gThrottle = 0;
    let gBrake = 0;
    let gHand = false;
    let gLook = false;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = this.gamepadIndex != null ? pads[this.gamepadIndex] : pads.find((p) => p);
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > 0.12) gSteer = clamp(ax * 1.15, -1, 1);
      const rt = pad.buttons[7] ? pad.buttons[7].value : 0;
      const lt = pad.buttons[6] ? pad.buttons[6].value : 0;
      if (rt > 0.04) gThrottle = rt;
      if (lt > 0.04) gBrake = lt;
      if (pad.buttons[0]?.pressed) gHand = true;
      if (pad.buttons[4]?.pressed || pad.buttons[5]?.pressed) gLook = true;
      if (Math.abs(ax) > 0.12 || rt > 0.04 || lt > 0.04) this.usingGamepad = true;
    }

    // ---- touch --------------------------------------------------------
    const t = this.touch;
    const useTouch = t.active;

    const steerTarget = useTouch ? t.steer : gSteer !== 0 ? gSteer : kSteer;
    const throttleTarget = useTouch ? t.throttle : Math.max(kThrottle, gThrottle);
    const brakeTarget = useTouch ? t.brake : Math.max(kBrake, gBrake);

    // Analogue-feeling ramp on the keyboard so it isn't binary on/off.
    const steerLambda = steerTarget === 0 ? 14 : 9;
    this._steer = damp(this._steer, steerTarget, steerLambda, dt);
    this._throttle = damp(this._throttle, throttleTarget, 12, dt);
    this._brake = damp(this._brake, brakeTarget, 16, dt);

    this.steer = this._steer;
    this.throttle = this._throttle;
    this.brake = this._brake;
    this.handbrake = useTouch ? t.handbrake : kHand || gHand;
    this.lookBack = useTouch ? t.lookBack : kLook || gLook;

    this.pressed.clear();
  }

  /** Consume accumulated orbit drag (radians-ish) for this frame. */
  takeOrbit() {
    const out = { dx: this.orbit.dx, dy: this.orbit.dy };
    this.orbit.dx = 0;
    this.orbit.dy = 0;
    return out;
  }

  setTouch(patch) {
    Object.assign(this.touch, patch);
    this.touch.active = true;
    this.usingTouch = true;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
  }
}
