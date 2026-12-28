# Mochi — hero pet redesign (v0.2)

Mochi is the first hero character for the 2140 / Nostr Pets visual redesign.
The brief was simple: **no more programmer-art flowers**. Mochi is a sleek
collectible "field companion" built for adults — matte soft-touch surfaces
instead of glossy toy plastic, advanced proportions, an intelligent gaze, and a
strict two-color identity: **Nostr purple + Bitcoin orange**.

![Mochi hero render](renders/mochi_hero_3q.png)

## Design pillars

- **One art direction, not five.** Clay/velvet-toy 3D rendered from one reusable
  Blender scene. Consistent proportions, matte materials and studio lighting.
- **Readable at any size.** 240 px round crop, 512 px sprite, 1024 px hero —
  large silhouettes, 2–4 colors per feature, no tiny detail that dies on a
  1.28" screen.
- **Expressive with a tiny rig.** Head, ears, tail, eyes and body are separate
  pivots. Blink, ear flicks, breathing, tail sway and a squishy hop are enough
  to feel alive without a huge animation budget.
- **Adult, not babyish — still friendly.** Big glossy eyes, baby blush, blep
  tongue and fang were removed. Smaller amber eyes with slim cat pupils, a calm
  closed smile, no cheeks, deep plum glove/sock color-blocking, matte felt grain
  and a dark indigo studio make Mochi feel like a premium companion character.
  Kids can still love it; adults won't feel talked down to.
- **Two-color identity.** Purple is always the body / structure; orange is
  always energy, eyes, tail, emblem, tag and trim. Neutrals (deep indigo, plum
  shade, white shine) only support those two colors.

## Palette

| Token | Hex | Use |
|---|---|---|
| Nostr purple | `#8B5CF6` | Body / head |
| Deep plum | `#2E1065` | Gloves, socks, collar, nose/mouth, ear tips |
| Violet shade | `#5B21B6` | Ear shading |
| Lilac | `#C4B5FD` | Stage top |
| Bitcoin orange | `#F7931A` | Tail, inner ear, collar tag, emblem, trim |
| Burnt orange | `#C2410C` | Iris / tail base |
| Amber | `#FBBF24` | Iris / tail tip |
| Indigo | `#1E1B4B` | Eye rim |
| Off-white | `#FFFDF8` | Eye shine / speculars |

## Materials (anti-plastic pass)

- Soft-touch matte fur/paws: `roughness 0.55–0.58`, low coat `0.04`, sheen
  `0.38`, plus subtle procedural felt grain (bump) in Blender renders.
- Tail / ears: satin gradient textures, not clear-coated vinyl.
- Collar: matte woven look; tag: brushed orange metal (`metallic 0.85`, `roughness 0.34`).
- Lighting: dark indigo studio, violet fill, strong orange rim — product-shot mood.

## Animation clips

| Clip | Frames @ 24 fps | What happens |
|---|---|---|
| `Idle` | 36 (1.5 s loop) | Breathing squash, head tilt/look, tail sway, two ear flicks, one blink |
| `Greet` | 24 (1.0 s loop) | Anticipation squash → hop → landing squash → happy squint, tail wag, ear perk |

Both clips are baked into the GLB and rendered as transparent WebP loops.

## Files

### Blender source
- `mochi.blend` — scene with figures, stage, lights, camera, NLA clips
- `build_mochi.py` — fully procedural, reproducible build script
- `textures/` — gradient textures (`Tail_Sunset.png`, `Eye_Iris.png`)

### Renders
- `renders/mochi_hero_3q.png` — hero beauty shot (1024²)
- `renders/mochi_front.png` — front portrait (1024²)
- `renders/mochi_hero_3q_left.png` — left 3/4 view (1024²)
- `renders/mochi_avatar_512.png` / `renders/mochi_avatar_240.png` — round avatar / device face

### Desktop / mobile exports
- `export/mochi.glb` — 2.4 MB, 29 meshes, 35 nodes, clips `Idle` + `Greet`,
  packed gradient textures (use with `@react-three/fiber` / three.js)
- `export/mochi_idle.webp` / `export/mochi_greet.webp` — 512² transparent
  animated loops, 24 fps (≈340–550 KB)
- `export/mochi_idle_poster.png` / `export/mochi_greet_poster.png` — static fallback / reduced motion
- `export/mochi_idle_240.webp` / `export/mochi_greet_240.webp` — 240² animated
  loops (~210–330 KB)
- `export/mochi_idle_sheet_240.webp` (6×6) / `export/mochi_greet_sheet_240.webp` (6×4) — sprite sheets

Open `preview.html` in a browser for a quick visual review.

## Rebuild

```bash
blender --background --python design/pets/mochi/build_mochi.py -- \
  --render beauty --render sprites --render export
python3 design/pets/mochi/package_mochi.py
```

`build_mochi.py` rebuilds geometry, materials, stage, NLA clips, beauty renders,
transparent sprite frames, and the GLB. `package_mochi.py` packs the frames into
WebP loops, 240 px versions, sprite sheets and the round avatars.

## Recommended app integration (desktop / mobile)

1. **Web surface:** use `mochi_idle.webp` / `mochi_greet.webp` for the pet stage
   on desktop and mobile — cheap, crisp, transparent, reduced-motion-safe with
   the poster PNG fallback. Reserve the GLB for the 3D mode and rotatable
   character sheet / photo mode.
2. **Asset contract:** the renderer only needs `{ clip, mood, action }` mapped to
   a clip + poster. Start by wiring Mochi as the first redesigned species /
   hero pet, leaving the old `PetsStageVisual` SVG path as a legacy fallback for
   other species until they get the same treatment.
3. **Next production batch:** 2–3 more body archetypes (quadruped, blob/sprite)
   built from the same Blender template + palette system; then a layered hero
   environment diorama (cozy home) built to the same 240 px / 512 px export
   contract.
