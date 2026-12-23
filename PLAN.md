# 3D Hex Diorama — Plan

A browser game showing a **fantasy mountain valley built as a real-life tabletop model (diorama)**.
The player picks a board size, and a single miniature figure can be dragged (mouse or touch) to adjacent hex tiles.

## 1. Tech stack

| Choice | Why |
|---|---|
| **Three.js** | Lightweight (~150 KB gz), fast mobile load, huge ecosystem, full control over the look |
| **TypeScript + Vite** | Type safety, instant dev server, simple static build |
| **Vitest** | Unit tests for hex math and rules |
| Static hosting (GitHub Pages / Netlify / Vercel) | No backend needed |

Rejected: Unity WebGL (10–30 MB builds, weak mobile web), Godot web (large WASM, mobile issues), Babylon.js (valid, but heavier than needed).

## 2. Decisions

| Topic | Decision |
|---|---|
| Board sizes | Dropdown **1×1 / 2×2 / 3×3** = number of **rings around a centre tile** → **7 / 19 / 37 tiles** (`3R(R+1)+1`). Default 3×3. |
| Board shape | Hexagon of hexagons |
| Camera | **Fixed**, 45° elevation, positioned beyond the **middle of the near edge**, looking at the board centre. No orbit/zoom. |
| Starting tile | Tile on the near edge closest to the camera. Ties (R = 1 and R = 3, even number of edge tiles) → **left one** from the player's view. |
| Movement | Only to one of the **6 adjacent tiles**, never off the board |
| Cells | **No tiles or tile types.** The hex grid is just **lines projected onto one continuous winter landscape**; the figure stands on the snow. |
| Art direction | **Real-life tabletop model** of a fantasy snowy mountain valley. **Everything stays below the camera and never blocks the view of the board.** |

## 3. Hex math (`src/hex/hexMath.ts`, no Three.js dependency)

- **Axial coordinates** `(q, r)`, `s = -q - r`. Board of radius `R`: all tiles with `max(|q|,|r|,|s|) ≤ R`.
- **Pointy-top tiles**: `x = size·√3·(q + r/2)`, `z = size·1.5·r`. With this orientation the board's edge midpoints lie on the ±z axis, so the camera sits on **+z** looking toward −z.
- **Near edge** = tiles with `r = R`, `q ∈ [−R, 0]` (R+1 tiles).
- **Start tile** = `(q = −⌈R/2⌉, r = R)`. Covers the unique middle for R = 2 and the "left" tie-break for R = 1 and R = 3 (screen-left = −x).
- Functions: `generateBoard(R)`, `axialToWorld`, `worldToAxial` (with cube rounding), `neighbors(tile, R)` (board-filtered), `isLegalMove(from, to)`, `startTile(R)`.

## 4. Interaction (`src/input/drag.ts`)

Pointer Events (one code path for mouse, touch, pen):

The mouse pointer is a **3D human hand** in the scene (`src/hand/hand.ts`): procedural palm, jointed fingers and thumb, held level, with no arm or sleeve. It hovers at dangling height under the pointer, casts a real shadow on the board, and blends between poses: open, ready to pinch over the figure, pinching. The point between thumb and index tips always sits exactly on the pointer target.

1. **Pointer down on the figure**: the hand pinches the **loop on top of the backpack** and the adventurer is snatched up into it. Capture the pointer and highlight the legal neighbour tiles.
2. **Pointer move**: the pinch point follows the pointer ray at a fixed height above the snow. The adventurer **dangles** from it as a pendulum (Verlet, "miniature time" gravity), pedalling and flailing at first, then sulking with crossed arms until he is swung again. The tile under the hand gets a strong highlight if it's a legal target.
3. **Pointer up**
   - On a legal neighbour (or over his own tile): he is **dropped** and falls onto the tile centre, landing with a squash and a puff of snow.
   - Anywhere else: he is tossed back home in a hop.
   - On any landing there is a **30% chance he trips onto his belly**: he kicks and pounds the snow, lifts his head and **swears** (a comic speech bubble with grawlix symbols, plus a synthesized gibberish voice), then gets up and dusts himself off.
4. Mobile: `touch-action: none` on the canvas, an enlarged invisible hit area around the figure, pixel ratio capped at 2.

## 5. Art direction: a fantasy diorama on a table

The look is that of a hand-built, painted scale model, like a wargaming board or model-railway scenery, photographed up close.

### 5.1 The model
- **Hexagonal plinth**: a dark stained wooden base with a bevelled edge. Above the wood, the **cut sides show layered earth and rock strata**, the classic diorama cross-section.
- **The valley**: one continuous winter landscape: snow drifts and wind ripples, a frozen stream with glossy ice, snow-capped boulders. The **hex grid is drawn by the terrain shader** as thin lines that follow the snow exactly; legal-move outlines and the hovered cell are drawn the same way, with a faint glow.
- **Mountain ring**: warped ridged noise with rock terraces, shaped by a droplet-erosion simulation (gullies, scree fans) on a 1 mm grid. Painted from the erosion maps: banded granite on cliffs, snow on ledges and in couloirs, wind-scoured ridges, darkened crevices. Snowy pine groves on the side and back foothills.
- **Table**: a wooden tabletop under the plinth, softly out of focus at the edges of the frame.

### 5.2 Visibility rule: nothing blocks the board
- All geometry stays **below the camera** and inside the camera view.
- Mountain heights are **clamped by a visibility limit**. For every mountain point, the maximum height is the height of the line of sight from the camera to the board edge behind that point, minus a margin.
  - The near side automatically becomes low foothills.
  - The sides and far side can rise higher as a backdrop.
