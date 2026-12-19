import type { SkillId } from '../dnd/skills.js';
import type { RumorEntry } from '../world/quests.js';
import type { WorldState } from '../world/state.js';
import type {
  EvaluateDialogueRequest,
  EvaluateDialogueResponse,
  ResolveDialogueRequest,
  ResolveDialogueResponse
} from './dialogueContract.js';
import type { Mutation } from './mutations.js';

function includesAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

function getItemQty(
  inventory: readonly { itemId: string; quantity: number }[],
  itemId: string
): number {
  let total = 0;
  for (const item of inventory) {
    if (item.itemId === itemId) total += item.quantity;
  }
  return total;
}

function isApproachLocked(
  lockedApproaches: readonly string[],
  npcId: string,
  approachKey: string
): boolean {
  return (
    lockedApproaches.includes(approachKey) ||
    lockedApproaches.includes(`${npcId}:${approachKey}`)
  );
}

interface DetectedIntent {
  skill: SkillId;
  dc: number;
  approachKey: string;
  reason: string;
}

function detectIntent(
  npcId: string,
  msg: string,
  opts: { hasLetter: boolean; boatUnlocked: boolean }
): DetectedIntent | null {
  if (npcId === 'yannig_ar_bleiz') {
    if (
      opts.hasLetter &&
      includesAny(msg, [
        'lettre',
        'contrebande',
        'crique',
        'passeur',
        'bailli',
        'chantage',
        'preuve',
        'compromet'
      ])
    ) {
      return {
        skill: 'intimidation',
        dc: 10,
        approachKey: 'leverage_smuggling',
        reason:
          'Utilisation de la lettre de contrebande comme moyen de pression sur Yannig.'
      };
    }
    if (
      includesAny(msg, [
        'menace',
        'force',
        'obéis',
        'exige',
        'sinon',
        'intimid',
        'peur',
        'regretter'
      ])
    ) {
      return {
        skill: 'intimidation',
        dc: 14,
        approachKey: 'intimidate_boat',
        reason: 'Tentative d’intimidation directe envers le charpentier de marine.'
      };
    }
    if (
      includesAny(msg, [
        'mensonge',
        'bailli',
        'envoyé',
        'mandat',
        'ordre',
        'prélat',
        'seigneur',
        'tromp'
      ])
    ) {
      return {
        skill: 'tromperie',
        dc: 13,
        approachKey: 'deceive_boat',
        reason: 'Tentative de duperie ou d’usage d’un faux mandat officiel.'
      };
    }
    if (
      !opts.boatUnlocked &&
      includesAny(msg, [
        'barque',
        'prête',
        'prete',
        'emprunter',
        'bateau',
        'îlot',
        'ilot',
        'clef',
        'clé',
        'persuad',
        'convainc'
      ])
    ) {
      return {
        skill: 'persuasion',
        dc: 12,
        approachKey: 'persuade_boat',
        reason: 'Tentative de convaincre Yannig de prêter sa barque.'
      };
    }
    if (
      includesAny(msg, [
        'courant',
        'vent',
        'passe',
        'marée',
        'maree',
        'navigation',
        'récif'
      ])
    ) {
      return {
        skill: 'survie',
        dc: 11,
        approachKey: 'seamanship_advice',
        reason: 'Discussion technique sur les courants de la baie et le gréement.'
      };
    }
    return null;
  }

  if (npcId === 'katell_ar_gwern') {
    if (
      includesAny(msg, [
        'rune',
        'stèle',
        'stele',
        'menhir',
        'magie',
        'sort',
        'arcan',
        'symbole',
        'vision'
      ])
    ) {
      return {
        skill: 'arcane',
        dc: 12,
        approachKey: 'katell_arcane',
        reason: 'Échange ésotérique sur les runes de Saint-Tugen et la magie ancienne.'
      };
    }
    if (
      includesAny(msg, [
        'ys',
        'gradlon',
        'dahut',
        'cloche',
        'histoire',
        'légende',
        'legende',
        'ancien'
      ])
    ) {
      return {
        skill: 'histoire',
        dc: 11,
        approachKey: 'katell_history',
        reason: 'Interrogation savante sur la chute de Ker-Ys et ses traditions.'
      };
    }
    if (
      includesAny(msg, ['herbe', 'plante', 'remède', 'remede', 'lande', 'nature', 'soin'])
    ) {
      return {
        skill: 'nature',
        dc: 11,
        approachKey: 'katell_nature',
        reason: 'Échange sur la botanique des landes et l’herbe sainte.'
      };
    }
    if (
      includesAny(msg, ['aide', 'yannig', 'confiance', 'appui', 'prouv', 'persuad', 'bénédiction'])
    ) {
      return {
        skill: 'persuasion',
        dc: 12,
        approachKey: 'katell_persuade',
        reason: 'Demande d’appui et de recommandation auprès de Katell.'
      };
    }
    return null;
  }

  return null;
}

