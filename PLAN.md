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
| Tile types | **Purely visual**, no gameplay effect |
| Art direction | **Real-life tabletop model** of a fantasy mountain valley. **Everything stays below the camera and never blocks the view of the board.** |

## 3. Hex math (`src/hex/hexMath.ts`, no Three.js dependency)

- **Axial coordinates** `(q, r)`, `s = -q - r`. Board of radius `R`: all tiles with `max(|q|,|r|,|s|) ≤ R`.
- **Pointy-top tiles**: `x = size·√3·(q + r/2)`, `z = size·1.5·r`. With this orientation the board's edge midpoints lie on the ±z axis, so the camera sits on **+z** looking toward −z.
- **Near edge** = tiles with `r = R`, `q ∈ [−R, 0]` (R+1 tiles).
- **Start tile** = `(q = −⌈R/2⌉, r = R)`. Covers the unique middle for R = 2 and the "left" tie-break for R = 1 and R = 3 (screen-left = −x).
- Functions: `generateBoard(R)`, `axialToWorld`, `worldToAxial` (with cube rounding), `neighbors(tile, R)` (board-filtered), `isLegalMove(from, to)`, `startTile(R)`.

## 4. Interaction (`src/input/drag.ts`)

Pointer Events (one code path for mouse, touch, pen):

1. **Pointer down on the figure**: capture the pointer and highlight the legal neighbour tiles, styled like a subtle painted or lit outline.
2. **Pointer move**: raycast onto the board's flat plane, not onto meshes, which keeps the drag smooth. The figure is *lifted as if picked up by hand*, and its shadow gets softer and wider. The hovered tile gets a strong highlight if it's a legal target.
3. **Pointer up**
   - On a legal neighbour: the figure is set down there with a short ease and a small settle bounce.
   - Anywhere else: it eases back to its original tile.
4. Mobile: `touch-action: none` on the canvas, an enlarged invisible hit area around the figure, pixel ratio capped at 2.

## 5. Art direction: a fantasy diorama on a table

The look is that of a hand-built, painted scale model, like a wargaming board or model-railway scenery, photographed up close.

### 5.1 The model
- **Hexagonal plinth**: a dark stained wooden base with a bevelled edge. Above the wood, the **cut sides show layered earth and rock strata**, the classic diorama cross-section.
- **The board**: modular hex tiles with **thin visible seams**, so the grid reads clearly and looks like real terrain tiles.
- **Mountain ring**: generated from layered noise, sculpted around the board's hexagonal outline on the plinth. Coloured by height and slope: painted rock on steep faces, model snow (white, slightly sparkly) on peaks, scree and static-grass texture at the bottom.
- **Table**: a wooden tabletop under the plinth, softly out of focus at the edges of the frame.

### 5.2 Visibility rule: nothing blocks the board
- All geometry stays **below the camera** and inside the camera view.
- Mountain heights are **clamped by a visibility limit**. For every mountain point, the maximum height is the height of the line of sight from the camera to the board edge behind that point, minus a margin.
  - The near side automatically becomes low foothills.
  - The sides and far side can rise higher as a backdrop.
- Verified by an automated test that casts rays from the camera to every tile's corners and checks that nothing blocks them, for all three board sizes.

### 5.3 Tile types (visual only, seeded random layout)

| Tile | Miniature look | Fantasy touch |
|---|---|---|
| Snowfield | Model snow powder with a gentle sparkle | Faint blue glints |
| Frozen lake | Glossy, cracked, semi-transparent resin | Frost crystals at the edges |
| River | Glossy resin water, sculpted ripples, painted foam; subtle flowing animation | Light mist strands |
| Marsh | Dark mud, resin pools, miniature reeds | Tiny glowing wisps (like embedded LEDs) |
| Alpine meadow | Static grass, little flower dots, pebbles | — |
| Pine forest | A few miniature snow-dusted pines | — |
| Rocky scree | Loose stones and small boulders | Glowing crystal outcrops |

- Layout comes from a seed, so the same seed gives the same board. The start tile is always a "walkable-looking" type (snow, meadow or scree).
- Phase 1: each river tile flows on its own. **Later:** a river that runs continuously across several tiles, using generated paths and edge-matched river pieces.

### 5.4 The figure
A **painted miniature figure on a round base**: a cloaked wanderer holding a lantern with a tiny warm glow, so it stays visible on snow. Taken from a CC0 pack (KayKit or Quaternius), with a placeholder pawn until then.

### 5.5 Lighting and camera feel ("photographing a model")
- Indoor lighting: a **warm key light** like a desk lamp, a cool fill light, soft shadows, contact shadows under the figure and props.
- **Tilt-shift / depth of field**: the board is sharp and the table and nearest foreground blur slightly. This is the strongest "miniature" cue, and it's easy because the camera is fixed.
- Studio-style environment lighting (indoor HDRI) for reflections on the ice and water.
- Cinematic tone mapping (AgX/ACES), light bloom for the glowing details, SMAA anti-aliasing.
- **No world-scale fog and no falling snow.** They would break the tabletop illusion. Mist stays local to the marsh and river tiles.
- Real-world scale: a tile is about 5 cm across and the camera is about 60–80 cm away, so the depth of field looks physically right.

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
│  ├─ board/board.ts          # tile meshes, seams, highlights, dispose
│  ├─ board/plinth.ts         # wooden base + strata sides
│  ├─ terrain/tileTypes.ts    # tile type definitions + seeded layout
│  ├─ terrain/mountainRing.ts # noise mountains + visibility limit
│  ├─ materials/              # water, ice, marsh, snow, mountain shaders
│  ├─ env/                    # lights, HDRI, table, post-processing
│  ├─ piece/figure.ts         # miniature + lantern glow
│  ├─ input/drag.ts           # pointer events, raycast, snapping
│  └─ ui/sizeSelect.ts        # 1×1 / 2×2 / 3×3 → rebuild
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
7. **Tile types, part 1**: snow, meadow, scree, forest.
8. **Tile types, part 2**: ice, river, marsh (glossy resin and animated shaders).
9. **Miniature feel**: tilt-shift depth of field, bloom, glowing details, lantern figure.
10. **Quality levels** and testing on real devices (iOS Safari, Android Chrome).
11. *(Later)* Rivers connected across tiles; "new map" (re-seed) button.

## 9. Verification

- Unit tests: hex math, rules, start tile, visibility (nothing blocks the view of any tile).
- Manual checks: desktop Chrome, Firefox and Safari; a real iPhone and an Android phone. Drag in portrait and landscape.
- Visual check through screenshots at each art milestone.