- Props (pines, boulders) are only placed where they stay under every sight line, and keep the cell centres clear for the figure.
- Verified by an automated test that casts rays from the camera to the snow surface at every cell's centre and corners (valley terrain counts as a blocker too), for all three board sizes and 11 screen shapes.

### 5.4 The figure
A **little winter adventurer** built procedurally from primitives on a joint rig (`src/piece/rig.ts`): wide-brimmed hat with a feather, ginger beard, red quilted coat, scarf, backpack with bedroll and grab loop, mittens, and a lantern with a tiny warm glow (kept hanging upright). No base, because he is alive.
Animation (`src/piece/figure.ts`) is procedural: poses are sets of joint angles, crossfaded between states (idle, carried, falling, landing, belly flop). While idle he breathes, blinks and fidgets every few seconds: looks around, stretches and yawns, shivers, taps his foot, raises the lantern, stamps his feet, adjusts his hat. After landing he shuffles round to face the player again.
Sounds are synthesized with Web Audio (no files) and can be muted from the HUD.

### 5.5 Lighting and camera feel ("photographing a model")
- Indoor lighting: a **warm key light** like a desk lamp, a cool fill light, soft shadows, contact shadows under the figure and props.
- **Tilt-shift / depth of field**: the board is sharp and the table and nearest foreground blur slightly. This is the strongest "miniature" cue, and it's easy because the camera is fixed.
- Studio-style environment lighting (indoor HDRI) for reflections on the ice and water.
- Cinematic tone mapping (AgX/ACES), light bloom for the glowing details, SMAA anti-aliasing.
- **No world-scale fog and no falling snow.** They would break the tabletop illusion.
- Real-world scale: a cell is about 5 cm across and the camera is about 60–80 cm away, so the depth of field looks physically right.

### 5.6 Camera framing
The camera distance is calculated so the **whole model, plinth included, fits the screen** in both landscape and portrait, always at 45°. On window resize only the distance and aspect ratio are recalculated.

## 6. Assets and performance

- **CC0 only**: Poly Haven and ambientCG (textures, HDRIs), KayKit and Quaternius (models).
- Models as **GLB** with meshopt/Draco compression, textures as **KTX2** (lower GPU memory on phones).
- Budget: **60 fps on a mid-range phone**, total download **under 10 MB**.
- Quality levels:
  - **High**: shadows, depth of field, bloom, particles.
  - **Low**: no depth of field or bloom, cheaper shadows.
  - Picked automatically, with a manual override.

## 7. Project structure

```
3d-game/
├─ index.html                 # canvas + size <select> overlay
├─ public/assets/             # GLB models, KTX2 textures, HDRI
├─ src/
│  ├─ main.ts                 # bootstrap, render loop, resize
│  ├─ scene.ts                # renderer, camera fit, quality tiers
│  ├─ hex/hexMath.ts          # pure hex math + rules
│  ├─ board/board.ts          # plinth + landscape + grid + props
│  ├─ board/plinth.ts         # wooden base, geology walls, terrain mesh
│  ├─ board/hexGrid.ts        # hex grid + highlights projected by the terrain shader
│  ├─ terrain/mountains.ts    # valley, stream, mountains, erosion pipeline, sight-line cap, painting
│  ├─ terrain/erosion.ts      # droplet + thermal erosion
│  ├─ terrain/props.ts        # instanced pines and boulders
│  ├─ materials/              # procedural textures, shader patches
│  ├─ env/                    # lights, HDRI, table, post-processing
│  ├─ piece/                  # adventurer rig, procedural animation, pendulum, snow puffs
│  ├─ audio/voice.ts          # synthesized voice and thuds
│  ├─ input/drag.ts           # pointer events, raycast, snapping
│  ├─ hand/hand.ts            # 3D hand pointer
│  └─ ui/                     # size select, speech bubble
└─ tests/
   ├─ hexMath.test.ts
   └─ visibility.test.ts
```

## 8. Milestones

Gameplay first with placeholder art; the visuals are layered on without changing the game logic.

1. **Scaffold**: Vite + TypeScript + Three.js, canvas that resizes, size dropdown.
2. **Hex math + tests**: tile counts 7/19/37, neighbours, move legality, start tile including the tie-break.
3. **Placeholder board**: hex tiles, fixed 45° camera that fits the board, figure on the start tile.
4. **Drag & drop**: legal-move highlights, lift, snap or ease back. Desktop and mobile.
5. **Diorama base**: plinth with strata sides, table, indoor lighting, shadows, tone mapping.
6. **Mountain ring** with the visibility limit and its test.
7. **Winter landscape** with the hex grid projected onto it (replaces the earlier tile-types idea): snowy valley, frozen stream, pines, boulders, eroded mountains.
8. **Snow and ice finish**: snow sparkle, ice reflections and depth.
9. **Miniature feel**: tilt-shift depth of field, bloom, glowing details, lantern figure.
10. **Quality levels**, performance (move erosion to a Web Worker) and testing on real devices (iOS Safari, Android Chrome).
11. *(Later)* "New map" (re-seed) button.

## 9. Verification

- Unit tests: hex math, rules, start tile, visibility (nothing blocks the view of any grid cell).
- Manual checks: desktop Chrome, Firefox and Safari; a real iPhone and an Android phone. Drag in portrait and landscape.
- Visual check through screenshots at each art milestone.
