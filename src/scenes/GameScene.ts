import Phaser from 'phaser';
import { TUNING } from '../config';

// Matter velocities are px-per-step (default 60 Hz). All TUNING values are
// in px/s for human-friendly tuning — convert at every boundary.
const STEP_HZ = 60;
const toStep = (pxPerSec: number) => pxPerSec / STEP_HZ;
const toSec  = (pxPerStep: number) => pxPerStep * STEP_HZ;

type PlanetPalette = {
  body: number;  // base unlit color
  lit:  number;  // sun-side highlight
  rim:  number;  // outer rim shadow
  band: number;  // surface band tint
};

const PLANET_PALETTES: PlanetPalette[] = [
  { body: 0x6b3a1f, lit: 0xc77a3a, rim: 0x331a0f, band: 0x4a2415 }, // dusty/mars
  { body: 0x1f4d6b, lit: 0x4ea5d9, rim: 0x0f2733, band: 0x153d57 }, // ocean
  { body: 0x6b5e1f, lit: 0xd9c84e, rim: 0x33301f, band: 0x4a4015 }, // sandy/jupiter
  { body: 0x1f6b3a, lit: 0x4ed975, rim: 0x0f3320, band: 0x154a25 }, // verdant
  { body: 0x4a4f5e, lit: 0x9aa3b8, rim: 0x1f242c, band: 0x3a3f4e }, // lunar gray
  { body: 0x3a1f6b, lit: 0x8a4ed9, rim: 0x1a0f33, band: 0x2a154a }, // dwarf-purple
];

type Planet = {
  body: MatterJS.BodyType;
  radius: number;
  mass: number;       // gravitational mass (= radius² so big planets pull harder)
  palette: PlanetPalette;
  ring: { tiltY: number; widthScale: number; alpha: number } | null;
  bandOffsets: number[]; // signed dy per band, normalized to [-0.7, 0.7] of radius
};

type Star = {
  x: number;
  y: number;
  collected: boolean;
  collectedAt: number;   // ms timestamp; for the burst animation after pickup
  spinPhase: number;     // initial spin offset so stars don't twinkle in sync
};

export class GameScene extends Phaser.Scene {
  private ship!: MatterJS.BodyType;
  private planets: Planet[] = [];

  private tether: MatterJS.ConstraintType | null = null;
  private tetherTarget: Planet | null = null;
  private tetherLength = 0;

  private shipAngle = 0; // carried over when ship is momentarily stationary
  private dominantPlanet: Planet | null = null; // patched-conics: only this planet's gravity acts

  private starGfx!: Phaser.GameObjects.Graphics;   // background starfield (decorative)
  private worldGfx!: Phaser.GameObjects.Graphics;
  private tetherGfx!: Phaser.GameObjects.Graphics;
  private pickupGfx!: Phaser.GameObjects.Graphics; // collectible stars
  private debugText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private statusText!: Phaser.GameObjects.Text;    // ★ X/N + timer + win banner

  private pickups: Star[] = [];
  private startTimeMs = 0;
  private winTimeMs: number | null = null;

  private currentZoom = TUNING.CAMERA_ZOOM_DEFAULT;
  private manualZoom = 1;
  private uiCam!: Phaser.Cameras.Scene2D.Camera;

  private cursorUp!: Phaser.Input.Keyboard.Key;
  private cursorDown!: Phaser.Input.Keyboard.Key;

  // Thrust direction is captured on the rising edge of ↑/↓ so that holding ↓
  // keeps pushing in the same world direction even after the ship's velocity
  // crosses zero and reverses. Cleared on release.
  private thrustRefX = 1;
  private thrustRefY = 0;
  private thrustHeld = false;

  constructor() {
    super('GameScene');
  }

