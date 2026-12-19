export const QUEST_IDS = [
  'barque_pour_l_ilot',
  'secret_chapelle',
  'relique_d_ys',
  'contrebande_crique'
] as const;

export type QuestId = (typeof QUEST_IDS)[number];

export interface QuestStage {
  id: QuestId;
  title: string;
  stage: string;
  description: string;
  completed: boolean;
}

export interface RumorEntry {
  id: string;
  title: string;
  text: string;
  sourceNpcId: string;
  conditions?: string[];
}

export const INITIAL_QUESTS: Record<QuestId, QuestStage> = {
  barque_pour_l_ilot: {
    id: 'barque_pour_l_ilot',
    title: "Une barque pour l'Îlot",
    stage: 'locked',
    description:
      "La barque de Yannig ar Bleiz est amarrée au quai de Porzh-Gwenn. Trouvez un moyen de l'obtenir : par la parole, par le troc ou à la faveur de la nuit.",
    completed: false
  },
  secret_chapelle: {
    id: 'secret_chapelle',
    title: 'Les runes de Saint-Tugen',
    stage: 'undiscovered',
    description:
      'Une stèle ancienne et des mégalithes bordent la chapelle en ruine au sommet du cap.',
    completed: false
  },
  relique_d_ys: {
    id: 'relique_d_ys',
    title: "La cloche engloutie d'Ys",
    stage: 'rumor',
    description:
      "On murmure qu'une cloche et une relique de la cité d'Ys reposent sur l'îlot au large dans les brumes.",
    completed: false
  },
  contrebande_crique: {
    id: 'contrebande_crique',
    title: 'La crique des contrebandiers',
    stage: 'undiscovered',
    description:
      "À l'est du havre s'ouvre une crique abritée où les gens de mer cachent parfois leurs prises.",
    completed: false
  }
};
