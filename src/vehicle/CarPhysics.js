import { clamp, lerp, damp, dampAngle } from '../core/math.js';
import { surfaceAt, BAY_Z } from '../world/Layout.js';

const GEAR_RATIOS = [0, 3.1, 2.05, 1.48, 1.12, 0.88, 0.72];
const GEAR_MAX_SPEED = [0, 14, 24, 36, 49, 63, 82]; // m/s

export class CarPhysics {
  constructor(spec, x = 0, z = 0, heading = 0) {
    this.spec = spec;
    this.x = x;
    this.y = 0;
    this.z = z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.heading = heading; // 0 = +Z
    this.yawRate = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.speed = 0; // signed forward speed (m/s)
    this.speedAbs = 0;
    this.kmh = 0;
    this.gear = 1;
    this.rpm01 = 0.15;
    this.slip01 = 0;
    this.drifting = false;
    this.braking = false;
    this.reversing = false;
    this.onDeck = false;
    this.grounded = true;
    this.pitch = 0;
    this.roll = 0;
    this.lastImpact = 0;
    this._loopHint = -1;
    this._throttle = 0;
  }

  setSpec(spec) {
    this.spec = spec;
  }

  reset(x, z, heading = 0, y = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.heading = heading;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.speed = 0;
    this.speedAbs = 0;
    this.kmh = 0;
    this.gear = 1;
    this.rpm01 = 0.15;
    this.slip01 = 0;
    this.drifting = false;
    this.braking = false;
    this.reversing = false;
    this.pitch = 0;
    this.roll = 0;
    this._loopHint = -1;
  }

