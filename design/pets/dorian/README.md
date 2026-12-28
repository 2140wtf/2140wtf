# Dorian — Dorian Nakamoto companion (v0.4 — reference-match pass)

Dorian is the second redesigned 2140 Pets hero: a stylised matte-clay 3D take
on the green/orange/purple Dorian Nakamoto reference — elderly green-skinned
face in round thin silver wire glasses, heavy hooded tired eyes, thick dark
brows, broad nose, continuous pursed down-turned frown, huge electric-orange
frizz halo of ~780 twisted curls, tailored magenta-purple pinstripe suit with
structured padded shoulders, white shirt cuffs, black tie with orange ₿ glyphs,
and crossed arms with one visible green hand resting on the opposite bicep.

The v0.4 pass replaced the puffy spherical body with a single tailored loft
jacket and swept-tube sleeves, raised the crossed arms to chest height with a
clear diagonal overlap, removed the visible scalp cap, rebuilt the mouth as a
continuous olive-skin-tone downturned frown, flattened/widened the nose, made
the studio pure black with strong orange rim lighting, and matched the
saturated orange / lime-green / magenta-purple palette.

![Dorian hero render](renders/dorian_hero_3q.png)

## Design notes

- **Adult-first, still charming:** grumpy, dignified, arms-crossed grandfather
  energy — designed for adult Nostr users while still being a friendly toy.
- **Palette:** green skin (`#8CBF45`), vivid Bitcoin orange hair (`#FF4F00`),
  deep purple pinstripe suit (`#8E16BE` + `#C9A6F8` stripes), white shirt,
  black tie with orange ₿ glyphs (`#F7931A`), brushed silver glasses.
- **Matte, not plastic:** felt micro-grain + soft-touch roughness; suit fabric
  has fine lilac pinstripes; hair is matte fibrous clay with darker base mass
  and bright curls.
- **Expressiveness on a small rig:** breathing torso, head nod/tilt, tie sway,
  hair bounce, eyelids/blink, confident squint.
- **Detail set:** hooded tired eyes, eye bags, forehead wrinkles, glabella
  creases, nasolabial folds, thick brows, rectangular wire glasses with lens
  glints and temples, 5 orange ₿ glyphs on the tie (Noto Sans U+20BF), 3 jacket
  buttons, white shirt cuffs, clasped green hands.

## Animation clips

| Clip | Frames @ 24 fps | What happens |
|---|---|---|
| `Idle` | 36 (1.5 s loop) | Breathing, subtle head scan/tilt, tie sway, hair sway, one blink |
| `Greet` | 24 (1.0 s loop) | Dignified hop + squash, approving double nod, hair bounce, tie swing, confident squint + blink |

## Files

- `dorian.blend` — Blender scene (model, materials, stage, lights, NLA clips)
- `build_dorian.py` — reproducible procedural build / animation / export script
- `package_dorian.py` — packs sprite frames into WebP loops, sheets and avatar
- `renders/dorian_hero_3q.png`, `dorian_front.png`, `dorian_hero_3q_left.png`
- `renders/dorian_avatar_512.png`, `dorian_avatar_240.png`
- `export/dorian.glb` — 6.5 MB, 84 meshes, 90 nodes, clips `Idle` + `Greet`
- `export/dorian_idle.webp` / `dorian_greet.webp` — 512² transparent loops
- `export/dorian_idle_240.webp` / `dorian_greet_240.webp` — 240² loops
- `export/dorian_*_sheet_240.webp` — sprite sheets (6×6 idle, 6×4 greet)
- `export/dorian_*_poster.png` — static fallback / reduced motion
- `textures/Suit_Pinstripe.png` — 256² repeating pinstripe map
- `preview.html` — local preview page

## Rebuild

```bash
blender --background --python design/pets/dorian/build_dorian.py -- \
  --render beauty --render sprites --render export
python3 design/pets/dorian/package_dorian.py
```