function buildLockedApproachFallback(
  npcId: string,
  lockedKey: string
): EvaluateDialogueResponse {
  if (npcId === 'yannig_ar_bleiz') {
    return {
      requiresCheck: false,
      reason: `Approche déjà verrouillée (${lockedKey}) : l'interlocuteur refuse de répéter le même débat.`,
      shortCircuit: {
        reply:
          "Inutile d'user ta salive sur la même rengaine ! Mon idée est faite là-dessus. Apporte-moi du bon argent de la crique, du chanvre ou de l'herbe de Katell, ou bien prouve-moi autre chose.",
        moodDelta: -2,
        memorySummary: `Yannig a coupé court à une tentative répétée (${lockedKey}).`,
        mutations: [],
        suggestedReplies: [
          'Et contre dix pièces d’argent ou du cordage ?',
          'Que sais-tu de la Crique des Contrebandiers ?',
          'Je reviendrai plus tard.'
        ]
      }
    };
  }

  return {
    requiresCheck: false,
    reason: `Approche déjà verrouillée (${lockedKey}) : Katell invite le voyageur à explorer un autre chemin.`,
    shortCircuit: {
      reply:
        "Tu heurtes la même pierre en espérant qu'elle s'ouvre. Observe plutôt la stèle gravée près de la chapelle, ou écoute la mer changer sous les vents d'Iroise.",
      moodDelta: -1,
      memorySummary: `Katell a refusé de revenir sur une approche déjà tentée (${lockedKey}).`,
      mutations: [],
      suggestedReplies: [
        "Parle-moi plutôt de la légende d'Ys.",
        'Quelles herbes poussent sur cette lande ?',
        'Je vais examiner la stèle.'
      ]
    }
  };
}

