# Incoming Hero Assets Drop-In Folder

Place replacement `.glb` hero models in this directory to override Penn-ar-Bed's hero assets in one command (`pnpm assets:import` from the repository root).

## Supported Filenames

| Drop-in Filename | Target Asset ID | Normalization & Contract |
| --- | --- | --- |
| `barque.glb` | `barque` | Length along Z normalized to `~5.0 m`, X/Z centered at `0`, keel grounded (`min.y ≈ -0.35`), 1K WebP + Meshopt; preserves `barque-*` nodes or creates `barque-hull` + `barque-helm-tiller` at stern `[0, 0.7, -1.75]`. |
| `npc_yannig.glb` | `npc_yannig` | Height normalized to `1.75 m` (via skinned-mesh-safe parent wrapper), feet at `min.y = 0`, X/Z centered at `0`, 1K WebP + Meshopt; aliases `/^(mixamorig[:_]?)?head$/i` to `Head` and ensures `idle` clip fallback. |
| `npc_katell.glb` | `npc_katell` | Height normalized to `1.68 m` (via skinned-mesh-safe parent wrapper), feet at `min.y = 0`, X/Z centered at `0`, 1K WebP + Meshopt; aliases `/^(mixamorig[:_]?)?head$/i` to `Head` and ensures `idle` clip fallback. |
| `cottage_house.glb` | `cottage_house` | Footprint normalized within `6.2 m × 4.7 m` (`CuboidCollider [3.15, 2.0, 2.4]`), foundation grounded at `min.y = 0`, X/Z centered at `0`, 2K WebP + Meshopt. |

## Optional Metadata Sidecar

For proper attribution in `apps/client/public/assets/manifest.json`, you may place a matching `<name>.meta.json` file alongside any `.glb` (for example `barque.meta.json`):

```json
{
  "source": "Sketchfab — Breton Fishing Boat by AuthorName",
  "author": "AuthorName",
  "license": "CC-BY-4.0"
}
```

## Usage

```powershell
# Preview normalization & sizing without writing output files
pnpm assets:import --dry-run

# Import all .glb files found in apps/client/incoming_assets/
pnpm assets:import

# Import only a specific hero asset
pnpm assets:import --target=barque
```

See `HERO_ASSETS_GUIDE.md` at the repository root for curated free Sketchfab (CC0/CC-BY) and Mixamo download links and Blender export settings.
