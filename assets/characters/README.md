# Character art (faces, headgear and outfits)

Put your images here, then run `node scripts/build-characters.js` and rebuild the app.

- `faces/`    the base head: boy and girl, both free
- `headgear/` hats, hoods, helmets, crowns, wolf ears... drawn on top of the face
- `outfits/`  clothes and body

**File name = `<id>_<price>.png`**   (`hood-up_40.png` = "Hood up", 40 coins; `girl_0.png` or `girl.png` = free)
Every id must be unique across all three folders.

**Layers:** outfit first, then the face, then the headgear on top. "None" (no headgear) is built in and free.

**Layout (all images 512x512, transparent PNG, front view)**
- Headgear zone: y 0-130 (tall hats, ears and crowns go here)
- Face: y about 125-315, about 185 px wide, centered, chin at y 315
- Outfit: neckline at y 295, bottom at y 505, up to 300 px wide at the shoulders
- Headgear is drawn exactly where it sits on the face (same canvas), so it lines up when stacked.
- Keep each file under about 150 KB.
