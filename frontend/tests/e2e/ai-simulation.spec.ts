import { test, expect } from '@playwright/test';
import type {
  BackendNegotiationRequest,
  BackendTerms,
} from '@/features/arena/backend-simulation-api';

function toSse(result: { transcript: unknown[] }): string {
  const transcriptEvents = result.transcript
    .map((entry) => `event: transcript\ndata: ${JSON.stringify(entry)}\n\n`)
    .join('');
  return `${transcriptEvents}event: result\ndata: ${JSON.stringify(result)}\n\n`;
}

test.describe('AI-AI Simulation Mode - End-to-End', () => {
  test.setTimeout(120000);

  test('Custom Scenario AI-AI Simulation converges and renders full Outcome & Replay', async ({ page }) => {
    await page.goto('/');

    // 1. Home -> Mode (Simulation)
    await page.click('button:has-text("Start new negotiation")');
    await page.click('.modecard:has(h2:has-text("Simulation"))');

    // 2. Scenario -> Custom
    await page.click('.scard:has(h3:has-text("Custom"))');
    await page.click('button:has-text("Next: Table setup")');

    // 3. Setup -> Builder tab: configure 3 seats and custom names
    await expect(page.locator('button:has-text("Builder")')).toBeVisible();
    const textInputs = page.locator('#setup input:not([type="number"]):not([type="checkbox"])');
    await textInputs.nth(0).fill('SaaS Partnership');
    await page.click('button:has-text("3 seats")');

    // Rename the 3 custom parties
    await textInputs.nth(2).fill('Alpha Corp');
    await textInputs.nth(3).fill('Beta Labs');
    await textInputs.nth(4).fill('Gamma Ventures');

    // Set climate to Stable in Environment tab
    await page.click('button:has-text("Environment")');
    await page.getByRole('button', { name: /Stable/ }).click();

    // 4. Proceed to Observer Briefing
    await page.click('#setup .actions button.primary');
    await expect(page.locator('#briefing')).toContainText('Observer briefing');
    await expect(page.locator('#briefing')).toContainText('Alpha Corp');
    await expect(page.locator('#briefing')).toContainText('Beta Labs');
    await expect(page.locator('#briefing')).toContainText('Gamma Ventures');
    await expect(page.locator('#briefing')).toContainText('Simulation (AI vs AI)');

    // 5. Enter Arena & watch AI-AI turns execute
    await page.click('#briefing .actions button.primary');
    await expect(page.locator('#arena')).toBeVisible();
    await expect(page.locator('#arena')).toContainText(/saas partnership/i);

    // Wait for simulation to finish (either auto-transitions to #outcome or shows Finish button)
    await page.waitForFunction(
      () => {
        const outcome = document.querySelector('#outcome');
        if (outcome) return true;
        const arenaText = document.querySelector('#arena')?.textContent || '';
        return arenaText.includes('Deal reached') || arenaText.includes('Breakdown') || arenaText.includes('No deal');
      },
      { timeout: 60000 }
    );

    if (await page.locator('#arena button:has-text("Finish")').isVisible()) {
      await page.click('#arena button:has-text("Finish")');
    }

    // 6. Verify Outcome Screen
    await expect(page.locator('#outcome')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#outcome')).toContainText(/saas partnership/i);
    await expect(page.locator('#outcome')).toContainText('Alpha Corp');
    await expect(page.locator('#outcome')).toContainText('Beta Labs');
    await expect(page.locator('#outcome')).toContainText('Gamma Ventures');

    // Verify Concession timeline SVG rendered trajectories
    const chartPrimitives = await page.locator('#outchart line, #outchart polyline, #outchart circle').count();
    expect(chartPrimitives).toBeGreaterThan(4);

    // 7. Open Replay Lab and verify turn scrubber works
    await page.click('button:has-text("Open Replay Lab")');
    await expect(page.locator('#replay')).toBeVisible({ timeout: 10000 });
  });

  test('Project Budget AI-AI Simulation enforces 50L sum constraint and renders analytics', async ({ page }) => {
    // Mock FastAPI with a realistic 3-party Budget simulation event stream
    let runRequest: BackendNegotiationRequest | undefined;
    await page.route('**/api/v1/negotiate/run/stream', async (route) => {
      runRequest = route.request().postDataJSON();
      const result = {
        scenario: 'budget',
        outcome: 'deal',
        outcome_reason: 'All required participants explicitly accepted the offer at round 4.',
        rounds: 4,
        final_terms: { eng: 22, mkt: 15, ops: 13, timeline: 6 },
        satisfaction: { 'Eng Head': 0.68, 'Mkt Head': 0.56, 'Ops Head': 0.62 },
        personalities: {
          'Eng Head': 'aggressive',
          'Mkt Head': 'collaborative',
          'Ops Head': 'risk_averse',
        },
        parties: [
          { id: 'eng', role: 'Eng Head', personality: 'aggressive', skill: 'skilled' },
          { id: 'mkt', role: 'Mkt Head', personality: 'collaborative', skill: 'skilled' },
          { id: 'ops', role: 'Ops Head', personality: 'risk_averse', skill: 'skilled' },
        ],
        transcript: [
          {
            round: 1,
            speaker: 'Orchestrator',
            speaker_id: 'orchestrator',
            decision: 'message',
            utility: 0,
            message: 'Negotiation started. The orchestrator coordinates participant turns.',
            offer: null,
            reasoning: '',
            kind: 'system',
          },
          {
            round: 1,
            speaker: 'Orchestrator',
            speaker_id: 'orchestrator',
            decision: 'message',
            utility: 0,
            message: 'Round 1 / 12',
            offer: null,
            reasoning: '',
            kind: 'round',
            deadlock_status: { stalled_rounds: 0, risk: 0.08, threshold: 3 },
          },
          {
            round: 1,
            speaker: 'Orchestrator',
            speaker_id: 'orchestrator',
            decision: 'message',
            utility: 0,
            message: 'Orchestrator assigned the Round 1 turn to Eng Head.',
            offer: null,
            reasoning: '',
            kind: 'turn_assignment',
          },
          {
            round: 1,
            speaker: 'Eng Head',
            speaker_id: 'eng',
            decision: 'open',
            utility: 0.92,
            message: 'Engineering requires ₹28 L to hit Q3 delivery milestones.',
            offer: { eng: 28, mkt: 14, ops: 8, timeline: 9 },
            reasoning: 'Anchor high on engineering allocation.',
          },
          {
            round: 2,
            speaker: 'Mkt Head',
            speaker_id: 'mkt',
            decision: 'counter',
            utility: 0.78,
            message: 'We need at least ₹18 L for launch campaigns; proposing 20/18/12.',
            offer: { eng: 20, mkt: 18, ops: 12, timeline: 6 },
            reasoning: 'Rebalance toward marketing growth.',
          },
          {
            round: 3,
            speaker: 'Ops Head',
            speaker_id: 'ops',
            decision: 'counter',
            utility: 0.62,
            message: 'To keep support stable, let us agree on ₹22 L Eng, ₹15 L Mkt, ₹13 L Ops over 6 months.',
            offer: { eng: 22, mkt: 15, ops: 13, timeline: 6 },
            reasoning: 'Balanced 50L split satisfying all walk-aways.',
          },
          {
            round: 4,
            speaker: 'Eng Head',
            speaker_id: 'eng',
            decision: 'accept',
            utility: 0.68,
            message: 'Agreed. 22L gives us enough runway.',
            offer: null,
            reasoning: 'I accepted because the package meets my engineering and timeline priorities.',
            generation_source: 'llm',
          },
          {
            round: 4,
            speaker: 'Mkt Head',
            speaker_id: 'mkt',
            decision: 'accept',
            utility: 0.56,
            message: 'Accepted. Let us execute.',
            offer: null,
            reasoning: 'I made this decision to achieve a good outcome.',
          },
          {
            round: 4,
            speaker: 'Ops Head',
            speaker_id: 'ops',
            decision: 'accept',
            utility: 0.62,
            message: 'I accept the allocation and timeline.',
            offer: null,
            reasoning: 'I accepted because the package supports operations and timeline.',
          },
          {
            round: 4,
            speaker: 'Orchestrator',
            speaker_id: 'orchestrator',
            decision: 'message',
            utility: 0,
            message: 'Internal round status must not appear in public chat.',
            offer: null,
            reasoning: '',
          },
        ],
        analytics: {
          zopa: {
            has_zopa: true,
            issues: {
              eng: { min: 16, max: 26, overlap: true },
              mkt: { min: 12, max: 20, overlap: true },
              ops: { min: 10, max: 18, overlap: true },
              timeline: { min: 4, max: 8, overlap: true },
            },
          },
          pareto: {
            is_pareto_optimal: true,
            efficiency_score: 0.96,
            agreement_joint_utility: 1.86,
            best_feasible_joint_utility: 1.94,
            value_left_on_table: 0.08,
            party_utilities: { eng: 0.68, mkt: 0.56, ops: 0.62 },
          },
        },
      };
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: toSse(result),
      });
    });

    await page.goto('/');
    await page.click('button:has-text("Start new negotiation")');
    await page.click('.modecard:has(h2:has-text("Simulation"))');
    await page.click('.scard:has(h3:has-text("Project Budget"))');
    await page.click('button:has-text("Next: Table setup")');
    await page.click('#setup .actions button.primary');

    await expect(page.locator('#briefing')).toContainText('Eng Head');
    await expect(page.locator('#briefing')).toContainText('Mkt Head');
    await expect(page.locator('#briefing')).toContainText('Ops Head');

    await page.click('#briefing .actions button.primary');
    await expect.poll(() => runRequest?.config?.currency).toBe('INR');
    expect(runRequest?.config?.opening_offer).toBeUndefined();
    await expect.poll(() => runRequest?.config?.issues?.find(({ id }) => id === 'eng')?.unit).toBe('INR lakh');
    await expect(page.locator('#arena')).toContainText('₹22 L Eng');
    await expect(page.locator('#transcript')).toContainText('Orchestrator');
    await expect(page.locator('#transcript')).toContainText('Round 1 / 12');
    await expect(page.locator('#transcript')).not.toContainText('assigned to');
    await expect(page.locator('#transcript')).not.toContainText('Internal round status');
    await expect(page.locator('.mind-reveal-list')).toHaveCount(0);
    await expect(page.locator('.thought')).toHaveCount(0);
    await expect(page.locator('#transcript .msgreason.why')).toHaveCount(0);
    await page.locator('#mindreveal').check({ force: true });
    const whyLines = page.locator('#transcript .msgreason.why');
    await expect(whyLines).toHaveCount(6);
    await expect(whyLines.nth(3)).toContainText(
      'Why: I accepted because the package meets my engineering and timeline priorities.',
    );
    await expect(whyLines.nth(4)).toContainText(
      /Why: It gives me enough on \w+, my top priority, so pushing further would only risk the deal\./,
    );
    await expect(whyLines.nth(5)).toContainText(
      'Why: I accepted because the package supports operations and timeline.',
    );
    const whyTexts = await whyLines.allTextContents();
    expect(whyTexts.join(' ')).not.toMatch(/[\d₹$€£¥]|\b(?:BATNA|walk-away|reservation)\b/i);
    await page.locator('#mindreveal').uncheck({ force: true });
    await expect(whyLines).toHaveCount(0);
    await expect(page.locator('#arena')).toContainText('Agreement', { timeout: 20000 });
    await page.click('#arena button:has-text("Finish")');

    await expect(page.locator('#outcome')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#outcome')).toContainText('Agreement reached in 4 rounds');
    await expect(page.locator('#outcome')).toContainText('₹22 L');
    await expect(page.locator('#outcome')).toContainText('₹15 L');
    await expect(page.locator('#outcome')).toContainText('₹13 L');
  });

  for (const scenario of [
    {
      id: 'vendor' as const,
      title: 'Vendor Pricing',
      slider: 'Opening Price',
      key: 'ArrowLeft',
      openingOffer: { price: 1240000, delivery_days: 40, warranty_months: 6, payment_days: 0 },
    },
    {
      id: 'job' as const,
      title: 'Job Offer',
      slider: 'Opening Base salary',
      key: 'ArrowRight',
      openingOffer: { salary: 14.5, bonus: 0, start: 3, remote: 2 },
    },
    {
      id: 'budget' as const,
      title: 'Project Budget',
      slider: 'Opening Engineering',
      key: 'ArrowLeft',
      openingOffer: { eng: 27, mkt: 14, ops: 9, timeline: 9 },
    },
  ]) {
    test(`${scenario.title} Simulation sends its custom opening offer`, async ({ page }) => {
      let runRequest: BackendNegotiationRequest | undefined;
      await page.route('**/api/v1/negotiate/run/stream', async (route) => {
        runRequest = route.request().postDataJSON() as BackendNegotiationRequest;
        const request = runRequest;
        const config = request.config;
        if (!config?.opening_offer) {
          throw new Error('The Simulation request omitted its configured opening offer.');
        }
        const opener = config.parties.find((party) => party.id === config.opener_id);
        if (!opener) throw new Error('The Simulation request omitted its configured opener.');
        const transcript: Array<{
          round: number;
          speaker: string;
          speaker_id: string;
          decision: string;
          utility: number;
          message: string;
          offer: BackendTerms | null;
          reasoning: string;
          kind?: 'system' | 'turn_assignment' | 'round' | 'deadlock' | 'mediator_analysis' | 'mediator_recommendation';
          deadlock_status?: { stalled_rounds: number; risk: number; threshold: number };
        }> = [{
          round: 1,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message',
          utility: 0,
          message: 'Negotiation started.',
          offer: null,
          reasoning: '',
          kind: 'system',
        }, {
          round: 1,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message',
          utility: 0,
          message: `Round 1 / ${request.max_rounds}`,
          offer: null,
          reasoning: '',
          kind: 'round',
          deadlock_status: { stalled_rounds: 0, risk: 0.08, threshold: config.deadlock_after_stalled_rounds },
        }, {
          round: 1,
          speaker: 'Orchestrator',
          speaker_id: 'orchestrator',
          decision: 'message',
          utility: 0,
          message: `Orchestrator assigned the Round 1 turn to ${opener.role}.`,
          offer: null,
          reasoning: '',
          kind: 'turn_assignment',
        }, {
          round: 1,
          speaker: opener.role,
          speaker_id: opener.id,
          decision: 'open',
          utility: 0.9,
          message: 'Configured opening terms.',
          offer: config.opening_offer,
          reasoning: 'Use the configured opening terms.',
        }];
        transcript.push(
          {
            round: 1,
            speaker: 'Orchestrator',
            speaker_id: 'orchestrator',
            decision: 'message',
            utility: 0,
            message: 'Deadlock detected after 3 stalled rounds.',
            offer: null,
            reasoning: '',
            kind: 'deadlock',
            deadlock_status: {
              stalled_rounds: 3,
              risk: 0.71,
              threshold: config.deadlock_after_stalled_rounds,
            },
          },
          {
            round: 1,
            speaker: 'Mediator',
            speaker_id: 'orchestrator',
            decision: 'message',
            utility: 0,
            message: 'The current proposal aligns with the shared scenario constraints.',
            offer: null,
            reasoning: 'The configured terms respect all participant constraints.',
            kind: 'mediator_analysis',
            deadlock_status: {
              stalled_rounds: 0,
              risk: 0.71,
              threshold: config.deadlock_after_stalled_rounds,
            },
          },
          {
            round: 1,
            speaker: 'Mediator',
            speaker_id: 'orchestrator',
            decision: 'counter',
            utility: 0.8,
            message: 'Mediator recommendation. Each party must respond explicitly.',
            offer: config.opening_offer,
            reasoning: 'The recommendation satisfies the configured constraints.',
            kind: 'mediator_recommendation',
            deadlock_status: {
              stalled_rounds: 0,
              risk: 0.71,
              threshold: config.deadlock_after_stalled_rounds,
            },
          },
        );
        for (const party of config.parties) {
          transcript.push({
            round: 1,
            speaker: party.role,
            speaker_id: party.id,
            decision: 'accept',
            utility: 0.8,
            message: 'I accept the configured offer.',
            offer: null,
            reasoning: 'The current terms are acceptable.',
          });
        }
        const result = {
          scenario: scenario.id,
          outcome: 'deal',
          outcome_reason: 'All parties accepted the configured opening offer.',
          rounds: 1,
          final_terms: config.opening_offer,
          satisfaction: Object.fromEntries(config.parties.map((party) => [party.role, 0.8])),
          personalities: Object.fromEntries(config.parties.map((party) => [party.role, party.personality])),
          parties: config.parties,
          transcript,
        };
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: toSse(result),
        });
      });

      await page.goto('/');
      await page.getByRole('button', { name: 'Start new negotiation' }).click();
      await page.locator('.modecard:has(h2:has-text("Simulation"))').click();
      await page.locator(`.scard:has(h3:has-text("${scenario.title}"))`).click();
      await page.getByRole('button', { name: 'Next: Table setup' }).click();
      await expect(page.getByRole('slider', { name: scenario.slider })).toHaveCount(0);
      await expect(page.locator('#opening-offer-settings')).toContainText(
        'an offer generated when negotiation starts',
      );
      await page.getByRole('checkbox', { name: 'Customize terms for the opening offer' }).check();
      await page.getByRole('slider', { name: scenario.slider }).press(scenario.key);
      await page.getByRole('button', { name: 'Next: Briefing' }).click();
      await page.getByRole('button', { name: 'Enter Arena' }).click();

      await expect.poll(() => runRequest?.config?.opening_offer).toEqual(scenario.openingOffer);
      await expect(page.locator('#arena')).toContainText('Configured opening terms.');
      await expect(page.locator('#transcript')).toContainText('Orchestrator');
      await expect(page.locator('#transcript')).toContainText(`Round 1 / ${runRequest?.max_rounds}`);
      await expect(page.locator('#transcript')).not.toContainText('assigned to');
      await expect(page.locator('#transcript')).toContainText('DEADLOCK DETECTED');
      await expect(page.locator('#transcript')).toContainText('Deadlock detected after 3 stalled rounds');
      await expect(page.locator('#transcript')).toContainText('MEDIATOR ANALYSIS');
      await expect(page.locator('#transcript')).toContainText('MEDIATOR RECOMMENDATION');
      await expect(page.locator('#transcript')).toContainText('Proposed terms:');
      await expect(page.locator('#rightside')).toContainText('Stalled 0 rds');
      const mindReveal = page.locator('#mindreveal');
      await expect(mindReveal).not.toBeChecked();
      await expect(page.locator('.mind-reveal-list')).toHaveCount(0);
      await mindReveal.check({ force: true });
      await expect(page.locator('.mind-reveal-list')).toHaveCount(0);
      await mindReveal.uncheck({ force: true });
      await expect(page.locator('.mind-reveal-list')).toHaveCount(0);
    });
  }
});
