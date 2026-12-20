# Penn-ar-Bed Hero Assets Drop-In Guide (`pnpm assets:import`)

All four hero assets (`barque`, `npc_yannig`, `npc_katell`, `cottage_house`) ship out-of-the-box with Poly Haven CC0 1K/2K PBR materials and zero Quaternius environment geometry. If you want to swap in custom sculpted or photogrammetry hero models (e.g., from **Sketchfab** or **Mixamo**), you can replace any of them in **one command**.

---

## 1. Quick 1-Command Workflow

1. Download a `.glb` (or export `.glb` from Blender, see §4 below).
2. Rename the file to match the target hero asset ID and drop it into `apps/client/incoming_assets/`:
   - `apps/client/incoming_assets/barque.glb`
   - `apps/client/incoming_assets/npc_yannig.glb`
   - `apps/client/incoming_assets/npc_katell.glb`
   - `apps/client/incoming_assets/cottage_house.glb`
3. *(Optional)* Add a sidecar `<name>.meta.json` (`source`, `author`, `license`) in `apps/client/incoming_assets/` so `manifest.json` records proper attribution.
4. Run from the repository root:

```powershell
# Preview normalization, scaling, and fallback nodes without modifying public/assets/
pnpm assets:import --dry-run

# Import & optimize all .glb files in apps/client/incoming_assets/
pnpm assets:import

# Or import a single hero target
pnpm assets:import --target=barque
```

`scripts/import-hero-assets.mjs` automatically:
- Normalizes scale, centering (`X/Z = 0`), and ground/waterline pivot (`min.y = 0` for NPCs/cottage, `min.y ≈ -0.35` for `barque`) using **skinned-mesh-safe parent wrapper nodes** (never corrupting skeleton bind matrices).
- Preserves or synthesizes runtime sub-node contracts (`barque-hull` + `barque-helm-tiller` at stern `[0, 0.7, -1.75]` for boats; `Head` bone alias + `idle` animation clip fallback for NPCs).
- Resizes embedded textures (`1024px` for `barque`/`npc_*`, `2048px` for `cottage_house`) and encodes them as **lossy WebP** (`EXT_texture_webp`) + **Meshopt** (`EXT_meshopt_compression`).
- Updates `apps/client/public/assets/manifest.json` for each imported hero ID.

---

## 2. Verified Free Sketchfab Hero Models (CC-BY / glTF Downloadable)

All Sketchfab links below were verified live against the Sketchfab Data API (`isDownloadable: true`, `CC-BY-4.0`, `HTTP 200`, glTF/GLB format available via **"Download 3D Model → glTF"**):

### `barque.glb` — Wooden Fishing Boats & Sailboats
- **Gislinge Viking Boat** (`CC-BY-4.0`, ~29k tris, clinker-built Nordic/Atlantic wooden boat)  
  https://sketchfab.com/3d-models/gislinge-viking-boat-01098ad7973647a9b558f41d2ebc5193
- **Fishing boat** by Pabooklas (`CC-BY-4.0`, ~7.2k tris, classic wooden fishing boat)  
  https://sketchfab.com/3d-models/fishing-boat-f4b38ccf5ffb46018aa7931c0e106654
- **Old wooden boat** by pnhtuan7 (`CC-BY-4.0`, ~13.3k tris, weathered timber hull)  
  https://sketchfab.com/3d-models/old-wooden-boat-c62fa438ea0e464dbb23e0ca5ff03727
- **Wooden Boat** by donnichols (`CC-BY-4.0`, ~8.8k tris)  
  https://sketchfab.com/3d-models/wooden-boat-627ba38e06aa4536b90706a8626c74d4
- **3D Model of a Classic Wooden Boat** by M.Tanveer (`CC-BY-4.0`, lightweight low-poly timber hull)  
  https://sketchfab.com/3d-models/3d-model-of-a-classic-wooden-boat-37587a00ae37412d8cc2bceb4d1010d1
- **3D Sailing Ship - Wooden Decoration** by manix3d (`CC-BY-4.0`, ~47k tris, square-rigged wooden vessel)  
  https://sketchfab.com/3d-models/3d-sailing-ship-wooden-decoration-free-model-a66b015e4e63432295cee3ae8f4f914e

