# DON'T LOOK BACK

A 3D psychological horror game built with **Three.js**, **TypeScript**, **Vite**, and **Web Audio API**, optimized for low-end Chromebooks and desktop browsers.

## Features

- **Dark Atmosphere & Lightweight Lighting**: Atmospheric exponential fog, dark grimy corners, pooled nearby flickering fluorescent ceiling lights, and readable objectives (Power Breakers, Batteries, Exit Sign) without expensive per-light shadows.
- **Directional Flashlight (`FlashlightSystem.ts`)**: Smoothly damped directional beam, 3 adjustable beam modes (`WIDE / SHORT`, `BALANCED`, `FOCUSED / FAR`), battery drain, collectible spare batteries, low-battery sputter, event-driven flickering, and dim close-range navigation fill.
- **The Green Entity (`GreenEntityModel.ts`, `GreenEntityAnimator.ts`, `GreenEntityAI.ts`)**:
  - Custom lightweight procedural 3D humanoid rig with mottled sickly green skin, oversized head, glossy pupil-less black eyes with gaze tracking, wide fixed smile that opens into a wide jagged-tooth jumpscare maw, ultra-long arms/fingers, and bent-knee legs.
  - Smoothly blended animations: `IDLE`, `SNEAK`, `DANCE`, `SPRINT`, `DISAPPEAR`, and `SCARE`.
  - 8-state AI (`IDLE`, `PATROL`, `INVESTIGATE`, `OBSERVE`, `STALK`, `CHASE`, `SEARCH`, `DISAPPEAR`) with grid BFS pathfinding, fair line-of-sight/lighting/noise perception, and last-known-position searching.
- **Modular Scare Director (`ScareDirector.ts`)**: Coordinates `EXPLORATION`, `STALKING`, and `CHASE` horror pacing with cooldowns, fairness rules, lighting/audio synchronization, and 9 scare event types (`Distant Silhouette`, `Quick Crossing`, `The Peeker`, `Distant Observation`, `Behind You`, `The Flicker`, `False Safe Room`, `Sudden Close`, `Chase Initiation`) across 5 escalating levels.
- **Procedural Horror Audio (`AudioEngine.ts`)**: Dynamic ambient drone reacting to pacing and entity proximity, unique entity footsteps/observe cues/chase shriek/scare stings, fluorescent crackle, and player SFX.
- **Chromebook Graphics Presets & Creature Lab**: `LOW` / `MEDIUM` / `HIGH` quality settings plus a dedicated **Creature Lab** mode to inspect The Green Entity and all 6 animations up close.

## Controls

- `WASD` / `Arrow Keys`: Move
- `Click` / `Drag` (or `Q` / `Z`): Look
- `Shift`: Sprint
- `C` / `Ctrl`: Crouch (quieter, harder to detect)
- `E`: Activate Power Breaker / Pick up Battery / Escape Exit
- `F`: Toggle Flashlight
- `R` / `Scroll Wheel`: Cycle Flashlight Range (`WIDE / SHORT`, `BALANCED`, `FOCUSED / FAR`)
- `B` / `3`: Load Spare Battery
- `Esc` / `P`: Pause Menu

## Development

```bash
npm install
npm run dev
npm run build
```
