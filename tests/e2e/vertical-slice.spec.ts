import { expect, test } from '@playwright/test';

const SERVER_BASE_URL = 'http://127.0.0.1:3001';

test.describe('Penn-ar-Bed Vertical Slice Acceptance E2E', () => {
  test('verifies live server health, 2-pass dialogue round-trip, WebGL 3D world, HRTF audio, spells, and UI panels', async ({
    page,
    request
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const fatalWebglErrors: string[] = [];
    const unexpected4xx5xx: string[] = [];

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    page.on('response', (res) => {
      if (res.status() >= 400) {
        unexpected4xx5xx.push(`${res.status()} ${res.url()}`);
      }
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const loc = msg.location()?.url ?? '';
        // Ignore browser's automatic /favicon.ico 404 probe when no favicon asset is configured
        if (/\/favicon\.ico$/i.test(loc) && /404/i.test(text)) {
          return;
        }
        consoleErrors.push(loc ? `${text} (${loc})` : text);
        if (/webgl|context lost|shader|glsl/i.test(text)) {
          fatalWebglErrors.push(text);
        }
      }
    });

    // 1. Live server health check (direct + Vite proxy)
    const healthRes = await request.get(`${SERVER_BASE_URL}/api/health`);
    expect(healthRes.status()).toBe(200);
    const healthBody = (await healthRes.json()) as {
      ok?: boolean;
      status?: string;
      provider?: string;
    };
    expect(healthBody.ok === true || healthBody.status === 'ok').toBe(true);
    expect(healthBody.provider).toBe('mock');

    // 2. Live 2-pass dialogue round-trip (/api/dialogue/evaluate + /api/dialogue/resolve)
    const e2eSessionId = `e2e-vertical-slice-${Date.now()}`;
    const baseFlags = {
      boatUnlocked: false,
      boatStolen: false,
      steleDeciphered: false,
      chestOpened: false,
      currentsRead: false,
      relicTaken: false,
      relicOutcome: 'none' as const
    };
    const baseReputation = {
      seigneurs: 5,
      clerge: 5,
      ancienne_foi: 0,
      marins: 0
    };
    const worldState = {
      sessionId: e2eSessionId,
      timeOfDay: 14.5,
      dayCount: 1,
      tideHeight: 0.15,
      wind: {
        directionRad: (225 * Math.PI) / 180,
        speedKnots: 12,
        gustFactor: 1.1
      },
      weather: 'mist' as const,
      fogDensity: 0.012,
      discoveredPois: ['dock' as const],
      reputation: baseReputation,
      flags: baseFlags
    };
    const playerSummary = {
      name: 'Maeldan ar Skol',
      archetypeId: 'erudit_barde' as const,
      abilities: { FOR: 9, DEX: 11, CON: 10, INT: 15, SAG: 12, CHA: 16 },
      proficiencies: ['persuasion', 'histoire', 'arcane', 'tromperie'] as const,
      inventory: [
        { itemId: 'lanterne' as const, quantity: 1 },
        { itemId: 'huile_lanterne' as const, quantity: 2 },
        { itemId: 'pieces_argent' as const, quantity: 8 }
      ],
      reputation: baseReputation,
      flags: baseFlags
    };
    const playerMessage =
      "Puis-je emprunter ta barque pour rejoindre l'îlot de la cloche ?";

    const evaluateRes = await request.post(`${SERVER_BASE_URL}/api/dialogue/evaluate`, {
      data: {
        sessionId: e2eSessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage,
        worldState,
        playerSummary,
        lockedApproaches: []
      }
    });
    expect(evaluateRes.status()).toBe(200);
    const evalJson = (await evaluateRes.json()) as {
      requiresCheck: boolean;
      skill?: string;
      dc?: number;
      approachKey?: string;
      reason: string;
    };
    expect(evalJson.requiresCheck).toBe(true);
    expect(evalJson.skill).toBe('persuasion');
    expect(evalJson.dc).toBeGreaterThanOrEqual(5);
    expect(evalJson.approachKey).toBe('persuade_boat');

    const resolveRes = await request.post(`${SERVER_BASE_URL}/api/dialogue/resolve`, {
      data: {
        sessionId: e2eSessionId,
        npcId: 'yannig_ar_bleiz',
        playerMessage,
        approachKey: evalJson.approachKey,
        checkResult: {
          skill: evalJson.skill,
          dc: evalJson.dc,
          rollTotal: 19,
          natural: 14,
          success: true,
          isCriticalSuccess: false,
          isCriticalFailure: false
        },
        worldState,
        playerSummary
      }
    });
    expect(resolveRes.status()).toBe(200);
    const resolveJson = (await resolveRes.json()) as {
      reply: string;
      moodDelta: number;
      mutations: Array<{ type: string; itemId?: string }>;
      suggestedReplies: string[];
    };
    expect(resolveJson.reply.length).toBeGreaterThan(10);
    expect(resolveJson.mutations.some((m) => m.type === 'unlock_boat')).toBe(true);
    expect(
      resolveJson.mutations.some((m) => m.type === 'give_item' && m.itemId === 'cle_barque')
    ).toBe(true);
    expect(resolveJson.suggestedReplies.length).toBeGreaterThan(0);

    const persistedRes = await request.get(
      `${SERVER_BASE_URL}/api/world/state?sessionId=${encodeURIComponent(e2eSessionId)}`
    );
    expect(persistedRes.status()).toBe(200);
    const persistedJson = (await persistedRes.json()) as {
      worldState?: { flags?: { boatUnlocked?: boolean } };
    };
    expect(persistedJson.worldState?.flags?.boatUnlocked).toBe(true);

    // 3. Load client and verify ArchetypeSelector (3 archetypes + point-swap customization)
    await page.goto('/');

    const selector = page.getByTestId('archetype-selector');
    await expect(selector).toBeVisible();

    const eruditCard = page.getByTestId('archetype-card-erudit_barde');
    const marinCard = page.getByTestId('archetype-card-marin_contrebandier');
    const druideCard = page.getByTestId('archetype-card-druide_landes');

    await expect(eruditCard).toContainText('Érudit');
    await expect(marinCard).toContainText('Marin');
    await expect(druideCard).toContainText('Druide');

    // Select Marin then Érudit, then perform point-swap ability adjustment
    await marinCard.click();
    await expect(page.getByTestId('ability-score-DEX')).toHaveText('16');

    await druideCard.click();
    await expect(page.getByTestId('ability-score-SAG')).toHaveText('16');

    await eruditCard.click();
    await expect(page.getByTestId('ability-score-CHA')).toHaveText('16');
    await expect(page.getByTestId('ability-score-FOR')).toHaveText('9');

    const embarkBtn = page.getByTestId('embark-button');
    await expect(embarkBtn).toBeEnabled();

    // Decrease FOR (9 -> 8): embark disabled while pool has unspent point
    await page.getByRole('button', { name: 'Diminuer Force' }).click();
    await expect(page.getByTestId('ability-score-FOR')).toHaveText('8');
    await expect(embarkBtn).toBeDisabled();

    // Increase CHA (16 -> 17): pool balanced again, embark enabled
    await page.getByRole('button', { name: 'Augmenter Charisme' }).click();
    await expect(page.getByTestId('ability-score-CHA')).toHaveText('17');
    await expect(embarkBtn).toBeEnabled();

    // Enter playable 3D world
    await embarkBtn.click();
    await expect(selector).toBeHidden();
    await expect(page.getByTestId('game-hud')).toBeVisible();

    // 4. Verify full 3D WebGL <canvas> is rendered with non-zero dimensions
    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);

    // 5. Verify Audio HRTF engine initialization & VoicePort readiness after user gesture
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
    const audioToggle = page.getByTestId('audio-toggle');
    await expect(audioToggle).toHaveAttribute('data-voice-port', 'ready');
    await expect(audioToggle).toHaveAttribute('data-audio-initialized', 'true');

    // 6. Gameplay controls & UI screens
    // [L] toggles lantern (Éteinte -> Allumée -> Éteinte -> Allumée)
    const lanternBtn = page.getByRole('button', { name: /\[L\] Lanterne/i });
    await expect(lanternBtn).toContainText('Éteinte');
    await page.keyboard.press('KeyL');
    await expect(lanternBtn).toContainText('Allumée');
    await page.keyboard.press('KeyL');
    await expect(lanternBtn).toContainText('Éteinte');
    await page.keyboard.press('KeyL');
    await expect(lanternBtn).toContainText('Allumée');

    // [1] casts Feu Follet (Tan-Noz) & [2] casts Vision Runique (Gwel-Ar-C'hoad)
    const tanNozBtn = page.getByTestId('hud-spell-tan-noz');
    const gwelBtn = page.getByTestId('hud-spell-gwel');
    await page.keyboard.press('Digit1');
    await expect(tanNozBtn).toContainText(/Actif \d+s/);
    await page.keyboard.press('Digit2');
    await expect(gwelBtn).toContainText(/Actif \d+s/);

    // [T] advances world time-of-day (14:30 -> 16:30)
    const hud = page.getByTestId('game-hud');
    await expect(hud).toContainText('14:30');
    await page.keyboard.press('KeyT');
    await expect(hud).toContainText('16:30');

    // [C] opens CharacterSheet (abilities, skills, 4 factions, inventory weight) and closes it
    await page.keyboard.press('KeyC');
    const charSheet = page.getByTestId('character-sheet');
    await expect(charSheet).toBeVisible();
    await expect(charSheet).toContainText('Caractéristiques');
    await expect(charSheet).toContainText('CHA · Charisme');
    await expect(charSheet).toContainText('17');
    await expect(charSheet).toContainText('Compétences');
    await expect(charSheet).toContainText('Persuasion');
    await expect(charSheet).toContainText('Seigneurs & Baillis');
    await expect(charSheet).toContainText('Clergé de Cornouaille');
    await expect(charSheet).toContainText('Ancienne Foi');
    await expect(charSheet).toContainText('Gens de Mer & Contrebandiers');
    await expect(charSheet).toContainText('Besace & Encombrement');
    await expect(charSheet).toContainText(/kg/);

    await page.keyboard.press('KeyC');
    await expect(charSheet).toBeHidden();

    // [J] opens JournalPanel (4 quests, rumors, coastal SVG map) and closes it
    await page.keyboard.press('KeyJ');
    const journalPanel = page.getByTestId('journal-panel');
    await expect(journalPanel).toBeVisible();
    await expect(journalPanel).toContainText("Une barque pour l'Îlot");
    await expect(journalPanel).toContainText('Les runes de Saint-Tugen');
    await expect(journalPanel).toContainText("La cloche engloutie d'Ys");
    await expect(journalPanel).toContainText('La crique des contrebandiers');
    await expect(journalPanel).toContainText('Rumeurs & Notes');
    await expect(
      journalPanel.locator('svg[aria-label="Carte côtière de Porzh-Gwenn"]')
    ).toBeVisible();

    await page.keyboard.press('KeyJ');
    await expect(journalPanel).toBeHidden();

    // Movement keys (KeyW / KeyD) operate without errors
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(180);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(180);
    await page.keyboard.up('KeyD');

    // Allow a brief frame tick and assert zero runtime / WebGL / console errors
    await page.waitForTimeout(150);
    expect(pageErrors).toEqual([]);
    expect(fatalWebglErrors).toEqual([]);
    expect(unexpected4xx5xx).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