  create(): void {
    const { WORLD_WIDTH: W, WORLD_HEIGHT: H } = TUNING;

    this.matter.world.setBounds(0, 0, W, H, 64, true, true, true, true);
    this.cameras.main.setBounds(0, 0, W, H);
    this.cameras.main.setBackgroundColor('#05060a');

    this.starGfx = this.add.graphics();
    this.drawStars(W, H);

    this.worldGfx = this.add.graphics();
    this.pickupGfx = this.add.graphics();
    this.tetherGfx = this.add.graphics();

    this.placePlanets();
    this.placePickups();
    this.spawnShip();
    this.startTimeMs = this.time.now;
    this.winTimeMs = null;

    this.cameras.main.centerOn(this.ship.position.x, this.ship.position.y);
    this.cameras.main.setZoom(this.currentZoom);

    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.tryAttach(p.worldX, p.worldY);
    });
    this.input.on('pointerup',        () => this.detach());
    this.input.on('pointerupoutside', () => this.detach());

    this.input.keyboard?.on('keydown-R', () => this.spawnShip(true));
    this.input.keyboard?.on('keydown-ZERO', () => { this.manualZoom = 1; });

    const KC = Phaser.Input.Keyboard.KeyCodes;
    this.cursorUp   = this.input.keyboard!.addKey(KC.UP);
    this.cursorDown = this.input.keyboard!.addKey(KC.DOWN);

    this.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const step = TUNING.CAMERA_ZOOM_WHEEL_STEP;
      this.manualZoom *= dy < 0 ? step : 1 / step;
      this.manualZoom = Phaser.Math.Clamp(
        this.manualZoom,
        TUNING.CAMERA_ZOOM_MANUAL_MIN,
        TUNING.CAMERA_ZOOM_MANUAL_MAX,
      );
    });

    this.debugText = this.add
      .text(12, 12, '', {
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: '13px',
        color: '#9ad7ff',
        backgroundColor: 'rgba(0,0,0,0.45)',
        padding: { x: 8, y: 6 },
      })
      .setScrollFactor(0)
      .setDepth(1000);

    this.hintText = this.add
      .text(12, 0, 'hold a planet to tether — ↑/↓ extend/shrink orbit while tethered, forward/reverse thrust when free — wheel zoom — R respawn', {
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: '12px',
        color: '#7a8aa8',
      })
      .setScrollFactor(0)
      .setDepth(1000);

    this.statusText = this.add
      .text(0, 24, '', {
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: '14px',
        color: '#ffe680',
        align: 'right',
      })
      .setOrigin(1, 0)
      .setScrollFactor(0)
      .setDepth(1000);

    // Dedicated UI camera so HUD ignores world zoom & pan.
    this.uiCam = this.cameras.add(0, 0, this.scale.width, this.scale.height);
    this.uiCam.setScroll(0, 0);
    // Main camera ignores UI text; UI camera ignores everything else.
    this.cameras.main.ignore([this.debugText, this.hintText, this.statusText]);
    this.uiCam.ignore([this.starGfx, this.worldGfx, this.pickupGfx, this.tetherGfx]);

    this.scale.on('resize', this.onResize, this);
    this.onResize(this.scale.gameSize);
  }

  // ---------- world setup ----------

  private placePlanets(): void {
    const cx = TUNING.WORLD_WIDTH / 2;
    const cy = TUNING.WORLD_HEIGHT / 2;

    // Constellation around spawn. Every direction has a planet within reach
    // so the ship never has a long drift between captures. dx, dy are offsets
    // from world center; radius controls visual size and gravitational mass.
    const placements: Array<[number, number, number]> = [
      [ 260,  -50, 48],   // E close
      [-220,  -90, 44],   // W close
      [  40,  300, 42],   // S close
      [ -40, -300, 46],   // N close
      [ 460,  220, 56],   // SE mid — bigger anchor for chained swings
      [-470,  240, 38],   // SW mid
      [ 510, -260, 52],   // NE mid
      [-520, -240, 40],   // NW mid
      [ 740,   40, 60],   // E far — largest
      [-720,  -10, 36],   // W far — smallest
    ];

    // Deterministic per-instance variation so reloads look the same.
    let seed = 0xc0ffee;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    for (let i = 0; i < placements.length; i++) {
      const [dx, dy, r] = placements[i];
      const body = this.matter.add.circle(cx + dx, cy + dy, r, {
        isStatic: true,
        friction: 0,
        frictionStatic: 0,
        frictionAir: 0,
        label: 'planet',
      }) as MatterJS.BodyType;
      // Phaser's options-bag drops restitution silently for some reason; set it
      // explicitly after creation. =1 → perfectly elastic; energy preserved on
      // bounce so a bound orbit doesn't spiral down.
      body.restitution = 1;

      const palette = PLANET_PALETTES[i % PLANET_PALETTES.length];
      const bandCount = 1 + Math.floor(rand() * 3); // 1..3
      const bandOffsets: number[] = [];
      for (let b = 0; b < bandCount; b++) {
        bandOffsets.push((rand() * 2 - 1) * 0.7);
      }

      const ring = rand() < 0.35
        ? {
            tiltY: 0.18 + rand() * 0.18,    // squash factor for the ring's vertical axis
            widthScale: 1.45 + rand() * 0.3, // ring outer radius / planet radius
            alpha: 0.35 + rand() * 0.2,
          }
        : null;

      this.planets.push({ body, radius: r, mass: r * r, palette, ring, bandOffsets });
    }
  }

  private placePickups(): void {
    const cx = TUNING.WORLD_WIDTH / 2;
    const cy = TUNING.WORLD_HEIGHT / 2;

    // Star placements chosen to demand different techniques:
    //  • orbit-and-release (next to a planet)
    //  • mid-transit between two gravity wells
    //  • out-of-cluster reach (corner)
    // Coordinates are offsets from world centre.
    const offsets: Array<[number, number]> = [
      [   0, -180],  // close N — easy starter, between spawn and N planet
      [ 350,  -50],  // tucked near E close planet
      [-300,  100],  // SW transit
      [ 600, -120],  // between E close + NE mid
      [-200,  380],  // S transit
      [ 350,  430],  // skim past SE mid
      [ 850,  280],  // far SE — needs a slingshot off E far
    ];

    for (let i = 0; i < offsets.length; i++) {
      const [dx, dy] = offsets[i];
      this.pickups.push({
        x: cx + dx,
        y: cy + dy,
        collected: false,
        collectedAt: 0,
        spinPhase: i * 0.7,
      });
    }
  }

  private spawnShip(reset = false): void {
    const sx = TUNING.WORLD_WIDTH / 2;
    const sy = TUNING.WORLD_HEIGHT / 2;

    if (reset && this.ship) {
      this.detach();
      this.matter.body.setPosition(this.ship, { x: sx, y: sy });
      this.matter.body.setVelocity(this.ship, { x: toStep(TUNING.SHIP_INITIAL_SPEED), y: toStep(-40) });
      this.matter.body.setAngularVelocity(this.ship, 0);
      this.dominantPlanet = null;
      // Re-arm the level: every star uncollected, timer reset, win cleared.
      for (const s of this.pickups) {
        s.collected = false;
        s.collectedAt = 0;
      }
      this.startTimeMs = this.time.now;
      this.winTimeMs = null;
      return;
    }

    this.ship = this.matter.add.circle(sx, sy, TUNING.SHIP_RADIUS, {
      mass: TUNING.SHIP_MASS,
      friction: 0,
      frictionAir: 0,
      label: 'ship',
    }) as MatterJS.BodyType;
    this.ship.restitution = 1;

    this.matter.body.setVelocity(this.ship, { x: toStep(TUNING.SHIP_INITIAL_SPEED), y: toStep(-40) });
  }

  // ---------- tether ----------

  private tryAttach(worldX: number, worldY: number): void {
    // Find the closest planet whose surface (or center, whichever is closer) is
    // within TETHER_TAP_RADIUS of the tap point. Prefer surface-distance so
    // big planets feel as easy to grab as small ones.
    let best: Planet | null = null;
    let bestDist = TUNING.TETHER_TAP_RADIUS;

    for (const p of this.planets) {
      const dx = p.body.position.x - worldX;
      const dy = p.body.position.y - worldY;
      const surfaceDist = Math.max(0, Math.hypot(dx, dy) - p.radius);
      if (surfaceDist < bestDist) {
        bestDist = surfaceDist;
        best = p;
      }
    }

    if (!best) return;

    // Cut any existing tether before attaching a new one.
    this.detach();

    const sx = this.ship.position.x;
    const sy = this.ship.position.y;
    const ax = best.body.position.x;
    const ay = best.body.position.y;
    const dx = sx - ax;
    const dy = sy - ay;
    const length = Math.hypot(dx, dy);

    // Without this, a rigid distance-constraint absorbs the radial component
    // of the ship's velocity at the moment of attach. If the player tapped an
    // planet they were flying directly toward, they'd end up motionless.
    // Preserve speed magnitude, rotate direction onto the tangent.
    if (TUNING.TETHER_TANGENTIAL_ASSIST && length > 0.0001) {
      const v = this.ship.velocity;
      const speed = Math.hypot(v.x, v.y);
      if (speed > 0.0001) {
        const tx = -dy / length;
        const ty =  dx / length;
        const sign = (v.x * tx + v.y * ty) >= 0 ? 1 : -1;
        this.matter.body.setVelocity(this.ship, {
          x: tx * speed * sign,
          y: ty * speed * sign,
        });
      }
    }

    this.tether = this.matter.add.constraint(
      this.ship,
      best.body,
      length,
      TUNING.TETHER_STIFFNESS,
      { damping: TUNING.TETHER_DAMPING },
    ) as MatterJS.ConstraintType;

    this.tetherTarget = best;
    this.tetherLength = length;
    // Tethering is also "I'm orbiting this one" — set as the gravity source
    // for any subsequent free flight after release.
    this.dominantPlanet = best;
  }

  private detach(): void {
    if (!this.tether) return;

    // Snap velocity to a clean circular orbit at the release distance.
    // v_circ at radius r around mass M (with Plummer softening ε) satisfies
    // a_centripetal = v² / r  and  a_centripetal = G·M / (r² + ε²).
    // So v_circ = sqrt(G·M·r / (r² + ε²)). Direction is tangential, signed
    // to preserve the ship's current sense of rotation.
    if (TUNING.RELEASE_TO_CIRCULAR_ORBIT && this.tetherTarget) {
      const target = this.tetherTarget;
      const sx = this.ship.position.x;
      const sy = this.ship.position.y;
      const dx = sx - target.body.position.x;
      const dy = sy - target.body.position.y;
      const r2 = dx * dx + dy * dy;
      const r  = Math.sqrt(r2);
      if (r > 0.0001) {
        const eps = TUNING.GRAVITY_SOFTENING_FACTOR * target.radius;
        const aMag = (TUNING.GRAVITY_CONSTANT * target.mass) / (r2 + eps * eps);
        const vCircSec  = Math.sqrt(aMag * r);
        const vCircStep = toStep(vCircSec);
        // Tangent (perpendicular to radius); pick sign to match current rotation.
        const tx = -dy / r;
        const ty =  dx / r;
        const v = this.ship.velocity;
        const sign = (v.x * tx + v.y * ty) >= 0 ? 1 : -1;
        this.matter.body.setVelocity(this.ship, {
          x: tx * vCircStep * sign,
          y: ty * vCircStep * sign,
        });
      }
    }

    // Optional release boost — preserves direction, scales magnitude.
    if (TUNING.RELEASE_BOOST !== 1) {
      const v = this.ship.velocity;
      this.matter.body.setVelocity(this.ship, {
        x: v.x * TUNING.RELEASE_BOOST,
        y: v.y * TUNING.RELEASE_BOOST,
      });
    }

    this.matter.world.removeConstraint(this.tether);
    this.tether = null;
    this.tetherTarget = null;
    this.tetherLength = 0;
  }

  // ---------- frame update ----------

  update(t: number, dtMs: number): void {
    this.applyThrustAndBrake(dtMs);
    this.applyGravity(dtMs);
    this.enforceSurfaceClearance();
    this.applySoftSpeedCap();
    this.checkPickups();
    this.updateCamera();
    this.updateShipAngle();

    this.worldGfx.clear();
    this.drawPlanets();
    this.drawShip(t);

    this.drawPickups(t);
    this.drawTether();
    this.updateDebug();
    this.updateStatus();
  }

  private checkPickups(): void {
    if (this.winTimeMs !== null) return; // already won — no more pickups

    const sx = this.ship.position.x;
    const sy = this.ship.position.y;
    const reach = TUNING.SHIP_RADIUS + TUNING.STAR_RADIUS + TUNING.STAR_PICKUP_BUFFER;
    const reach2 = reach * reach;

    let allDone = true;
    for (const s of this.pickups) {
      if (s.collected) continue;
      const dx = sx - s.x;
      const dy = sy - s.y;
      if (dx * dx + dy * dy <= reach2) {
        s.collected = true;
        s.collectedAt = this.time.now;
      }
      if (!s.collected) allDone = false;
    }

    if (allDone && this.pickups.length > 0) {
      this.winTimeMs = this.time.now - this.startTimeMs;
    }
  }

  private drawPickups(t: number): void {
    const g = this.pickupGfx;
    g.clear();
    const R = TUNING.STAR_RADIUS;

    for (const s of this.pickups) {
      if (s.collected) {
        // Burst animation — short ring expanding outward, fading.
        const age = (this.time.now - s.collectedAt) / 1000;
        if (age < 0.6) {
          const radius = R + age * 80;
          const alpha = 1 - age / 0.6;
          g.lineStyle(2, 0xfff3a0, alpha);
          g.strokeCircle(s.x, s.y, radius);
        }
        continue;
      }

      // Twinkle: pulse the size and a soft halo.
      const pulse = 1 + Math.sin(t * 0.005 + s.spinPhase) * 0.12;
      const rOuter = R * pulse;
      const rInner = rOuter * 0.42;

      // Soft glow
      g.fillStyle(0xfff3a0, 0.18);
      g.fillCircle(s.x, s.y, rOuter * 1.8);
      g.fillStyle(0xfff3a0, 0.30);
      g.fillCircle(s.x, s.y, rOuter * 1.2);

      // 5-point star polygon
      const pts: Array<{ x: number; y: number }> = [];
      const baseAngle = -Math.PI / 2 + s.spinPhase + t * 0.0006;
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? rOuter : rInner;
        const a = baseAngle + (i * Math.PI) / 5;
        pts.push({ x: s.x + r * Math.cos(a), y: s.y + r * Math.sin(a) });
      }
      g.fillStyle(0xfff3a0, 1);
      g.fillPoints(pts, true);
      g.lineStyle(1, 0xffd84a, 0.9);
      g.strokePoints(pts, true);

      // Bright core
      g.fillStyle(0xffffff, 0.95);
      g.fillCircle(s.x, s.y, rOuter * 0.28);
    }
  }

  private updateStatus(): void {
    const total = this.pickups.length;
    const got = this.pickups.reduce((n, s) => n + (s.collected ? 1 : 0), 0);
    const elapsedMs = this.winTimeMs ?? (this.time.now - this.startTimeMs);
    const elapsedSec = (elapsedMs / 1000).toFixed(1);

    const margin = 12;
    this.statusText.setPosition(this.scale.width - margin, margin);

    if (this.winTimeMs !== null) {
      this.statusText.setText(
        `★ ${got} / ${total}\n` +
        `time  ${elapsedSec}s\n\n` +
        `ALL CLEAR — R to play again`,
      );
      this.statusText.setColor('#fff3a0');
    } else {
      this.statusText.setText(
        `★ ${got} / ${total}\n` +
        `time  ${elapsedSec}s`,
      );
      this.statusText.setColor('#ffe680');
    }
  }

  private updateShipAngle(): void {
    const v = this.ship.velocity;
    const speedStep = Math.hypot(v.x, v.y);
    if (speedStep > 0.05) {
      this.shipAngle = Math.atan2(v.y, v.x);
    }
  }

  private applyThrustAndBrake(dtMs: number): void {
    const upDown   = this.cursorUp.isDown;
    const downDown = this.cursorDown.isDown;
    const anyDown  = upDown || downDown;

    // Capture thrust reference on the rising edge — current motion direction
    // (or ship facing if standing still). Held for the whole duration so a
    // continuous ↓ press keeps pushing in the same world direction even after
    // velocity flips through zero.
    if (anyDown && !this.thrustHeld) {
      const v0 = this.ship.velocity;
      const s0 = Math.hypot(v0.x, v0.y);
      if (s0 > 0.05) {
        this.thrustRefX = v0.x / s0;
        this.thrustRefY = v0.y / s0;
      } else {
        this.thrustRefX = Math.cos(this.shipAngle);
        this.thrustRefY = Math.sin(this.shipAngle);
      }
    }
    this.thrustHeld = anyDown;
    if (!anyDown) return;

    const dt = dtMs / 1000;

    // While tethered, ↑/↓ reel the tether out / in instead of thrusting.
    // Lets the player change orbit altitude without releasing & re-grabbing.
    if (this.tether && this.tetherTarget) {
      const dir = upDown ? 1 : -1;
      const reel = TUNING.TETHER_REEL_SPEED * dt * dir;
      const target = Phaser.Math.Clamp(
        this.tetherLength + reel,
        TUNING.TETHER_LENGTH_MIN,
        TUNING.TETHER_LENGTH_MAX,
      );
      if (target !== this.tetherLength) {
        this.tetherLength = target;
        (this.tether as unknown as { length: number }).length = target;
      }
      return;
    }

    // Free flight — apply along the locked reference direction. ↑ adds along
    // it (prograde); ↓ adds against it (retrograde). Direction is fixed for
    // the full key press so the ship can decelerate and reverse cleanly.
    const sign  = upDown ? 1 : -1;
    const accel = upDown ? TUNING.SHIP_THRUST_ACCEL : TUNING.SHIP_REVERSE_ACCEL;
    const dvStep = toStep(accel * dt);
    const v = this.ship.velocity;
    this.matter.body.setVelocity(this.ship, {
      x: v.x + this.thrustRefX * dvStep * sign,
      y: v.y + this.thrustRefY * dvStep * sign,
    });
  }

  private applyGravity(dtMs: number): void {
    if (this.tether) return;

    const sx = this.ship.position.x;
    const sy = this.ship.position.y;
    const cutoff2 = TUNING.GRAVITY_CUTOFF_RADIUS * TUNING.GRAVITY_CUTOFF_RADIUS;

    let axSec = 0;
    let aySec = 0;
    for (const p of this.planets) {
      const dx = p.body.position.x - sx;
      const dy = p.body.position.y - sy;
      const r2 = dx * dx + dy * dy;
      if (r2 > cutoff2) continue;

      const eps  = TUNING.GRAVITY_SOFTENING_FACTOR * p.radius;
      const r    = Math.sqrt(r2) || 1;
      let   aMag = (TUNING.GRAVITY_CONSTANT * p.mass) / (r2 + eps * eps);

      // Non-dominant planets contribute a fractional pull so flyby
      // perturbations are visible but can't wreck a proper orbit.
      if (this.dominantPlanet !== p) {
        aMag *= TUNING.GRAVITY_NON_DOMINANT_SCALE;
      }

      axSec += (dx / r) * aMag;
      aySec += (dy / r) * aMag;
    }

    if (axSec === 0 && aySec === 0) return;

    const dt = dtMs / 1000;
    const v = this.ship.velocity;
    this.matter.body.setVelocity(this.ship, {
      x: v.x + toStep(axSec * dt),
      y: v.y + toStep(aySec * dt),
    });
  }

  private enforceSurfaceClearance(): void {
    // While tethered the rigid constraint already keeps the ship at fixed
    // distance — no need to inject an outward push that would fight it.
    if (this.tether) return;

    const v = this.ship.velocity;
    const sx = this.ship.position.x;
    const sy = this.ship.position.y;
    const minOutStep = toStep(TUNING.PLANET_KICKOFF_SPEED);

    let vx = v.x;
    let vy = v.y;
    let dirty = false;

    for (const p of this.planets) {
      const dx = sx - p.body.position.x;
      const dy = sy - p.body.position.y;
      const r2 = dx * dx + dy * dy;
      const minR = p.radius + TUNING.PLANET_CLEARANCE;
      if (r2 >= minR * minR) continue;

      const r = Math.sqrt(r2) || 1;
      const nx = dx / r; // outward normal from planet to ship
      const ny = dy / r;
      // Radial component of current velocity (positive = outward).
      const radial = vx * nx + vy * ny;
      if (radial >= minOutStep) continue; // already moving away fast enough

      const delta = minOutStep - radial;
      vx += nx * delta;
      vy += ny * delta;
      dirty = true;
    }

    if (dirty) this.matter.body.setVelocity(this.ship, { x: vx, y: vy });
  }

  private applySoftSpeedCap(): void {
    const v = this.ship.velocity;
    const speedSec = toSec(Math.hypot(v.x, v.y));
    const max = TUNING.SHIP_MAX_SPEED;
    if (speedSec <= max) return;

    // Soft asymptote: pull excess back by a fraction each frame.
    const overshoot = speedSec - max;
    const pullSec = Math.min(overshoot, overshoot * TUNING.SHIP_SOFT_CAP_DRAG * STEP_HZ);
    const k = (speedSec - pullSec) / speedSec;
    this.matter.body.setVelocity(this.ship, { x: v.x * k, y: v.y * k });
  }

  private updateCamera(): void {
    const cam = this.cameras.main;
    const v = this.ship.velocity;
    const vxSec = toSec(v.x);
    const vySec = toSec(v.y);
    const speedSec = Math.hypot(vxSec, vySec);

    const lookX = Phaser.Math.Clamp(
      vxSec * TUNING.CAMERA_LOOKAHEAD,
      -TUNING.CAMERA_LOOKAHEAD_MAX,
       TUNING.CAMERA_LOOKAHEAD_MAX,
    );
    const lookY = Phaser.Math.Clamp(
      vySec * TUNING.CAMERA_LOOKAHEAD,
      -TUNING.CAMERA_LOOKAHEAD_MAX,
       TUNING.CAMERA_LOOKAHEAD_MAX,
    );

    const targetX = this.ship.position.x + lookX;
    const targetY = this.ship.position.y + lookY;

    cam.scrollX = Phaser.Math.Linear(cam.scrollX, targetX - cam.width  / (2 * cam.zoom), TUNING.CAMERA_LERP);
    cam.scrollY = Phaser.Math.Linear(cam.scrollY, targetY - cam.height / (2 * cam.zoom), TUNING.CAMERA_LERP);

    const speedFrac = Math.min(speedSec / TUNING.SHIP_MAX_SPEED, 1);
    const autoZoom =
      TUNING.CAMERA_ZOOM_DEFAULT -
      (TUNING.CAMERA_ZOOM_DEFAULT - TUNING.CAMERA_ZOOM_MIN) *
        speedFrac *
        TUNING.CAMERA_ZOOM_SPEED_FACTOR;
    const targetZoom = autoZoom * this.manualZoom;

    this.currentZoom = Phaser.Math.Linear(this.currentZoom, targetZoom, TUNING.CAMERA_ZOOM_LERP);
    cam.setZoom(this.currentZoom);
  }

  // ---------- rendering ----------

  private drawStars(W: number, H: number): void {
    const g = this.starGfx;
    g.clear();
    g.fillStyle(0xffffff, 1);
    // Deterministic-ish sparse field for orientation.
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    for (let i = 0; i < 600; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const size = rand() < 0.92 ? 1 : 2;
      g.fillStyle(0xffffff, 0.15 + rand() * 0.45);
      g.fillRect(x, y, size, size);
    }
  }

  private drawPlanets(): void {
    const g = this.worldGfx;

    for (const p of this.planets) {
      const { x, y } = p.body.position;
      const r = p.radius;
      const pal = p.palette;
      const isTarget   = this.tetherTarget === p;
      const isDominant = !this.tether && this.dominantPlanet === p;

      // Two visual layers, separated so visuals match physics:
      //   • Planet "presence" — a small subtle glow just outside the body.
      //     Always rendered. Reads as "this is a celestial body."
      //   • Gravity halo — large concentric rings showing the well's reach.
      //     ONLY rendered on the dominant planet. Reads as "this is what's
      //     pulling on the ship right now." Other planets are inert and
      //     don't get this halo, so the player isn't misled into expecting a
      //     flyby capture.
      g.fillStyle(pal.lit, 0.08);
      g.fillCircle(x, y, r * 1.35);
      if (isDominant) {
        const haloMax = Math.min(r * 6, TUNING.GRAVITY_CUTOFF_RADIUS * 0.45);
        g.fillStyle(pal.lit, 0.06);
        g.fillCircle(x, y, haloMax);
        g.fillStyle(pal.lit, 0.10);
        g.fillCircle(x, y, haloMax * 0.55);
      }

      // Ring back-half drawn before body (occluded behind)
      if (p.ring) {
        const rw = r * p.ring.widthScale;
        const rh = rw * p.ring.tiltY;
        g.lineStyle(2, pal.lit, p.ring.alpha * 0.5);
        g.strokeEllipse(x, y, rw * 2, rh * 2);
      }

      // Body
      g.fillStyle(pal.body, 1);
      g.fillCircle(x, y, r);

      // Lit-side highlight (offset disc, simulates sun from upper-left)
      g.fillStyle(pal.lit, 0.35);
      g.fillCircle(x - r * 0.28, y - r * 0.28, r * 0.78);

      // Surface bands — chord-width ellipses inside the disc
      for (let b = 0; b < p.bandOffsets.length; b++) {
        const yOff = p.bandOffsets[b] * r;
        const chord = Math.sqrt(Math.max(0, r * r - yOff * yOff)) * 0.94;
        g.fillStyle(pal.band, 0.45);
        g.fillEllipse(x, y + yOff, chord * 2, 3);
      }

      // Rim shadow
      g.lineStyle(2, pal.rim, 0.85);
      g.strokeCircle(x, y, r);

      // Lock-on indicator on the orbited planet
      if (isTarget) {
        g.lineStyle(1.5, 0x9ad7ff, 0.55);
        g.strokeCircle(x, y, r + 6);
      }
    }
  }

  private drawShip(t: number): void {
    const g = this.worldGfx;
    const sx = this.ship.position.x;
    const sy = this.ship.position.y;
    const a  = this.shipAngle;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);

    // Local-frame → world-frame transform. +x = forward, +y = ship's right.
    const w = (lx: number, ly: number) => ({
      x: sx + lx * cosA - ly * sinA,
      y: sy + lx * sinA + ly * cosA,
    });

    // ---- Engine flame ----
    // ↑ = forward thrust → flame out the rear.
    // ↓ = retrograde thrust → flame out the FRONT (gas exhausting forward).
    // tether-only orbit (no thrust key held) → smaller idle plume out the rear.
    // While tethered, ↑/↓ reel the tether instead of thrusting, so they don't
    // light a thrust flame; only the idle orbit plume stays.
    const thrustForward = this.cursorUp.isDown && !this.tether;
    const thrustReverse = this.cursorDown.isDown && !this.tether;
    const orbiting      = this.tether != null;

    let flameStrength = 0;
    let flameAtFront  = false;
    if (thrustForward)      { flameStrength = 1; }
    else if (thrustReverse) { flameStrength = 1; flameAtFront = true; }
    else if (orbiting)      { flameStrength = 0.5; }

    if (flameStrength > 0) {
      const flicker = 1 + Math.sin(t * 0.06) * 0.22 + (Math.random() - 0.5) * 0.18;
      const baseLen = flameStrength === 1 ? 22 : 11;
      const baseW   = flameStrength === 1 ? 5  : 3.5;
      const flameLen = baseLen * flicker;
      const baseX   = flameAtFront ? 13 : -9;     // nose vs rear of hull
      const dirSign = flameAtFront ? 1 : -1;
      const tailL  = w(baseX, baseW);
      const tailR  = w(baseX, -baseW);
      const tipFar = w(baseX + dirSign * flameLen, 0);
      g.fillStyle(0xff7a1f, 0.55);
      g.fillTriangle(tailL.x, tailL.y, tailR.x, tailR.y, tipFar.x, tipFar.y);
      const inLen = flameLen * 0.6;
      const inW   = baseW * 0.55;
      const inL   = w(baseX, inW);
      const inR   = w(baseX, -inW);
      const inTip = w(baseX + dirSign * inLen, 0);
      g.fillStyle(0xfff3a0, 0.9);
      g.fillTriangle(inL.x, inL.y, inR.x, inR.y, inTip.x, inTip.y);
      const core = w(baseX + dirSign * 1, 0);
      g.fillStyle(0xffffff, 0.7);
      g.fillCircle(core.x, core.y, 1.4);
    }

    // ---- Hull ----
    // Outline color (dark, used to separate against light planets)
    const HULL    = 0xd6e3f5;
    const HULL_HI = 0xffffff;
    const ACCENT  = 0xff5a4a;
    const ENGINE  = 0x3a4254;
    const COCKPIT = 0x4ea5d9;
    const COCKPIT_HI = 0xc9efff;
    const RIM     = 0x1a2230;

    // Wings (drawn first so the body sits on top)
    // Left wing
    const wL1 = w(-3, -4);
    const wL2 = w(-2,  3);
    const wL3 = w(-9,  9);
    const wL4 = w(-9,  4);
    g.fillStyle(ACCENT, 1);
    g.fillPoints([wL1, wL2, wL3, wL4], true);
    g.lineStyle(1, RIM, 0.9);
    g.strokePoints([wL1, wL2, wL3, wL4], true);
    // Right wing
    const wR1 = w(-3,  4);
    const wR2 = w(-2, -3);
    const wR3 = w(-9, -9);
    const wR4 = w(-9, -4);
    g.fillStyle(ACCENT, 1);
    g.fillPoints([wR1, wR2, wR3, wR4], true);
    g.lineStyle(1, RIM, 0.9);
    g.strokePoints([wR1, wR2, wR3, wR4], true);

    // Engine block
    const eb1 = w(-9,  3);
    const eb2 = w(-9, -3);
    const eb3 = w(-11, -2);
    const eb4 = w(-11,  2);
    g.fillStyle(ENGINE, 1);
    g.fillPoints([eb1, eb2, eb3, eb4], true);
    g.lineStyle(1, RIM, 0.9);
    g.strokePoints([eb1, eb2, eb3, eb4], true);

    // Body — pointed nose into trapezoidal mid
    const b1 = w(13,  0);   // nose tip
    const b2 = w(7,  -3);
    const b3 = w(-9, -4);
    const b4 = w(-9,  4);
    const b5 = w(7,   3);
    g.fillStyle(HULL, 1);
    g.fillPoints([b1, b2, b3, b4, b5], true);
    // Top highlight stripe
    g.fillStyle(HULL_HI, 0.5);
    g.fillPoints([w(11, 0), w(7, -1), w(-7, -1.2), w(-7, 0)], true);

    g.lineStyle(1.2, RIM, 1);
    g.strokePoints([b1, b2, b3, b4, b5], true);

    // Cockpit canopy — small ellipse near the front
    const cockpitC = w(4, 0);
    g.fillStyle(COCKPIT, 1);
    g.fillEllipse(cockpitC.x, cockpitC.y, 5, 3.6);
    // Canopy highlight
    const cockpitHi = w(5, -0.6);
    g.fillStyle(COCKPIT_HI, 0.85);
    g.fillEllipse(cockpitHi.x, cockpitHi.y, 2, 1.2);

    // Wing-tip running lights (alternate red/green for that "left/right" star-trek read)
    const tipL = w(-9,  9);
    const tipR = w(-9, -9);
    g.fillStyle(0xff3a3a, 1); g.fillCircle(tipL.x, tipL.y, 1.1);
    g.fillStyle(0x4eff7a, 1); g.fillCircle(tipR.x, tipR.y, 1.1);
  }

  private drawTether(): void {
    const g = this.tetherGfx;
    g.clear();
    if (!this.tether || !this.tetherTarget) return;

    const sx = this.ship.position.x;
    const sy = this.ship.position.y;
    const ax = this.tetherTarget.body.position.x;
    const ay = this.tetherTarget.body.position.y;
    const dx = ax - sx;
    const dy = ay - sy;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.0001) return;

    // Subtle dashed indicator — reads as "currently locked to this body".
    const ux = dx / dist;
    const uy = dy / dist;
    const dashLen = 6;
    const gapLen  = 8;
    const stride  = dashLen + gapLen;
    g.lineStyle(1, 0x6f93b8, 0.4);
    for (let d = 0; d < dist; d += stride) {
      const x1 = sx + ux * d;
      const y1 = sy + uy * d;
      const end = Math.min(d + dashLen, dist);
      const x2 = sx + ux * end;
      const y2 = sy + uy * end;
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.strokePath();
    }
  }

  private updateDebug(): void {
    const v = this.ship.velocity;
    const speedSec = toSec(Math.hypot(v.x, v.y));
    const tethered = this.tether ? 'YES' : 'no';
    const len = this.tetherLength.toFixed(0);

    // Pull from the active reference body (or "—" if none / tethered).
    let pullStr = '   —';
    if (!this.tether && this.dominantPlanet) {
      const p = this.dominantPlanet;
      const dx = p.body.position.x - this.ship.position.x;
      const dy = p.body.position.y - this.ship.position.y;
      const r2 = dx * dx + dy * dy;
      const eps = TUNING.GRAVITY_SOFTENING_FACTOR * p.radius;
      const a = (TUNING.GRAVITY_CONSTANT * p.mass) / (r2 + eps * eps);
      pullStr = `${a.toFixed(0).padStart(4)} px/s²`;
    }
    const refBody = this.dominantPlanet
      ? `planet ${this.planets.indexOf(this.dominantPlanet)}`
      : 'none';

    this.debugText.setText(
      `speed   ${speedSec.toFixed(0).padStart(4)} px/s   (cap ${TUNING.SHIP_MAX_SPEED})\n` +
      `tether  ${tethered}${this.tether ? `   length ${len}` : ''}\n` +
      `ref     ${refBody}\n` +
      `pull    ${pullStr}${this.tether ? ' (suppressed by tether)' : ''}\n` +
      `zoom    ${this.currentZoom.toFixed(2)}   (manual ×${this.manualZoom.toFixed(2)})`,
    );
  }

  private onResize(size: Phaser.Structs.Size): void {
    if (this.hintText) {
      this.hintText.setPosition(12, size.height - 24);
    }
    if (this.uiCam) {
      this.uiCam.setSize(size.width, size.height);
    }
  }
}
