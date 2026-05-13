// Tuning knobs — tweak these to dial in the feel.
// Values picked as a starting point; expect to adjust during playtest.

export const TUNING = {
  // World
  WORLD_WIDTH: 2400,
  WORLD_HEIGHT: 2400,

  // Ship
  SHIP_RADIUS: 10,
  SHIP_MASS: 1,
  SHIP_INITIAL_SPEED: 240,        // px/s — gives you something to swing with on first frame
  SHIP_MAX_SPEED: 600,            // px/s — soft cap (asymptote, not hard clamp)
  SHIP_SOFT_CAP_DRAG: 0.0006,     // drag coefficient applied only above MAX_SPEED
  SHIP_THRUST_ACCEL: 500,         // px/s² added along velocity direction while ↑ held
  SHIP_REVERSE_ACCEL: 500,        // px/s² added against velocity direction while ↓ held (real retrograde thrust — slows then reverses)

  // Tether
  TETHER_STIFFNESS: 0.9,          // 1 = rigid distance constraint, <1 = slight give
  TETHER_DAMPING: 0.05,           // small damping prevents oscillation jitter
  TETHER_TAP_RADIUS: 150,         // px — tap within this of an asteroid to grab
  TETHER_TANGENTIAL_ASSIST: true, // at attach, redirect velocity onto the tangent so head-on grabs still swing
  RELEASE_TO_CIRCULAR_ORBIT: true, // at release, snap ship to v_circ at current distance so it stays in a clean orbit
  RELEASE_BOOST: 1.0,             // multiplier on velocity at release; 1.0 = no boost (applied AFTER circular-set if both on)
  TETHER_REEL_SPEED: 220,         // px/s — rate at which ↑/↓ extend/shrink the tether while tethered
  TETHER_LENGTH_MIN: 90,          // px — won't shrink below this so the ship can't be pulled into the surface
  TETHER_LENGTH_MAX: 700,         // px — won't extend past this

  // Camera
  CAMERA_LERP: 0.08,              // 0..1, higher = snappier follow
  CAMERA_LOOKAHEAD: 0.25,         // fraction of velocity used as look-ahead offset
  CAMERA_LOOKAHEAD_MAX: 220,      // max px of lookahead
  CAMERA_ZOOM_DEFAULT: 0.55,
  CAMERA_ZOOM_MIN: 0.7,           // zooms out as ship moves fast
  CAMERA_ZOOM_SPEED_FACTOR: 0.35, // how aggressively speed pulls zoom toward MIN
  CAMERA_ZOOM_LERP: 0.04,
  CAMERA_ZOOM_MANUAL_MIN: 0.35,   // wheel zoom-out limit
  CAMERA_ZOOM_MANUAL_MAX: 2.5,    // wheel zoom-in limit
  CAMERA_ZOOM_WHEEL_STEP: 1.12,   // multiplier per wheel notch

  // Planets / gravity
  // Each planet's mass = radius². Acceleration on the ship = G·M/r².
  // Gravity is only applied while the ship is NOT tethered — the rigid
  // tether already supplies centripetal force, and applying gravity on top
  // would double-dip and destabilise the orbit.
  GRAVITY_CONSTANT: 8000,         // global G — tunable; raise for more dramatic pull
  GRAVITY_CUTOFF_RADIUS: 1400,    // px — beyond this, a planet's pull is ignored
  // Plummer softening prevents the 1/r² singularity near the surface from
  // turning every flyby into a high-speed whip. Effective formula:
  //   a = G·M / (r² + (factor·radius)²)
  // factor=0 → classic 1/r² (very pully near surface)
  // factor=1.5 → far-range pull unchanged, near-surface pull bounded
  GRAVITY_SOFTENING_FACTOR: 1.5,

  // The "dominant" planet (the one you last tethered) pulls at full strength.
  // Non-dominant planets are inert: with the planets this densely packed, any
  // non-zero overlap perturbs orbits noticeably (200→433 px in testing at
  // 0.15). Strict patched-conics gives the cleanest "stay in orbit" feel; the
  // visual halo is reserved for the dominant planet so the player can see
  // which body they're orbiting and treat the others as decorative until
  // tethered.
  GRAVITY_NON_DOMINANT_SCALE: 0,

  // Minimum-clearance zone: if the ship's altitude above a planet's surface
  // drops below this, an outward push guarantees it can't settle near the
  // surface. Adds energy to the system, which is the point — keeps the ship
  // moving so a perturbed low orbit can't degrade into a stuck trickle.
  PLANET_CLEARANCE: 20,           // px — height above surface where push begins
  PLANET_KICKOFF_SPEED: 200,      // px/s — minimum outward radial speed enforced

  // Asteroids — slice 1 + 2 use hand-placed sets; slice 3 procedural
  ASTEROID_MIN_RADIUS: 28,
  ASTEROID_MAX_RADIUS: 70,

  // Stars (collectibles)
  STAR_RADIUS: 14,                // visual + pickup hitbox
  STAR_PICKUP_BUFFER: 8,          // extra px of forgiveness on the hitbox
};
