import type { RumorEntry, WorldState } from '@penn-ar-bed/shared';
import type { WorldEventRecord } from '../db/memoryRepo.js';

export function generateDynamicRumors(
  worldState: WorldState,
  recentEvents: readonly WorldEventRecord[] = []
): RumorEntry[] {
  const rumors: RumorEntry[] = [];
  const isNight = worldState.timeOfDay >= 20 || worldState.timeOfDay < 6;

  if (isNight) {
    rumors.push({
      id: 'rumor_night_bells_ys',
      title: "Le glas nocturne d'Ys",
      text: "À la tombée de la nuit, un tintement de bronze monte des brumes de l'Îlot de la Cloche. Les anciens disent que Ker-Ys appelle un témoin.",
      sourceNpcId: 'katell_ar_gwern',
      conditions: ['night']
    });
  }

  if (worldState.weather === 'mist' || worldState.weather === 'squall') {
    rumors.push({
      id: `rumor_weather_${worldState.weather}`,
      title:
        worldState.weather === 'squall'
          ? 'Grain noir sur le Cap Sizun'
          : 'Brumes traîtresses sur la passe',
      text:
        worldState.weather === 'squall'
          ? "Le grain soulève la houle dans la baie ; les marins conseillent d'ariser la voile carrée ou d'user des avirons près des récifs."
          : 'Une brume épaisse recouvre les hauts-fonds de Porzh-Gwenn ; seule une lanterne tempête ou un feu follet perce le voile.',
      sourceNpcId: 'yannig_ar_bleiz',
      conditions: [`weather:${worldState.weather}`]
    });
  }

  if (worldState.flags.boatStolen) {
    rumors.push({
      id: 'rumor_boat_stolen_cross_npc',
      title: 'La colère de Yannig ar Bleiz',
      text: "Jusqu'aux landes de Saint-Tugen, Katell rapporte que Yannig écume de rage après que quelqu'un a forcé la chaîne de sa barque durant la nuit.",
      sourceNpcId: 'katell_ar_gwern',
      conditions: ['flag:boatStolen']
    });
  }

  if (worldState.flags.steleDeciphered) {
    rumors.push({
      id: 'rumor_stele_deciphered',
      title: 'Les runes de Saint-Tugen dévoilées',
      text: "Les pêcheurs murmurent que l'inscription gravée près de la chapelle désigne la plage de galets à l'est-sud-est de l'Îlot de la Cloche.",
      sourceNpcId: 'katell_ar_gwern',
      conditions: ['flag:steleDeciphered']
    });
  }

  if (worldState.flags.chestOpened) {
    rumors.push({
      id: 'rumor_cove_chest_opened',
      title: 'Mouvement dans la Crique des Contrebandiers',
      text: "Quelqu'un a forcé le coffre ferré de la crique orientale ; Yannig jette des regards inquiets vers le chemin des baillis.",
      sourceNpcId: 'yannig_ar_bleiz',
      conditions: ['flag:chestOpened']
    });
  }

  if (worldState.flags.relicOutcome !== 'none') {
    const outcomeTextMap: Record<Exclude<WorldState['flags']['relicOutcome'], 'none'>, string> = {
      yannig:
        "La Relique d'Ys repose désormais sous la garde de Yannig et des gens de mer, soustraite aux coffres du Clergé.",
      katell:
        "Katell ar Gwern a reçu la Relique d'Ys au nom de l'Ancienne Foi ; les vents autour de Saint-Tugen semblent s'apaiser.",
      kept:
        "Un voyageur garde sur lui le bronze sacré d'Ys, attirant autant la convoitise des marins que les regards méfiants du clergé.",
      submerged:
        "La Relique d'Ys a été rendue aux profondeurs marines de la baie, et le glas de la cité engloutie s'est tu."
    };

    rumors.push({
      id: `rumor_relic_${worldState.flags.relicOutcome}`,
      title: "Le destin de la Relique d'Ys",
      text: outcomeTextMap[worldState.flags.relicOutcome],
      sourceNpcId:
        worldState.flags.relicOutcome === 'yannig'
          ? 'yannig_ar_bleiz'
          : 'katell_ar_gwern',
      conditions: [`relicOutcome:${worldState.flags.relicOutcome}`]
    });
  }

  // Merge any persisted rumor mutations from worldState or recent events without duplicates
  const seenIds = new Set(rumors.map((r) => r.id));

  for (const existing of worldState.rumors ?? []) {
    if (!seenIds.has(existing.id)) {
      seenIds.add(existing.id);
      rumors.push(existing);
    }
  }

  for (const evt of recentEvents) {
    if (evt.eventType === 'rumor_added') {
      const rumorId = String(evt.payload.rumorId ?? '');
      const text = String(evt.payload.text ?? '');
      const sourceNpcId = String(evt.payload.sourceNpcId ?? 'yannig_ar_bleiz');
      if (rumorId && text && !seenIds.has(rumorId)) {
        seenIds.add(rumorId);
        rumors.push({
          id: rumorId,
          title: rumorId.replace(/_/g, ' '),
          text,
          sourceNpcId
        });
      }
    }
  }

  return rumors;
}
