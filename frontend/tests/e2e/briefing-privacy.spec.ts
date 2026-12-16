import { test, expect } from '@playwright/test';

const scenarios = [
  {
    name: 'Vendor Pricing',
    objective: 'Buyer, supplier and finance haggle over a bulk hardware order.',
    participants: ['Buyer', 'Vendor', 'Finance'],
    humanRole: 'Vendor',
    hiddenObjectives: [
      'Land the order under ₹11L with delivery inside 25 days.',
      'Keep spend inside budget and push payment to Net-45+.',
    ],
  },
  {
    name: 'Job Offer',
    objective: 'Candidate, recruiter and hiring manager settle salary and perks.',
    participants: ['Candidate', 'Recruiter', 'Hiring Mgr'],
    humanRole: 'Recruiter',
    hiddenObjectives: [
      'Reach ₹20 LPA+ with at least 3 remote days.',
      'Get the hire to join within 4 weeks.',
    ],
  },
  {
    name: 'Project Budget',
    objective: 'Three department heads split one limited ₹50L budget.',
    participants: ['Eng Head', 'Mkt Head', 'Ops Head'],
    humanRole: 'Eng Head',
    hiddenObjectives: [
      'Secure ₹20L+ and launch inside 5 months.',
      'Protect ₹15L+ for support and a 6–7 month plan.',
    ],
  },
];

for (const mode of [
  { label: 'Simulation', card: 'Simulation, Watch', human: false },
  { label: 'Practice', card: 'Practice, You play', human: true },
]) {
  for (const scenario of scenarios) {
    test(`${mode.label} ${scenario.name} briefing contains public information only`, async ({ page }) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'Start new negotiation' }).click();
      await page.locator(`.modecard:has(h3:has-text("${mode.card}"))`).click();
      await page.locator(`.scard:has(h3:has-text("${scenario.name}"))`).click();

      const scenarioDetail = page.locator('#scdetail');
      for (const objective of scenario.hiddenObjectives) {
        await expect(scenarioDetail).not.toContainText(objective);
      }

      if (scenario.name === 'Project Budget') {
        const operationsCell = scenarioDetail.locator('tbody tr')
          .filter({ hasText: 'Operations' })
          .locator('td')
          .first();
        await expect(operationsCell).toHaveText('Operations (remainder)');
        await expect(operationsCell).not.toContainText('<span');
      }

      await page.getByRole('button', { name: 'Next: Table setup' }).click();
      if (mode.human) {
        await page.getByRole('radio', { name: scenario.humanRole }).click();
      }
      await page.getByRole('button', { name: 'Next: Briefing' }).click();

      const briefing = page.locator('#briefing');
      const summary = page.locator('#brief-summary');
      const privateBriefing = briefing.locator('.grid.g2 > .card').first();
      await expect(briefing.getByText('Config JSON handed to the Orchestrator')).toHaveCount(0);
      await expect(briefing.locator('#brief-json')).toHaveCount(0);
      await expect(summary).toContainText(mode.label === 'Practice' ? 'Practice (Human vs AI)' : 'Simulation (AI vs AI)');
      await expect(summary).toContainText(scenario.name);
      await expect(summary).toContainText(scenario.objective);
      await expect(summary).toContainText('Rounds limit');

      for (const participant of scenario.participants) {
        await expect(page.locator('#brief-participants')).toContainText(participant);
      }
      for (const objective of scenario.hiddenObjectives) {
        await expect(briefing).not.toContainText(objective);
      }

      if (mode.human) {
        await expect(privateBriefing).toContainText('PRIVATE, YOUR SIDE');
        await expect(privateBriefing).toContainText(scenario.humanRole);
      } else {
        await expect(privateBriefing).toContainText('OBSERVER');
        await expect(privateBriefing).not.toContainText('BATNA');
        await expect(privateBriefing).not.toContainText('Mind Reveal');
      }
    });
  }
}