function buildLoreShortCircuit(
  npcId: string,
  msg: string,
  worldState: EvaluateDialogueRequest['worldState']
): EvaluateDialogueResponse {
  const isNight = worldState.timeOfDay >= 20 || worldState.timeOfDay < 6;

  if (npcId === 'yannig_ar_bleiz') {
    const mentionsCove = includesAny(msg, ['crique', 'contreband', 'coffre', 'est']);
    const mutations: Mutation[] = mentionsCove
      ? [
          { type: 'reveal_poi', poiId: 'cove' },
          { type: 'set_quest_stage', questId: 'contrebande_crique', stage: 'discovered' }
        ]
      : [{ type: 'reveal_poi', poiId: 'isle' }];

    const reply = isNight
      ? "Écoute donc ce glas sourd par-delà la passe... Quand la nuit tombe sur Porzh-Gwenn, même les plus durs des gens de mer évitent l'Îlot de la Cloche. Ma barque reste amarrée sous clef, mais un homme avisé peut négocier."
      : mentionsCove
        ? "La crique à l'est ? Mieux vaut ne pas trop y fourrer ton nez quand la marée monte. On dit que des coffres ferrés dorment parfois sous la falaise, mais ce ne sont point tes affaires."
        : "Porzh-Gwenn n'a pas besoin de rêveurs. Ma barque est solide, sa voile carrée tient la brise, et si tu veux gagner l'Îlot de la Cloche, il te faudra soit gagner ma confiance, soit payer son prix.";

    return {
      requiresCheck: false,
      reason: 'Question de lore ou salutation ordinaire sans test requis.',
      shortCircuit: {
        reply,
        moodDelta: 1,
        memorySummary: 'Échange ordinaire avec Yannig sur Porzh-Gwenn et la baie.',
        mutations,
        suggestedReplies: [
          'Acceptes-tu de me prêter ta barque pour rejoindre l’îlot ?',
          'Dix pièces d’argent suffiraient-elles pour ta barque ?',
          'Que raconte-t-on sur la Crique des Contrebandiers ?'
        ]
      }
    };
  }

  const mutations: Mutation[] = [
    { type: 'reveal_poi', poiId: 'chapel' },
    { type: 'reveal_poi', poiId: 'isle' }
  ];

  const katellReply = isNight
    ? "La nuit porte la voix d'Ys jusqu'à nos menhirs. Entends-tu la cloche sous les vagues ? Ne te fie ni au clergé ni aux seuls deniers pour approcher l'îlot ; interroge les runes de la stèle."
    : "Bienvenue près de Saint-Tugen, voyageur. Les pierres anciennes gardent mémoire de ce que la mer engloutit jadis. Déchiffre la stèle si tu en es capable, ou parle-moi des signes que tu cherches.";

  return {
    requiresCheck: false,
    reason: 'Salutation ou question de lore auprès de Katell ar Gwern.',
    shortCircuit: {
      reply: katellReply,
      moodDelta: 2,
      memorySummary: "Katell a accueilli le voyageur près des mégalithes de Saint-Tugen.",
      mutations,
      suggestedReplies: [
        'Que signifient les runes gravées sur la stèle ?',
        'Parle-moi de la légende de la cité d’Ys et de sa cloche.',
        'Peux-tu m’aider à obtenir la barque de Yannig ?'
      ]
    }
  };
}

