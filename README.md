# Stellar Tether — Phaser 3 prototype

Finger-as-tether feel test. Slices 1 + 2 only: one ship, a hand-placed
chain of ~8 asteroids, swing physics, camera follow, debug overlay.
No procedural field, no polish pass yet — that's slices 3 + 4.

## Run

```bash
npm install
npm run dev
```

Open http://localhost:5173 .

## What to test

The single question this prototype answers:

> **Does chaining swings feel good?**

Try this for ~30 seconds:

1. **One orbit.** Click+hold near a planet → the ship locks onto it
   (subtle dashed indicator, lock-on ring around the planet) and starts
   a clean circular orbit. Release → tether vanishes and **gravity takes
   over**. The ship coasts on a curved trajectory that's a real
   inverse-square gravity sum across all nearby planets.
2. **A chain.** Mid-flight, click+hold on the next planet. Release.
   Click the next one. Repeat. Between grabs you'll feel each planet
   tugging the trajectory.
3. **Throttle.** Hold **↑** to fire the engine and gain speed (visible
   flame); hold **↓** to brake. Combine with gravity to slingshot.
4. **Reset:** press **R** to drop back to spawn with fresh momentum.

**Note**: gravity is *suppressed* while tethered. The rigid distance
constraint provides centripetal force during orbit; gravity would
double-count and destabilise it. The dashed line is the tether; the
faint halos around planets show where their gravity is meaningful.

Look for: floatiness, stickiness, jitter, weird velocity loss on
attach, awkward camera moments. Note timestamps if anything feels
off — the next pass tunes from your feedback.

## Tuning knobs

All in [`src/config.ts`](src/config.ts). Edit and Vite hot-reloads:

| Knob                       | Effect                                                  |
| -------------------------- | ------------------------------------------------------- |
| `SHIP_INITIAL_SPEED`       | Spawn momentum (px/s)                                   |
| `SHIP_MAX_SPEED`           | Soft asymptote — ship can pass briefly, gets pulled back |
| `SHIP_SOFT_CAP_DRAG`       | How aggressively the cap pulls excess speed back        |
| `TETHER_STIFFNESS`         | 1 = rigid distance constraint, <1 = some give           |
| `TETHER_DAMPING`           | Suppresses constraint oscillation                       |
| `TETHER_TAP_RADIUS`        | px from tap point to count as a hit on an asteroid     |
| `RELEASE_BOOST`            | Velocity multiplier applied at release (1 = none)       |
| `CAMERA_LERP`              | Camera follow snappiness                                |
| `CAMERA_LOOKAHEAD`         | Fraction of velocity used as look-ahead offset          |
| `CAMERA_LOOKAHEAD_MAX`     | Cap on look-ahead in px                                 |
| `CAMERA_ZOOM_SPEED_FACTOR` | How much speed pulls zoom out                           |
| `CAMERA_ZOOM_LERP`         | Zoom snappiness                                         |

All speed values are in **pixels per second** (the Matter integration
internally uses pixels per step — conversion is hidden in `GameScene.ts`).

## On-screen debug overlay

Top-left HUD shows:
- `speed` — current ship speed in px/s, plus the soft cap
- `tether` — `YES`/`no` and the active tether length
- `zoom` — current camera zoom

## Feedback I'm looking for

After playing, please answer the questions in [NOTES.md](NOTES.md). Three
specific ones at the bottom — those will determine what slice 3 looks like.

## Controls

| Input             | Action                                          |
| ----------------- | ----------------------------------------------- |
| Click / hold      | Tether to nearest planet within 150 px of click |
| Release           | Detach, ship continues with current momentum    |
| ↑ (hold)          | Thrust along velocity direction                 |
| ↓ (hold)          | Brake                                           |
| Mouse wheel       | Zoom (manual zoom multiplies speed-zoom)        |
| 0                 | Reset manual zoom to 1×                         |
| R                 | Respawn at world center with fresh momentum     |

## Stack

- Phaser 3.90 + Matter.js (built-in) — distance constraints for the tether
- Vite + TypeScript
- Programmer art only (Graphics primitives — no images)
