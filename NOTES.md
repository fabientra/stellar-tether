# Notes

## Scope of this build

Slices 1 + 2 from the agreed build order:

- Slice 1: one ship spawning with momentum, click-to-tether,
  release-to-fly, smooth camera, debug overlay.
- Slice 2: a meandering chain of ~8 hand-placed asteroids running east
  (and a couple west) from spawn so you can chain swings.

Slice 3 (procedural 80-asteroid field, soft world bounds, speed-driven
zoom-out, full polish) is held until after your first playtest.

## Decisions I made

### Stiff distance constraint, not a spring
`TETHER_STIFFNESS = 0.9` with small `damping`. Rigid enough that swings
feel deterministic; the small give absorbs the worst of the impulse on
attach. A pure `1.0` looked good in motion but made the attach feel like
hitting a brick wall when you tap an asteroid head-on.

**Tradeoff:** rigid constraints absorb radial velocity at the moment of
attach. If you tap an asteroid you're flying directly toward, you'll
pretty much stop. If you tap one perpendicular to your motion you get a
clean swing. This is the same property that makes Spider-Man swings feel
good — but it means the player has to learn to tap *ahead* of their
motion, not directly at it. Worth watching during your playtest.

### Soft speed cap, not hard clamp
A hard `velocity = MAX` clamp feels like duct tape. Instead, above the
cap a per-frame fraction of the overshoot gets pulled back, so speed
asymptotes toward the cap rather than bouncing off it.

### Tap radius rather than asteroid hit-test
You don't need to click *on* an asteroid — anywhere within ~150px counts,
and the closest asteroid (by distance to its surface, not its center, so
big ones don't dominate) gets the tether. Picked this without your
explicit confirmation because pixel-perfect aim on small targets felt
wrong for a feel test. Easy to revert.

### World bounds bounce
Soft walls that reflect with restitution 0.5. Loses some energy to keep
escapes from cascading. Procedural field in slice 3 should hopefully make
this rare in normal play.

### Camera: scrollX/scrollY-driven, not `startFollow`
Phaser's built-in camera follow expects a GameObject; the ship is a raw
Matter body (no sprite, just drawn each frame from `body.position`).
Driving the camera manually each frame keeps things flexible — easy to
add lookahead, zoom, screen shake, etc. without fighting the built-in.

## Things I noticed while building

- **Matter velocity is per-step, not per-second.** First version had the
  ship escaping the world in 5 seconds because `setVelocity(280, ...)`
  meant 280 px/step = 16,800 px/s. Now all tuning constants are px/s and
  conversion is centralized in `toStep` / `toSec` in `GameScene.ts`.
- **Game instance is exposed on `window.game`** for live tuning and
  poking at state from devtools. Take it out before any release.

## Open questions for you (please answer after playing)

1. **Does the swing-arc feel right at default speeds?**
   The defaults are `INITIAL_SPEED 280`, `MAX_SPEED 900`, stiffness 0.9.
   If swings feel slow / floaty / too snappy / too clamped, where's the
   problem — speed, the cap, or the constraint itself?

2. **Is the radial-absorption-on-attach a feel problem in practice?**
   Specifically: when you tap an asteroid more or less in your direction
   of motion, the ship loses most of its speed. Is that a "skill issue
   you'd learn in a tutorial," or does it consistently break the flow
   and need a fix (e.g. partially preserve radial velocity, or a brief
   spring before the constraint snaps rigid)?

3. **Camera: too snappy, too laggy, or about right?**
   Lookahead is currently 25% of velocity capped at 220px, lerp 0.08. The
   speed-driven zoom-out is also pretty subtle — at max speed it pulls
   from 1.0 to ~0.9. Is the framing readable, or do you want more
   cinematic feel at high speed?

Once you've answered these, I'll move to slice 3 (procedural field) and
slice 4 (polish) with the right tuning baked in.
