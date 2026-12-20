import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SERVER_BASE_URL = 'http://127.0.0.1:3001';
const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR ??
  'C:\\Users\\ykg\\.gemini\\antigravity\\scratch\\teamwork_tmp\\e2e-screenshots';

interface DebugTelemetry {
  x: number;
  y: number;
  z: number;
  cameraY: number;
  terrainY: number;
  floorY: number;
  yaw: number;
  pitch: number;
  isGrounded: boolean;
  onQuayDeck: boolean;
}

const REQUIRED_GLBS = [
  'grass_tuft.glb',
  'grass_tuft_b.glb',
  'gorse_bush.glb',
  'heather_bush.glb',
  'fern_clump.glb',
  'moss_patch.glb',
  'nettle_clump.glb',
  'coastal_pine.glb',
  'pine_sapling_med.glb',
  'pine_sapling_sm.glb',
  'dead_tree_trunk.glb',
  'coastal_boulder.glb',
  'coast_rock_a.glb',
  'coast_rock_b.glb',
  'coast_rock_c.glb',
  'coastal_cliff_a.glb',
  'coastal_cliff_b.glb',
  'coastal_cliff_c.glb',
  'sea_stack.glb',
  'sea_stack_b.glb',
  'sea_stack_c.glb',
  'cottage_house.glb',
  'quay_pier.glb',
  'quay_masonry.glb',
  'quay_bollard.glb',
  'quay_bollard_b.glb',
  'quay_lantern_post.glb',
  'harbor_lantern.glb',
  'chapel_ruin_wall.glb',
  'chapel_arch.glb',
  'chapel_altar.glb',
  'bell_tower.glb',
  'bronze_bell.glb',
  'barque.glb',
  'npc_yannig.glb',
  'npc_katell.glb',
  'runic_stele.glb',
  'smugglers_chest.glb',
  'currents_marker.glb',
  'bell_shrine.glb',
  'mooring_chain.glb'
] as const;

const REQUIRED_WEBP_TEXTURES = [
  'textures/aerial_grass_rock/diff.webp',
  'textures/aerial_grass_rock/nor.webp',
  'textures/aerial_grass_rock/rough.webp',
  'textures/brown_mud_02/diff.webp',
  'textures/brown_mud_02/nor.webp',
  'textures/brown_mud_02/rough.webp',
  'textures/coast_sand_01/diff.webp',
  'textures/coast_sand_01/nor.webp',
  'textures/coast_sand_01/rough.webp',
  'textures/cliff_side/diff.webp',
  'textures/cliff_side/nor.webp',
  'textures/cliff_side/rough.webp',
  'textures/grey_roof_tiles/diff.webp',
  'textures/grey_roof_tiles/nor.webp',
  'textures/grey_roof_tiles/rough.webp',
  'textures/brown_planks_04/diff.webp',
  'textures/brown_planks_04/nor.webp',
  'textures/brown_planks_04/rough.webp',
  'textures/granite_wall/diff.webp',
  'textures/granite_wall/nor.webp',
  'textures/granite_wall/rough.webp',
  'textures/ocean/water_normal_a.webp',
  'textures/ocean/water_normal_b.webp',
  'textures/ocean/water_foam.webp'
] as const;

const REQUIRED_HDRI = 'env/breton_overcast_1k.hdr';

async function readTelemetry(page: Page): Promise<DebugTelemetry> {
  const data = await page.evaluate(() => window.__pennArBedDebug ?? null);
  if (!data) {
    throw new Error('window.__pennArBedDebug telemetry is not available');
  }
  return data;
}

function assertEyeHeight(t: DebugTelemetry, context: string): void {
  const refGroundY = t.onQuayDeck ? t.floorY : t.terrainY;
  const eyeHeight = t.cameraY - refGroundY;
  expect(
    eyeHeight,
    `${context}: expected eye height in [1.55, 1.75] m, got ${eyeHeight.toFixed(3)} m (cameraY=${t.cameraY.toFixed(3)}, refGroundY=${refGroundY.toFixed(3)})`
  ).toBeGreaterThanOrEqual(1.55);
  expect(
    eyeHeight,
    `${context}: expected eye height in [1.55, 1.75] m, got ${eyeHeight.toFixed(3)} m`
  ).toBeLessThanOrEqual(1.75);
}