function resolveYannig(
  approachKey: string,
  success: boolean,
  isCritSuccess: boolean,
  isCritFailure: boolean,
  boatAlreadyUnlocked: boolean
): ResolveDialogueResponse {
  if (approachKey === 'seamanship_advice') {
    if (success) {
      return {
        reply:
          "Tu connais le vent et la houle, ça se voit à ta façon d'en parler. Passe au large des roches de l'ouest au jusant, borde la vergue au vent travers et garde tes avirons prêts à la passe de l'îlot.",
        moodDelta: isCritSuccess ? 8 : 4,
        memorySummary: 'Yannig a reconnu le savoir maritime du voyageur et partagé la passe sûre.',
        mutations: [
          { type: 'rep_delta', faction: 'marins', delta: isCritSuccess ? 8 : 4 },
          { type: 'reveal_poi', poiId: 'isle' }
        ],
        suggestedReplies: [
          'Puis-je maintenant emprunter ta barque ?',
          'Merci pour ces repères, Yannig.'
        ]
      };
    }
    return {
      reply:
        "Ha ! On voit bien que tu n'as pas souvent tenu une barre par gros temps. Observe toi-même les remous depuis le cap avant d'aller te fracasser sur les récifs.",
      moodDelta: isCritFailure ? -6 : -2,
      memorySummary: 'Yannig a jugé le voyageur novice sur les questions de navigation.',
      mutations: [],
      suggestedReplies: [
        'J’apprendrai vite. Parlons plutôt du prix de ta barque.',
        'À plus tard.'
      ]
    };
  }

  if (approachKey === 'apologize_theft') {
    if (success) {
      return {
        reply:
          "Passe encore pour cette fois, puisque la chaloupe n'a pas souffert et que tu as le courage de revenir me parler en face. Mais ne touche plus jamais à mes amarres sans prévenir.",
        moodDelta: isCritSuccess ? 10 : 6,
        memorySummary: 'Yannig a accepté les excuses du voyageur après le vol de la barque.',
        mutations: [{ type: 'rep_delta', faction: 'marins', delta: isCritSuccess ? 8 : 4 }],
        suggestedReplies: ['Tu as ma parole.', 'Merci de ta clémence, Yannig.']
      };
    }
    return {
      reply:
        "Des mots ne réparent ni la confiance ni la rouille sur ma chaîne ! File hors de ma vue avant que mon humeur ne tourne au grain noir.",
      moodDelta: isCritFailure ? -12 : -6,
      memorySummary: 'Les excuses du voyageur ont échoué à calmer la colère de Yannig.',
      mutations: [{ type: 'rep_delta', faction: 'marins', delta: isCritFailure ? -10 : -5 }],
      suggestedReplies: ['Très bien, je te laisse.', 'Et si je payais pour le dommage ?']
    };
  }

  // Boat acquisition checks: leverage_smuggling, intimidate_boat, deceive_boat, persuade_boat
  if (success) {
    const unlockMethod = approachKey === 'leverage_smuggling' ? 'leverage' : 'social';
    const mutations: Mutation[] = [];
    if (!boatAlreadyUnlocked) {
      mutations.push({ type: 'unlock_boat', method: unlockMethod });
      mutations.push({ type: 'give_item', itemId: 'cle_barque', quantity: 1 });
      mutations.push({ type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' });
    }
    mutations.push({ type: 'reveal_poi', poiId: 'isle' });

    if (approachKey === 'leverage_smuggling') {
      mutations.push({ type: 'rep_delta', faction: 'marins', delta: -5 });
      return {
        reply:
          "Baisse la voix, diable d'homme ! Si cette lettre scellée parvient au bailli de Pont-Croix, je finis aux fers... Prends la clef de la barque, fais ton affaire sur l'îlot, et garde ta langue tenue.",
        moodDelta: -8,
        memorySummary:
          'Le voyageur a contraint Yannig à céder la barque grâce à la lettre de contrebande.',
        mutations,
        suggestedReplies: [
          'Ton secret reste entre nous si la chaloupe est prête.',
          'Merci, Yannig. Kenavo.'
        ]
      };
    }

    if (approachKey === 'intimidate_boat') {
      mutations.push({ type: 'rep_delta', faction: 'marins', delta: -8 });
      return {
        reply:
          "Doucement... inutile d'en venir aux mains sur le quai. Prends la clef et déguerpis vers ton îlot, mais ne t'attends pas à ce que les gars du port trinquent avec toi à ton retour.",
        moodDelta: -10,
        memorySummary: 'Yannig a cédé sa barque sous la menace.',
        mutations,
        suggestedReplies: ['Tu as fait le bon choix.', 'Je ramènerai ta barque.']
      };
    }

    if (approachKey === 'deceive_boat') {
      mutations.push({ type: 'rep_delta', faction: 'marins', delta: 2 });
      return {
        reply:
          "Hum... Si le bailli ou le chapitre réclament vraiment cette inspection, je n'ai pas envie d'ennuis avec la justice. Voici la clef de la barque, fais vite avant que la marée ne tourne.",
        moodDelta: 2,
        memorySummary: 'Yannig a été abusé par le prétexte officiel et a confié sa barque.',
        mutations,
        suggestedReplies: ['Tu fais preuve de sagesse.', 'À bientôt sur le quai.']
      };
    }

    // persuade_boat
    mutations.push({
      type: 'rep_delta',
      faction: 'marins',
      delta: isCritSuccess ? 12 : 7
    });
    return {
      reply: isCritSuccess
        ? "Par tous les saints de Cornouaille, tu parles comme un vrai fils de la côte ! Tiens, prends la clef de ma chaloupe. Ramène-moi des nouvelles de l'Îlot de la Cloche, et que le vent te soit favorable !"
        : "Bon... tu n'as pas l'air d'un mouchard du bailli, et ton regard est droit. Prends la clef de la chaîne. Prends soin de la voile et ne laisse pas ma barque dériver.",
      moodDelta: isCritSuccess ? 12 : 7,
      memorySummary: 'Yannig a été convaincu de confier volontairement sa barque.',
      mutations,
      suggestedReplies: [
        'Je veillerai sur ta chaloupe comme sur la mienne.',
        'Quels dangers guettent autour de l’îlot ?'
      ]
    };
  }

  // Failure path (fail-forward!)
  const failMutations: Mutation[] = [
    { type: 'reveal_poi', poiId: 'cove' },
    { type: 'reveal_poi', poiId: 'chapel' }
  ];
  if (isCritFailure) {
    failMutations.push({ type: 'rep_delta', faction: 'marins', delta: -6 });
  }

  return {
    reply: isCritFailure
      ? "Tu te moques de moi ?! Hors de mon quai ! Tu n'auras pas ma barque par de belles paroles. Trouve dix pièces d'argent à la crique si tu veux payer ta traversée, ou va chercher conseil ailleurs !"
      : "Non, l'ami. Ma barque est mon gagne-pain et je ne la prête pas sur simple promesse. Reviens avec de l'argent comptant, du bon chanvre ou de quoi me prouver que tu en vaux la peine.",
    moodDelta: isCritFailure ? -10 : -4,
    memorySummary: `Tentative infructueuse (${approachKey}) pour convaincre Yannig.`,
    mutations: failMutations,
    suggestedReplies: [
      'Où puis-je trouver de quoi marchander ?',
      'Je vais voir ce que Katell sait à la chapelle.'
    ]
  };
}

function resolveKatell(
  approachKey: string,
  success: boolean,
  isCritSuccess: boolean,
  isCritFailure: boolean
): ResolveDialogueResponse {
  if (success) {
    const mutations: Mutation[] = [
      { type: 'rep_delta', faction: 'ancienne_foi', delta: isCritSuccess ? 14 : 8 },
      { type: 'reveal_poi', poiId: 'isle' },
      { type: 'give_item', itemId: 'herbe_sainte', quantity: 1 },
      {
        type: 'set_quest_stage',
        questId: 'secret_chapelle',
        stage: 'blessed'
      },
      {
        type: 'add_rumor',
        rumorId: 'katell_ys_warning',
        text: "Katell affirme que les courants de l'Îlot de la Cloche obéissent au marnage ancien."
      }
    ];

    return {
      reply: isCritSuccess
        ? "Ton esprit lit au-delà du voile des brumes ! Prends cette botte d'herbe sainte des landes : Yannig souffre des os et respecte ce don. Mais souviens-toi : si tu rapportes la Relique d'Ys, ne la livre jamais aux prélats !"
        : "Tes mots résonnent juste avec les vieilles pierres. Prends cette herbe sainte ; elle pourra apaiser les douleurs du charpentier au quai, et ouvre les yeux sur les passes de l'Îlot de la Cloche.",
      moodDelta: isCritSuccess ? 12 : 7,
      memorySummary: `Katell a été favorablement impressionnée (${approachKey}) et a remis de l'herbe sainte.`,
      mutations,
      suggestedReplies: [
        'Merci pour ce présent, Katell.',
        'Que dois-je faire de la Relique si je la trouve ?'
      ]
    };
  }

  const mutations: Mutation[] = [{ type: 'reveal_poi', poiId: 'chapel' }];
  if (isCritFailure) {
    mutations.push({ type: 'rep_delta', faction: 'ancienne_foi', delta: -5 });
  }

  return {
    reply: isCritFailure
      ? "Tu parles sans écouter le vent dans les menhirs. Le sang d'Ys ne se livre pas aux étourdis. Va d'abord lire la stèle gravée de tes propres yeux avant de m'interroger encore."
      : "Ce n'est pas ainsi que l'on gagne la confiance de la lande. Examine les runes de la stèle ou observe les courants depuis le cap, puis nous parlerons de nouveau.",
    moodDelta: isCritFailure ? -8 : -3,
    memorySummary: `Katell est restée réservée après l'approche (${approachKey}).`,
    mutations,
    suggestedReplies: [
      'Je vais examiner la stèle près de la chapelle.',
      'Au revoir, Katell.'
    ]
  };
}

export function evaluateMockDialogue(
  req: EvaluateDialogueRequest
): EvaluateDialogueResponse {
  const msg = req.playerMessage.toLowerCase();
  const { npcId, worldState, playerSummary, lockedApproaches } = req;
  const hasRelic = getItemQty(playerSummary.inventory, 'relique_ys') > 0;
  const hasLetter = getItemQty(playerSummary.inventory, 'lettre_contrebande') > 0;
  const silverQty = getItemQty(playerSummary.inventory, 'pieces_argent');
  const hasHerb = getItemQty(playerSummary.inventory, 'herbe_sainte') > 0;
  const hasRope = getItemQty(playerSummary.inventory, 'cordage') > 0;

  // 1. Direct Relic Handover
  if (
    hasRelic &&
    worldState.flags.relicOutcome === 'none' &&
    includesAny(msg, ['relique', 'voici', 'donne', 'confie', 'prends', 'rendre', 'objet'])
  ) {
    if (npcId === 'yannig_ar_bleiz') {
      return {
        requiresCheck: false,
        reason: "Remise directe de la Relique d'Ys à Yannig ar Bleiz.",
        shortCircuit: {
          reply:
            "Par Sainte-Anne ! Tu l'as donc tirée des griffes de l'îlot... Donne-moi ce bronze avant que les gens d'église ne posent leurs yeux dessus. Les marins de Porzh-Gwenn sauront garder ce qui revient à la mer et aux nôtres.",
          moodDelta: 12,
          memorySummary:
            "Le voyageur a confié la Relique d'Ys à Yannig plutôt qu'au Clergé.",
          mutations: [
            { type: 'remove_item', itemId: 'relique_ys', quantity: 1 },
            { type: 'set_relic_outcome', outcome: 'yannig' },
            { type: 'rep_delta', faction: 'marins', delta: 15 },
            { type: 'rep_delta', faction: 'clerge', delta: -8 },
            { type: 'set_quest_stage', questId: 'relique_d_ys', stage: 'resolved' }
          ],
          suggestedReplies: [
            'Veille à ce que les baillis ne la trouvent pas.',
            'Que sais-tu maintenant de la cloche engloutie ?',
            'Kenavo, Yannig.'
          ]
        }
      };
    }

    if (npcId === 'katell_ar_gwern') {
      return {
        requiresCheck: false,
        reason: "Remise directe de la Relique d'Ys à Katell ar Gwern.",
        shortCircuit: {
          reply:
            "Ainsi s'achève le murmure d'airain... Ce fragment d'Ys retourne sous la garde des pierres anciennes et de l'Ancienne Foi, loin des coffres du clergé et de l'avarice des hommes. La mer se souviendra de ta sagesse.",
          moodDelta: 15,
          memorySummary:
            "Le voyageur a remis la Relique d'Ys à Katell pour l'Ancienne Foi.",
          mutations: [
            { type: 'remove_item', itemId: 'relique_ys', quantity: 1 },
            { type: 'set_relic_outcome', outcome: 'katell' },
            { type: 'rep_delta', faction: 'ancienne_foi', delta: 18 },
            { type: 'rep_delta', faction: 'clerge', delta: -10 },
            { type: 'set_quest_stage', questId: 'relique_d_ys', stage: 'resolved' }
          ],
          suggestedReplies: [
            "Les brumes autour de l'îlot vont-elles retomber ?",
            'Que disent encore les menhirs de Saint-Tugen ?',
            'Kenavo, Katell.'
          ]
        }
      };
    }
  }

  // 2. Yannig specific fast-paths: Boat stolen confrontation & Direct Barter
  if (npcId === 'yannig_ar_bleiz') {
    if (
      worldState.flags.boatStolen &&
      includesAny(msg, ['bonjour', 'salut', 'barque', 'pardon', 'nuit', 'vol', 'bateau']) &&
      !includesAny(msg, ['argent', 'pièce', 'piece', 'payer', 'lettre', 'menace', 'intimid'])
    ) {
      if (includesAny(msg, ['pardon', 'excuse', 'désolé', 'desole', 'rendre'])) {
        const approachKey = 'apologize_theft';
        if (!isApproachLocked(lockedApproaches, npcId, approachKey)) {
          return {
            requiresCheck: true,
            skill: 'persuasion',
            dc: 14,
            approachKey,
            reason:
              'Yannig exige réparation après le vol nocturne de sa barque : jet de Persuasion requis.'
          };
        }
      }

      return {
        requiresCheck: false,
        reason: 'Yannig confronte immédiatement le voyageur au sujet de sa barque volée.',
        shortCircuit: {
          reply:
            "Maudit écumeur de quai ! Tu crois que je n'ai pas vu ma chaîne forcée dans la nuit ? Tout Porzh-Gwenn sait que tu as pris ma barque sans mon congé ! Parle vite, ou je lâche les gars du port sur tes talons !",
          moodDelta: -10,
          memorySummary:
            'Yannig a confronté le voyageur avec fureur au sujet du vol nocturne de la barque.',
          mutations: [
            {
              type: 'add_rumor',
              rumorId: 'yannig_boat_stolen_rage',
              text: 'Yannig ar Bleiz jure vengeance contre quiconque a forcé la chaîne de sa chaloupe durant la nuit.'
            }
          ],
          suggestedReplies: [
            "Je te demande pardon, la nécessité m'a poussé — accepte ma parole.",
            'Tiens, prends ces dix pièces pour le dommage.',
            'Ne hausse pas le ton, charpentier, je sais ce qui dort dans ta crique.'
          ]
        }
      };
    }

    // Direct barter with 10 pieces_argent
    if (
      !worldState.flags.boatUnlocked &&
      silverQty >= 10 &&
      includesAny(msg, [
        'argent',
        'pièce',
        'pieces',
        'pièces',
        'payer',
        'dix',
        '10',
        'or',
        'acheter',
        'louer',
        'troc'
      ])
    ) {
      return {
        requiresCheck: false,
        reason: 'Troc direct accepté par Yannig contre 10 pièces d’argent.',
        shortCircuit: {
          reply:
            "Dix blancs de Bretagne sonnants et trébuchants... Voilà un langage que tout marin comprend sans grimoire. Prends la clef du cadenas, prends soin de mes avirons et ne va pas briser ma quille sur les basses de l'îlot !",
          moodDelta: 8,
          memorySummary:
            "Le voyageur a payé 10 pièces d'argent à Yannig pour obtenir la clef de la barque.",
          mutations: [
            { type: 'remove_item', itemId: 'pieces_argent', quantity: 10 },
            { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
            { type: 'unlock_boat', method: 'barter' },
            { type: 'rep_delta', faction: 'marins', delta: 8 },
            { type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' }
          ],
          suggestedReplies: [
            "Merci, Yannig. Quels courants dois-je éviter vers l'îlot ?",
            'Tu connais donc la Crique des Contrebandiers ?',
            'À la marée, charpentier.'
          ]
        }
      };
    }

    // Direct barter with herbe_sainte or cordage
    if (
      !worldState.flags.boatUnlocked &&
      hasHerb &&
      includesAny(msg, ['herbe', 'remède', 'remede', 'katell', 'soin', 'plante'])
    ) {
      return {
        requiresCheck: false,
        reason: "Troc d'herbe sainte des landes accepté par Yannig.",
        shortCircuit: {
          reply:
            "De l'herbe sainte cueillie sur la lande... Mes genoux grincent autant que mes bordés par vent d'ouest. Soit ! Prends la clef de la barque, mais reviens avant que la nuit n'épaississe trop la brume.",
          moodDelta: 7,
          memorySummary:
            "Le voyageur a échangé de l'herbe sainte contre l'usage de la barque de Yannig.",
          mutations: [
            { type: 'remove_item', itemId: 'herbe_sainte', quantity: 1 },
            { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
            { type: 'unlock_boat', method: 'barter' },
            { type: 'rep_delta', faction: 'marins', delta: 6 },
            { type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' }
          ],
          suggestedReplies: [
            "Katell m'a parlé des eaux autour de l'îlot.",
            'Je ramènerai ta chaloupe intacte.',
            'Kenavo.'
          ]
        }
      };
    }

    if (
      !worldState.flags.boatUnlocked &&
      hasRope &&
      includesAny(msg, ['cordage', 'corde', 'chanvre', 'aussière', 'gréement'])
    ) {
      return {
        requiresCheck: false,
        reason: 'Troc de cordage de chanvre accepté par Yannig.',
        shortCircuit: {
          reply:
            "Du bon chanvre bien commis ! Mes écoutes commençaient à fatiguer sous les grains. Marché conclu : voici la clef de la chaîne. Ne va pas talonner sur les roches de l'Îlot de la Cloche.",
          moodDelta: 6,
          memorySummary:
            'Le voyageur a fourni du cordage de chanvre à Yannig en échange de la barque.',
          mutations: [
            { type: 'remove_item', itemId: 'cordage', quantity: 1 },
            { type: 'give_item', itemId: 'cle_barque', quantity: 1 },
            { type: 'unlock_boat', method: 'barter' },
            { type: 'rep_delta', faction: 'marins', delta: 6 },
            { type: 'set_quest_stage', questId: 'barque_pour_l_ilot', stage: 'unlocked' }
          ],
          suggestedReplies: [
            'Quelle est la meilleure allure pour sortir du havre ?',
            'Merci, Yannig.',
            'À bientôt sur le quai.'
          ]
        }
      };
    }
  }

  // 3. Intent classification for skill checks
  const intent = detectIntent(npcId, msg, {
    hasLetter,
    boatUnlocked: worldState.flags.boatUnlocked
  });

  if (intent) {
    if (isApproachLocked(lockedApproaches, npcId, intent.approachKey)) {
      return buildLockedApproachFallback(npcId, intent.approachKey);
    }
    return {
      requiresCheck: true,
      skill: intent.skill,
      dc: intent.dc,
      approachKey: intent.approachKey,
      reason: intent.reason
    };
  }

  // 4. Ordinary lore & inquiry shortCircuit
  return buildLoreShortCircuit(npcId, msg, worldState);
}

export function resolveMockDialogue(
  req: ResolveDialogueRequest
): ResolveDialogueResponse {
  const { npcId, approachKey, checkResult, worldState } = req;
  const { success, isCriticalSuccess, isCriticalFailure } = checkResult;

  if (npcId === 'yannig_ar_bleiz') {
    return resolveYannig(
      approachKey,
      success,
      isCriticalSuccess,
      isCriticalFailure,
      worldState.flags.boatUnlocked
    );
  }

  return resolveKatell(approachKey, success, isCriticalSuccess, isCriticalFailure);
}

export function generateStaticRumors(worldState: WorldState): RumorEntry[] {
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

  const seenIds = new Set(rumors.map((r) => r.id));
  for (const existing of worldState.rumors ?? []) {
    if (!seenIds.has(existing.id)) {
      seenIds.add(existing.id);
      rumors.push(existing);
    }
  }

  return rumors;
}
