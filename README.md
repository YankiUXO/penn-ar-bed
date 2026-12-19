# Penn-ar-Bed : Chroniques des Brumes

RPG à la première personne dans le Finistère médiéval (XIVe–XVe siècle) — *Skyrim × Donjons & Dragons 5e* dans la baie de Douarnenez / Cap Sizun.

## Contenu du Vertical Slice (4 lieux interconnectés)

1. **Chapelle en ruine de Saint-Tugen & Mégalithes** — Rencontrez *Katell ar Gwern* (Ancienne Foi) et déchiffrez la stèle runique.
2. **Crique des Contrebandiers** — Explorez la falaise orientale et son coffre ferré.
3. **Quai de Porzh-Gwenn** — Négociez, troquez ou dérobez la barque de *Yannig ar Bleiz* (faction des Marins).
4. **Îlot de la Cloche** — Naviguez à la voile carrée ou aux avirons dans la houle de Gerstner jusqu'aux brumes d'Ys.

## Commandes

- **Exploration FPS** : cliquer dans la scène pour regarder, `ZQSD` / Flèches pour se déplacer, `Maj` courir, `Espace` sauter, `[L]` lanterne, `[1]` *Feu Follet (Tan-Noz)*, `[2]` *Vision Runique (Gwel-Ar-C'hoad)*, `[E]` interagir, `[C]` fiche D&D, `[J]` journal/carte, `[T]` avancer le temps de +2h.
- **Barque (`[E]` à la barre)** : `Q/D` gouvernail, `Z/S` voile ou avirons, `A/E` orienter la vergue, `V` hisser/carguer, `R` ancre, `F` / `Espace` lâcher la barre.

## Architecture (Monorepo `pnpm`)

- `packages/shared` — Moteur D&D 5e déterministe, spectre de vagues Gerstner, géographie partagée, contrats Zod et moteur de dialogue Mock partagé.
- `apps/client` — React + Vite + Three.js / React Three Fiber + Rapier + Web Audio API HRTF.
- `apps/server` — Serveur Node.js / Fastify + SQLite (`node:sqlite`) avec boucle MJ/PNJ en 2 temps, `MutationValidator`, `MockProvider` hors-ligne et adaptateurs `GeminiProvider`, `OpenAIProvider`, `AnthropicProvider`, `OllamaProvider`.

## Lancement en local

```bash
pnpm install
pnpm dev
```

- Client 3D : `http://localhost:5173`
- Backend IA : `http://127.0.0.1:3001` (`MockProvider` actif par défaut, sans clé API)

### Activer Gemini (optionnel)

Copiez `.env.example` vers `.env` et renseignez :

```env
LLM_PROVIDER=gemini
GEMINI_API_KEY=votre_cle_api
```

## Déploiement GitHub Pages

Le workflow `.github/workflows/deploy-pages.yml` déploie automatiquement le client en mode **autonome navigateur** (`VITE_STATIC_MODE=true`, `VITE_BASE_PATH=/penn-ar-bed/`) : les dialogues en 2 temps de Yannig et Katell, les rumeurs dynamiques et les sauvegardes fonctionnent directement dans le navigateur via `@penn-ar-bed/shared` et `localStorage`, sans backend requis.

## Vérification

```bash
pnpm -r typecheck
pnpm -r build
pnpm -r test
pnpm test:e2e
```