async function moveWithKey(
  page: Page,
  key: string,
  minDispMeters: number,
  timeoutMs = 25_000,
  sprint = false
): Promise<{ start: DebugTelemetry; end: DebugTelemetry; dist: number }> {
  const start = await readTelemetry(page);
  if (sprint) {
    await page.keyboard.down('ShiftLeft');
  }
  await page.keyboard.down(key);
  let end = start;
  let dist = 0;

  try {
    await expect
      .poll(
        async () => {
          end = await readTelemetry(page);
          dist = Math.hypot(end.x - start.x, end.z - start.z);
          return dist;
        },
        {
          message: `Expected key "${key}" to move player at least ${minDispMeters} m`,
          timeout: timeoutMs,
          intervals: [150]
        }
      )
      .toBeGreaterThanOrEqual(minDispMeters);
  } finally {
    await page.keyboard.up(key);
    if (sprint) {
      await page.keyboard.up('ShiftLeft');
    }
  }

  await page.waitForTimeout(140);
  end = await readTelemetry(page);
  dist = Math.hypot(end.x - start.x, end.z - start.z);
  return { start, end, dist };
}

function yawToCompassDeg(yaw: number): number {
  const headingRad = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));
  return ((headingRad * 180) / Math.PI + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

async function rotateCamera(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
  totalDeltaX: number,
  totalDeltaY = 0
): Promise<void> {
  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;

  const before = await readTelemetry(page);
  // First try plain move within canvas bounds (works when pointer lock is active)
  const clampedDx = Math.max(-box.width * 0.35, Math.min(box.width * 0.35, totalDeltaX));
  await page.mouse.move(cx, cy);
  await page.mouse.move(cx + clampedDx, cy + totalDeltaY, { steps: 4 });
  await page.waitForTimeout(100);
  const afterPlain = await readTelemetry(page);

  if (Math.abs(afterPlain.yaw - before.yaw) >= 0.05) {
    return;
  }

  // Fallback for headless environments where Pointer Lock is not granted
  const maxChunk = 260;
  const steps = Math.max(1, Math.ceil(Math.abs(totalDeltaX) / maxChunk));
  const stepDx = totalDeltaX / steps;
  const stepDy = totalDeltaY / steps;

  for (let i = 0; i < steps; i++) {
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(cx + stepDx, cy + stepDy, { steps: 4 });
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(50);
  }
}

function normalizeAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

async function rotateTowardYaw(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
  targetYaw: number
): Promise<void> {
  const sensitivity = 0.0022;
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await readTelemetry(page);
    const diff = normalizeAngleRad(targetYaw - current.yaw);
    if (Math.abs(diff) < 0.15) return;
    // yaw -= movementX * sensitivity => movementX = -diff / sensitivity
    const neededDx = Math.max(-680, Math.min(680, -diff / sensitivity));
    await rotateCamera(page, box, neededDx, 0);
  }
}