### `cottage_house.glb` — Breton / Medieval Stone Cottages
- **Mossy Medieval Stone Cottage** by iGauravRajput (`CC-BY-4.0`, ~66k tris, weathered stone & timber cottage)  
  https://sketchfab.com/3d-models/mossy-medieval-stone-cottage-3d-model-free-1bce58152cb64cceabe58d3e21e9cb72
- **Medieval House** by DoniTodorov (`CC-BY-4.0`, ~27.8k tris, stone/timber medieval house)  
  https://sketchfab.com/3d-models/medieval-house-a8ad9d2723444b1b8ac054c232e61f12
- **Medieval House 3** by animau3d (`CC-BY-4.0`, lightweight medieval stone & timber dwelling)  
  https://sketchfab.com/3d-models/medieval-house-3-cf179aa6dc0944f1974ce3f7812031a6

### `npc_yannig.glb` & `npc_katell.glb` — Fishermen & Villagers
- **Old Fisherman** by Bente.Schoone (`CC-BY-4.0`, ~28.8k tris, weathered Breton-style seafarer)  
  https://sketchfab.com/3d-models/old-fisherman-1359f1408b6c4dccae835f26cc70f5f2
- **Parameswara Chronicles: Fisherman Idle** by helmi.norman (`CC-BY-4.0`, ~4.6k tris, rigged/idle fisherman)  
  https://sketchfab.com/3d-models/parameswara-chronicles-fisherman-idle-31fa443882104fcf84dd49d104683932
- **Fish-er-man** by relexy (`CC-BY-4.0`, ~3k tris)  
  https://sketchfab.com/3d-models/fish-er-man-8a7480e19b864ce39aec1711074b7ed0
- **Handpainted Woman Villager** (`CC-BY-4.0`, village woman NPC base)  
  https://sketchfab.com/3d-models/lowpoly-handpainted-woman-villager-58705c5549b2454980afb3342726f89c

---

## 3. Mixamo Rigging & Idle Animation Workflow (Free Adobe Account)

- **Mixamo**: https://www.mixamo.com/
1. Upload a character mesh (`.fbx` or `.obj` exported from Blender, or select a Mixamo character) and place the chin/wrist/elbow/knee/groin auto-rig markers.
2. Search for an **Idle** animation (e.g., *"Breathing Idle"* or *"Standing Idle"*).
3. Click **Download**:
   - Format: **FBX Binary (.fbx)**
   - Skin: **With Skin**
   - Frames per Second: **30**
   - Keyframe Reduction: **none**
4. Import the `.fbx` into Blender (§4) and export as `.glb` into `apps/client/incoming_assets/npc_yannig.glb` (or `npc_katell.glb`).
   - `pnpm assets:import` automatically maps `mixamorig:Head` / `mixamorig_Head` / `head` to `Head` and renames Mixamo's default `Armature|mixamo.com|Layer0` clip to `idle`.

---

## 4. Blender glTF 2.0 (`.glb`) Export Settings

When preparing a model in Blender before running `pnpm assets:import`:

1. **Orientation**: `+Y` up, `+Z` forward (standard glTF 2.0).
2. **Optional Named Sub-Nodes**:
   - For `barque.glb`, if you want animated sails/rudder/oars, name empty/mesh nodes `barque-hull`, `barque-helm-tiller`, `barque-rudder-group`, `barque-yard-group`, `barque-sail`, `barque-furled-sail`, `barque-pennant`, `barque-oar-port`, `barque-oar-starboard`, `barque-mooring-post`. (If omitted, `pnpm assets:import` creates `barque-hull` and a stern `barque-helm-tiller` fallback automatically.)
   - For `cottage_house.glb`, name the window glass material `windows` for warm interior lantern glow.
3. **File → Export → glTF 2.0 (.glb)**:
   - Format: **glTF Binary (.glb)**
   - Include: **Selected Objects** (or full scene without camera/lights)
   - Transform: **+Y Up** checked
   - Data → Mesh: **UVs**, **Normals**, **Apply Modifiers** checked
   - Animation: **Animations** checked, **Group by NLA Track** unchecked (or name action `idle`)
4. Save to `apps/client/incoming_assets/<target>.glb` and run `pnpm assets:import`.