  step(dt, input, city, wetness = 0.5) {
    const s = this.spec;
    const throttle = clamp(input.throttle ?? 0, 0, 1);
    const brake = clamp(input.brake ?? 0, 0, 1);
    const steerIn = clamp(input.steer ?? 0, -1, 1);
    const handbrake = !!input.handbrake;

    this._throttle = throttle;

    const fwdX = Math.sin(this.heading);
    const fwdZ = Math.cos(this.heading);
    const rightX = Math.cos(this.heading);
    const rightZ = -Math.sin(this.heading);

    // Local velocities.
    let vFwd = this.vx * fwdX + this.vz * fwdZ;
    let vLat = this.vx * rightX + this.vz * rightZ;

    const speedAbs = Math.abs(vFwd);

    // Steering angle reduces slightly at high speed for stability.
    const maxSteer = lerp(0.58, 0.28, clamp(speedAbs / 55, 0, 1));
    this.steerAngle = damp(this.steerAngle, steerIn * maxSteer, 12, dt);

    // Wetness lowers lateral grip slightly.
    const wetGrip = lerp(1.0, 0.86, wetness);
    const baseGrip = s.grip * wetGrip;

    // Acceleration / braking / reverse.
    const maxFwd = s.id === 'akari' ? 76 : 64; // m/s (~273 / ~230 km/h)
    const maxRev = 18;
    const accelForce = 18.5 * s.power;

    this.braking = false;
    this.reversing = false;

    if (throttle > 0.01) {
      if (vFwd < -1.0) {
        // Braking from reverse.
        vFwd += brake * 28 * dt + throttle * 26 * dt;
        this.braking = true;
      } else {
        const taper = 1 - Math.pow(clamp(vFwd / maxFwd, 0, 1), 1.65);
        vFwd += accelForce * throttle * Math.max(0.12, taper) * dt;
      }
    }

    if (brake > 0.01) {
      if (vFwd > 1.2) {
        vFwd -= 26 * brake * dt;
        this.braking = true;
      } else {
        vFwd -= 11 * brake * dt;
        this.reversing = true;
      }
    }

    if (handbrake) {
      const hbDecel = 14 * dt;
      if (vFwd > 0) vFwd = Math.max(0, vFwd - hbDecel);
      else vFwd = Math.min(0, vFwd + hbDecel);
      this.braking = true;
    }

    // Rolling resistance and aerodynamic drag.
    const drag = 0.00055 * vFwd * Math.abs(vFwd);
    const rollRes = vFwd * 0.14;
    vFwd -= (drag + rollRes) * dt;
    vFwd = clamp(vFwd, -maxRev, maxFwd);

    // Yaw & lateral grip.
    const steerFactor = clamp(Math.abs(vFwd) / 5.5, 0, 1) * Math.sign(vFwd || 1);
    const driftBoost = handbrake ? 1.55 : 1.0;
    const targetYaw = this.steerAngle * 2.55 * steerFactor * driftBoost;
    this.yawRate = damp(this.yawRate, targetYaw, handbrake ? 7 : 10, dt);
    this.heading = dampAngle(this.heading, this.heading + this.yawRate * dt, 100, dt);

    // Recompute basis after yaw update.
    const nfx = Math.sin(this.heading);
    const nfz = Math.cos(this.heading);
    const nrx = Math.cos(this.heading);
    const nrz = -Math.sin(this.heading);

    // Lateral friction (drift slips when handbraking or pushing hard).
    const latGrip = handbrake ? 1.8 : 7.8 * baseGrip;
    vLat = damp(vLat, 0, latGrip, dt);

    // Add a bit of outward kick during handbrake turns.
    if (handbrake && Math.abs(steerIn) > 0.1 && speedAbs > 6) {
      vLat -= steerIn * 6.5 * dt;
    }

    // Convert back to world velocity.
    this.vx = nfx * vFwd + nrx * vLat;
    this.vz = nfz * vFwd + nrz * vLat;

    // Integrate position.
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // Keep out of the bay water.
    if (this.z < BAY_Z + 5.5) {
      this.z = BAY_Z + 5.5;
      if (this.vz < 0) this.vz *= -0.25;
      this.lastImpact = Math.max(this.lastImpact, Math.min(1, Math.abs(this.vz) / 20));
    }

    // Keep inside outer world bounds.
    const bound = 455;
    if (Math.abs(this.x) > bound) {
      this.x = Math.sign(this.x) * bound;
      this.vx *= -0.3;
    }
    if (this.z > bound) {
      this.z = bound;
      this.vz *= -0.3;
    }

    // Surface / expressway height.
    const surf = surfaceAt(this.x, this.z, this.y, this._loopHint, 1.2);
    this._loopHint = surf.loopIndex;
    this.onDeck = surf.onDeck;
    const targetY = surf.height;
    if (this.y > targetY + 0.05) {
      this.vy -= 22 * dt;
      this.y += this.vy * dt;
      if (this.y <= targetY) {
        this.y = targetY;
        this.vy = 0;
        this.grounded = true;
      } else {
        this.grounded = false;
      }
    } else {
      this.y = damp(this.y, targetY, 24, dt);
      this.vy = 0;
      this.grounded = true;
    }

    // Collide with city buildings & pillars.
    this.lastImpact = 0;
    if (city) {
      const hit = city.collideCircle(this.x, this.z, 1.25, this.y);
      if (hit) {
        this.x += hit.nx * hit.depth;
        this.z += hit.nz * hit.depth;
        const vn = this.vx * hit.nx + this.vz * hit.nz;
        if (vn < 0) {
          this.lastImpact = clamp(Math.abs(vn) / 22, 0.08, 1);
          this.vx -= hit.nx * vn * 1.35;
          this.vz -= hit.nz * vn * 1.35;
          this.vx *= 0.78;
          this.vz *= 0.78;
        }
      }
    }

    // Wheel spin, speed, gear, RPM.
    this.speed = vFwd;
    this.speedAbs = Math.abs(vFwd);
    this.kmh = this.speedAbs * 3.6;
    this.wheelSpin += (vFwd / s.wheelR) * dt;

    // Automatic gearbox.
    let g = 1;
    while (g < GEAR_MAX_SPEED.length - 1 && this.speedAbs > GEAR_MAX_SPEED[g]) g++;
    this.gear = vFwd < -0.5 ? 0 : g;
    const prevSpd = g > 1 ? GEAR_MAX_SPEED[g - 1] * 0.72 : 0;
    const gearSpan = Math.max(8, GEAR_MAX_SPEED[g] - prevSpd);
    const targetRpm = this.gear === 0
      ? clamp(0.2 + this.speedAbs / 18, 0.15, 0.9)
      : clamp(0.22 + ((this.speedAbs - prevSpd) / gearSpan) * 0.76, 0.18, 0.98);
    this.rpm01 = damp(this.rpm01, targetRpm + throttle * 0.06, 9, dt);

    // Slip & drift metric.
    const slip = Math.abs(vLat) / Math.max(4, this.speedAbs);
    this.slip01 = damp(this.slip01, clamp(slip * 1.6 + (handbrake && this.speedAbs > 5 ? 0.5 : 0), 0, 1), 10, dt);
    this.drifting = this.slip01 > 0.28 && this.speedAbs > 6;

    // Body pitch & roll for visual weight transfer.
    const targetPitch = clamp((throttle * 0.032 - (this.braking ? 0.048 : 0)), -0.06, 0.05);
    const targetRoll = clamp(-this.yawRate * this.speedAbs * 0.0022, -0.09, 0.09);
    this.pitch = damp(this.pitch, targetPitch, 8, dt);
    this.roll = damp(this.roll, targetRoll, 8, dt);
  }

  /** Apply CarPhysics state to a CarMesh group. */
  syncMesh(group, dt) {
    if (!group) return;
    group.position.set(this.x, this.y, this.z);
    group.rotation.order = 'YXZ';
    group.rotation.y = this.heading;
    group.rotation.x = this.pitch;
    group.rotation.z = this.roll;

    const ud = group.userData;
    if (ud && ud.wheels) {
      for (const w of ud.wheels) {
        if (w.front) w.pivot.rotation.y = this.steerAngle;
        w.wheel.rotation.x = this.wheelSpin;
        if (w.disc) {
          w.disc.opacity = this.braking && this.speedAbs > 6 ? 0.55 : damp(w.disc.opacity, 0, 4, dt || 0.016);
        }
      }
    }
    if (ud && ud.brakeGlowMat) {
      ud.brakeGlowMat.opacity = this.braking ? 0.85 : 0.12;
    }
    if (ud && ud.steeringWheel) {
      ud.steeringWheel.rotation.z = -this.steerAngle * 2.2;
    }
  }
}