test.describe('Penn-ar-Bed Vertical Slice Acceptance E2E', () => {
  test('verifies live server health, 2-pass dialogue round-trip, WebGL 3D world, .glb loading, R1 movement/camera, HRTF audio, spells, and UI panels', async ({
    page,
    request
  }) => {
    test.setTimeout(600_000);
    const testStartMs = Date.now();
    const logPhase = (label: string) => {
      console.log(`[E2E +${((Date.now() - testStartMs) / 1000).toFixed(1)}s] ${label}`);
    };
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const fatalWebglErrors: string[] = [];
    const unexpected4xx5xx: string[] = [];
    const glbStatuses = new Map<string, number>();
    const assetStatuses = new Map<string, number>();

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    page.on('response', (res) => {
      const url = res.url();
      const cleanUrl = url.split('?')[0];
      const lowerUrl = cleanUrl.toLowerCase();
      if (lowerUrl.includes('/assets/')) {
        const relPath = cleanUrl.slice(lowerUrl.indexOf('/assets/') + '/assets/'.length);
        assetStatuses.set(relPath, res.status());
      }
      if (lowerUrl.includes('.glb')) {
        const filename = cleanUrl.slice(cleanUrl.lastIndexOf('/') + 1);
        glbStatuses.set(filename, res.status());
      }
      if (res.status() >= 400) {
        unexpected4xx5xx.push(`${res.status()} ${url}`);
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
        if (/webgl|context lost|shader|glsl|incomplete_attachment|framebuffer/i.test(text)) {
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

    // 3. Load client, wait for progressive LoadingScreen to finish, and verify ArchetypeSelector
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const loadingScreen = page.getByTestId('loading-screen');
    const sawLoading = await loadingScreen.isVisible().catch(() => false);
    if (sawLoading) {
      await expect(loadingScreen.getByRole('progressbar')).toBeVisible();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, '00-loading-screen.png')
      });
      logPhase('LoadingScreen visible and captured');
    }
    await expect(loadingScreen).toBeHidden({ timeout: 45_000 });
    logPhase('LoadingScreen hidden');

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

    // 6. R2/R3/R4/R5: Verify all required CC0 .glb models, .webp PBR/ocean textures, and HDRI returned HTTP 200
    await expect
      .poll(
        () => REQUIRED_GLBS.filter((name) => glbStatuses.get(name) !== 200),
        {
          message: 'Expected all required .glb assets to load with HTTP 200',
          timeout: 45_000,
          intervals: [250]
        }
      )
      .toEqual([]);
    expect(glbStatuses.size).toBeGreaterThanOrEqual(REQUIRED_GLBS.length);
    for (const [filename, status] of glbStatuses.entries()) {
      expect(status, `Expected ${filename} to return HTTP 200`).toBe(200);
    }

    await expect
      .poll(
        () => REQUIRED_WEBP_TEXTURES.filter((rel) => assetStatuses.get(rel) !== 200),
        {
          message: 'Expected all required .webp PBR & ocean textures to load with HTTP 200',
          timeout: 45_000,
          intervals: [250]
        }
      )
      .toEqual([]);

    await expect
      .poll(
        () => assetStatuses.get(REQUIRED_HDRI),
        {
          message: `Expected ${REQUIRED_HDRI} to load with HTTP 200`,
          timeout: 45_000,
          intervals: [250]
        }
      )
      .toBe(200);

    // Wait for player capsule to settle grounded on terrain and verify R1 spawn eye height
    await expect
      .poll(
        async () => (await page.evaluate(() => window.__pennArBedDebug?.isGrounded ?? false)),
        {
          message: 'Expected player capsule to settle grounded on terrain',
          timeout: 15_000,
          intervals: [100]
        }
      )
      .toBe(true);
    await page.waitForTimeout(300);

    const spawnTelemetry = await readTelemetry(page);
    assertEyeHeight(spawnTelemetry, 'At spawn');

    // Screenshot 1: Starting harbor view (barque, dock, cottage, NPCs, ocean)
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '01-harbor-spawn-view.png')
    });
    logPhase('Screenshot 1 captured + GLBs/WebPs/HDRI verified HTTP 200');

    // 7. R1 Movement verification: AZERTY (ZQSD), QWERTY (WASD), and Arrow keys
    // AZERTY (KeyZ, KeyQ, KeyS, KeyD)
    const azertyForward = await moveWithKey(page, 'KeyZ', 1.6);
    expect(azertyForward.dist).toBeGreaterThan(1.5);
    assertEyeHeight(azertyForward.end, 'After AZERTY KeyZ');

    const azertyLeft = await moveWithKey(page, 'KeyQ', 0.35);
    expect(azertyLeft.dist).toBeGreaterThanOrEqual(0.3);
    const azertyBack = await moveWithKey(page, 'KeyS', 0.35);
    expect(azertyBack.dist).toBeGreaterThanOrEqual(0.3);
    const azertyRight = await moveWithKey(page, 'KeyD', 0.35);
    expect(azertyRight.dist).toBeGreaterThanOrEqual(0.3);
    assertEyeHeight(azertyRight.end, 'After AZERTY ZQSD');
    logPhase('AZERTY verified');

    // QWERTY (KeyW, KeyA, KeyS, KeyD)
    const qwertyForward = await moveWithKey(page, 'KeyW', 1.6);
    expect(qwertyForward.dist).toBeGreaterThan(1.5);
    assertEyeHeight(qwertyForward.end, 'After QWERTY KeyW');

    const qwertyLeft = await moveWithKey(page, 'KeyA', 0.35);
    expect(qwertyLeft.dist).toBeGreaterThanOrEqual(0.3);
    const qwertyBack = await moveWithKey(page, 'KeyS', 0.35);
    expect(qwertyBack.dist).toBeGreaterThanOrEqual(0.3);
    const qwertyRight = await moveWithKey(page, 'KeyD', 0.35);
    expect(qwertyRight.dist).toBeGreaterThanOrEqual(0.3);
    assertEyeHeight(qwertyRight.end, 'After QWERTY WASD');
    logPhase('QWERTY verified');

    // Arrow keys (ArrowUp, ArrowLeft, ArrowDown, ArrowRight)
    const arrowForward = await moveWithKey(page, 'ArrowUp', 1.6);
    expect(arrowForward.dist).toBeGreaterThan(1.5);
    assertEyeHeight(arrowForward.end, 'After ArrowUp');

    const arrowLeft = await moveWithKey(page, 'ArrowLeft', 0.35);
    expect(arrowLeft.dist).toBeGreaterThanOrEqual(0.3);
    const arrowBack = await moveWithKey(page, 'ArrowDown', 0.35);
    expect(arrowBack.dist).toBeGreaterThanOrEqual(0.3);
    const arrowRight = await moveWithKey(page, 'ArrowRight', 0.35);
    expect(arrowRight.dist).toBeGreaterThanOrEqual(0.3);
    assertEyeHeight(arrowRight.end, 'After Arrow keys');
    logPhase('Arrows verified');

    // 8. R1 Mouse look & HUD compass sync verification
    const hud = page.getByTestId('game-hud');
    const preLookTelemetry = await readTelemetry(page);
    const preLookHudText = await hud.innerText();
    const preCapMatch = preLookHudText.match(/Cap\s+(\d+)°/);
    expect(preCapMatch).not.toBeNull();
    const preCapDeg = Number(preCapMatch![1]);

    // Turn camera toward moorland, coastal flora, rocks, and Chapelle Saint-Tugen headland
    await rotateCamera(page, box!, 650, -10);
    await page.waitForTimeout(200);

    const postLookTelemetry = await readTelemetry(page);
    expect(Math.abs(postLookTelemetry.yaw - preLookTelemetry.yaw)).toBeGreaterThan(0.1);
    assertEyeHeight(postLookTelemetry, 'After mouse look');

    const expectedPostDeg = Math.round(yawToCompassDeg(postLookTelemetry.yaw)) % 360;
    await expect
      .poll(
        async () => {
          const txt = await hud.innerText();
          const m = txt.match(/Cap\s+(\d+)°/);
          return m ? Number(m[1]) : -1;
        },
        {
          message: 'Expected HUD compass Cap degrees to sync with mouse look yaw',
          timeout: 5_000,
          intervals: [100]
        }
      )
      .not.toBe(preCapDeg);

    const postLookHudText = await hud.innerText();
    const postCapMatch = postLookHudText.match(/Cap\s+(\d+)°/);
    expect(postCapMatch).not.toBeNull();
    expect(angularDiffDeg(Number(postCapMatch![1]), expectedPostDeg)).toBeLessThanOrEqual(2);

    // Screenshot 2: Coastal flora/rocks/cliffs + moorland (Poly Haven photogrammetric vegetation & rocks)
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '02-coastal-flora-rocks.png')
    });
    logPhase('Mouse look + Screenshot 2 (coastal flora/rocks) verified');

    // Turn slightly left toward Chapelle Saint-Tugen headland & triplanar cliff slopes
    await rotateCamera(page, box!, -180, 0);
    await page.waitForTimeout(150);

    // Screenshot 3: Terrain 4-layer splatmap & triplanar cliff slopes + chapel headland
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '03-terrain-splatmap-cliffs.png')
    });
    logPhase('Screenshot 3 (terrain splatmap + triplanar cliffs) captured');

    // Turn back toward Porzh-Gwenn quay / cottage / barque and advance down the track
    await rotateTowardYaw(page, box!, spawnTelemetry.yaw);
    await page.waitForTimeout(150);
    logPhase('Rotated back toward quay');

    const approachQuay = await moveWithKey(page, 'KeyW', 8.5, 40_000, true);
    assertEyeHeight(approachQuay.end, 'At Porzh-Gwenn quay waterfront');

    // Screenshot 4: Harbor close-up (Yannig, stone+slate cottage, harbor lantern, pier, moored barque)
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '04-quay-yannig-cottage-barque.png')
    });
    logPhase('Screenshot 4 (quay/cottage/barque) captured');

    // Pan slightly toward the moored barque, sea stacks & open bay for ocean waves, foam & reflections
    await rotateTowardYaw(page, box!, Math.PI + 0.45);
    await page.waitForTimeout(200);

    // Screenshot 5: Headland / sea stacks / moored barque / ocean waves + foam + HDRI reflections
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, '05-ocean-seastacks-headland.png')
    });
    logPhase('Screenshot 5 (ocean waves + foam + reflections + sea stacks) captured');

    // 9. Gameplay controls & UI screens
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

    // Allow a brief frame tick and assert zero runtime / WebGL / console / HTTP errors
    await page.waitForTimeout(200);
    expect(pageErrors).toEqual([]);
    expect(fatalWebglErrors).toEqual([]);
    expect(unexpected4xx5xx).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
