import { test, expect } from '@playwright/test';
import type { BackendStepRequest, BackendTerms } from '@/lib/backendAdapter';

type OfferField = {
  label: string;
  backendKey: keyof BackendTerms;
  format: (value: number) => string;
};

const offerScenarios: Array<{
  id: BackendStepRequest['scenario'];
  title: string;
  cardTitle?: string;
  fields: OfferField[];
}> = [
  {
    id: 'vendor',
    title: 'Vendor Pricing',
    fields: [
      { label: 'Price', backendKey: 'price', format: (value) => `₹${Math.round(value).toLocaleString('en-IN')}` },
      { label: 'Delivery', backendKey: 'delivery_days', format: (value) => `${Math.round(value)} days` },
      { label: 'Warranty', backendKey: 'warranty_months', format: (value) => `${Math.round(value)} mo` },
      { label: 'Payment', backendKey: 'payment_days', format: (value) => `Net-${Math.round(value)}` },
    ],
  },
  {
    id: 'job',
    title: 'Job Offer',
    fields: [
      { label: 'Base salary', backendKey: 'salary', format: (value) => `₹${value.toFixed(1)} LPA` },
      { label: 'Joining bonus', backendKey: 'bonus', format: (value) => `₹${value.toFixed(2).replace(/\.00$/, '')} L` },
      { label: 'Joining date', backendKey: 'start', format: (value) => `${Math.round(value)} wks` },
      { label: 'Remote days', backendKey: 'remote', format: (value) => `${Math.round(value)} d/wk` },
    ],
  },
  {
    id: 'budget',
    title: 'Budget Allocation',
    cardTitle: 'Project Budget',
    fields: [
      { label: 'Engineering', backendKey: 'eng', format: (value) => `₹${Math.round(value)} L` },
      { label: 'Marketing', backendKey: 'mkt', format: (value) => `₹${Math.round(value)} L` },
      { label: 'Operations', backendKey: 'ops', format: (value) => `₹${Math.round(value)} L` },
      { label: 'Timeline', backendKey: 'timeline', format: (value) => `${Math.round(value)} mo` },
    ],
  },
];

async function installPracticeBackendMocks(
  page: import('@playwright/test').Page,
  requests: BackendStepRequest[],
  options: {
    discussionOnly?: boolean;
    responseOffers?: (BackendTerms | null)[];
  } = {},
) {
  await page.route('**/api/v1/sessions?limit=50', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/api/v1/negotiate/run', async (route) => {
    await route.fulfill({ status: 500, body: 'Practice must use /negotiate/step.' });
  });
  await page.route('**/api/v1/negotiate/step', async (route) => {
    const request = route.request().postDataJSON() as BackendStepRequest;
    requests.push(request);
    const party = request.config.parties.find(
      (candidate) => candidate.id === request.acting_party_id,
    );
    if (!party) throw new Error(`Unknown acting party: ${request.acting_party_id}`);
    const isDiscussionReply = options.discussionOnly &&
      request.transcript_so_far.some(
        (entry) => entry.speaker === 'You' && entry.decision === 'message',
      );
    const decision = isDiscussionReply ? 'message' : request.table ? 'counter' : 'open';
    const offer = decision === 'message'
      ? null
      : !request.table
        ? request.config.opening_offer ?? (
          request.scenario === 'vendor'
            ? {
              price: party.target.price,
              delivery_days: party.target.delivery,
              warranty_months: party.target.warranty,
              payment_days: party.target.payment,
            }
            : party.target
        )
        : request.scenario === 'vendor'
          ? {
            price: party.target.price,
            delivery_days: party.target.delivery,
            warranty_months: party.target.warranty,
            payment_days: party.target.payment,
          }
          : party.target;
    options.responseOffers?.push(offer);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        round: request.current_round,
        speaker: party.role,
        speaker_id: party.id,
        decision,
        utility: 0.8,
        message: isDiscussionReply
          ? `Mock ${party.role} discussion reply.`
          : `Mock ${party.role} response.`,
        offer,
        reasoning: `Mock reasoning for ${party.role}.`,
        deal_reached: false,
      }),
    });
  });
}

test('Practice questions and greetings remain discussion-only and preserve the table offer', async ({ page }) => {
  const stepRequests: BackendStepRequest[] = [];
  const responseOffers: (BackendTerms | null)[] = [];
  await installPracticeBackendMocks(page, stepRequests, {
    discussionOnly: true,
    responseOffers,
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Start new negotiation' }).click();
  await page.locator('.modecard:has(h3:has-text("Practice, You play"))').click();
  await page.locator('.scard:has(h3:has-text("Job Offer"))').click();
  await page.getByRole('button', { name: 'Next: Table setup' }).click();
  await page.getByRole('button', { name: 'Next: Briefing' }).click();
  await page.getByRole('button', { name: 'Enter Arena' }).click();

  const sendButton = page.getByRole('button', { name: 'Send', exact: true });
  await expect.poll(() => stepRequests.length).toBeGreaterThan(0);
  const makeOffer = page.getByRole('button', { name: 'Make offer' });
  await expect(makeOffer).toBeEnabled({ timeout: 20000 });
  await makeOffer.click();
  await page.getByRole('button', { name: 'Send offer' }).click();

  for (const text of [
    "I'm concerned about the proposed joining date. Can you explain why 3 weeks is necessary?",
    'Hello, thanks for sharing the offer.',
  ]) {
    await page.locator('#msginput').fill(text);
    await expect(sendButton).toBeEnabled({ timeout: 20000 });
    const requestCount = stepRequests.length;
    const tableBefore = responseOffers.at(-1) ?? stepRequests.at(-1)?.table;
    if (!tableBefore) throw new Error('The opening turn did not establish a structured offer.');

    await sendButton.click();
    await expect.poll(() => stepRequests.length).toBeGreaterThan(requestCount);
    await expect(page.locator('#transcript')).toContainText(text);
    await expect(page.locator('#transcript')).toContainText('discussion reply');

    const agentRequests = stepRequests.slice(requestCount);
    expect(agentRequests.length).toBeGreaterThan(0);
    for (const request of agentRequests) {
      expect(request.table).toEqual(tableBefore);
      expect(request.transcript_so_far).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            speaker: 'You',
            decision: 'message',
            message: text,
            offer: null,
          }),
        ]),
      );
    }
    expect(responseOffers.slice(requestCount)).toEqual(
      agentRequests.map(() => null),
    );
    await expect(page.locator('#arena')).toBeVisible();
  }
});

test('Budget Practice waits for the human Eng opener and sends normalized terms to the AI', async ({ page }) => {
  const stepRequests: BackendStepRequest[] = [];
  const responseMessages: string[] = [];
  await page.route('**/api/v1/sessions?limit=50', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/api/v1/negotiate/step', async (route) => {
    const request = route.request().postDataJSON() as BackendStepRequest;
    stepRequests.push(request);
    const party = request.config.parties.find(
      (candidate) => candidate.id === request.acting_party_id,
    );
    if (!party) throw new Error(`Unknown acting party: ${request.acting_party_id}`);
    const table = request.table;
    if (!table) throw new Error('An AI turn ran before the human made a structured opening offer.');
    const message = `${party.role} acknowledges Engineering's ₹${table.eng} L allocation and Operations at ₹${table.ops} L.`;
    responseMessages.push(message);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        round: request.current_round,
        speaker: party.role,
        speaker_id: party.id,
        decision: 'message',
        utility: 0.7,
        message,
        offer: null,
        reasoning: 'Respond to the current allocation.',
        deal_reached: false,
      }),
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Start new negotiation' }).click();
  await page.locator('.modecard:has(h3:has-text("Practice, You play"))').click();
  await page.locator('.scard:has(h3:has-text("Project Budget"))').click();
  await page.getByRole('button', { name: 'Next: Table setup' }).click();
  await expect(page.getByRole('radio', { name: 'Eng Head' })).toBeChecked();
  await page.getByRole('button', { name: 'Next: Briefing' }).click();
  await page.getByRole('button', { name: 'Enter Arena' }).click();

  await expect(page.locator('#arena')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make offer' })).toBeEnabled();
  await expect.poll(() => stepRequests).toHaveLength(0);

  await page.getByRole('button', { name: 'Make offer' }).click();
  const rows = page.locator('.offerform .of');
  await rows.nth(0).locator('input[type="range"]').press('ArrowLeft');
  await expect(rows.nth(2).locator('label b')).toHaveText('₹9 L');
  await page.getByRole('button', { name: 'Send offer' }).click();

  await expect.poll(() => stepRequests.length).toBe(2);
  const submittedOffer = { eng: 27, mkt: 14, ops: 9, timeline: 9 };
  for (const request of stepRequests) {
    expect(request.table).toEqual(submittedOffer);
    expect(request.transcript_so_far).toContainEqual(
      expect.objectContaining({
        speaker: 'You',
        speaker_id: 'eng',
        decision: 'open',
        offer: submittedOffer,
      }),
    );
  }
  expect(stepRequests.map((request) => request.acting_party_id)).toEqual(['mkt', 'ops']);
  expect(new Set(stepRequests.map((request) =>
    `${request.current_round}:${request.acting_party_id}`,
  )).size).toBe(stepRequests.length);
  for (const message of responseMessages) {
    await expect(page.locator('#transcript .msg').filter({ hasText: message })).toHaveCount(1);
  }
  await expect(page.locator('#transcript')).not.toContainText('Orchestrator');
  await expect(page.locator('#transcript')).not.toContainText('Round 1 / 9');
  await expect(page.getByRole('button', { name: 'Make offer' })).toBeEnabled();
});

for (const scenario of [
  { id: 'vendor', title: 'Vendor Pricing', openerRole: 'Vendor' },
  { id: 'job', title: 'Job Offer', openerRole: 'Recruiter' },
  { id: 'budget', title: 'Project Budget', openerRole: 'Eng Head' },
]) {
  test(`Practice ${scenario.title} waits when the human is the configured opener`, async ({ page }) => {
    const requests: BackendStepRequest[] = [];
    await installPracticeBackendMocks(page, requests);

    await page.goto('/');
    await page.getByRole('button', { name: 'Start new negotiation' }).click();
    await page.locator('.modecard:has(h3:has-text("Practice, You play"))').click();
    await page.locator(`.scard:has(h3:has-text("${scenario.title}"))`).click();
    await page.getByRole('button', { name: 'Next: Table setup' }).click();
    await page.locator('.field').filter({ hasText: 'You play as' })
      .getByRole('radio', { name: scenario.openerRole }).click();
    await page.getByRole('button', { name: 'Next: Briefing' }).click();
    await page.getByRole('button', { name: 'Enter Arena' }).click();

    await expect(page.getByRole('button', { name: 'Make offer' })).toBeEnabled();
    expect(requests).toHaveLength(0);
    await expect(page.locator('#transcript')).toContainText('Waiting for the first move');
    await expect(page.locator('#transcript')).not.toContainText('Session opened.');
    await expect(page.locator('#transcript')).not.toContainText('Orchestrator');

    await page.getByRole('button', { name: 'Make offer' }).click();
    await page.getByRole('button', { name: 'Send offer' }).click();
    await expect.poll(() => requests.length).toBe(2);

    const openerId = requests[0].config.opener_id;
    expect(requests.map((request) => request.transcript_so_far.filter(
      (entry) => entry.speaker_id === openerId,
    ))).toEqual([
      [expect.objectContaining({ decision: 'open' })],
      [expect.objectContaining({ decision: 'open' })],
    ]);
    const openingMessage = requests[0].transcript_so_far.find(
      (entry) => entry.speaker_id === openerId,
    )?.message;
    if (!openingMessage) throw new Error('The explicit human opening offer was not sent.');
    await expect(page.locator('#transcript .msg').filter({ hasText: openingMessage })).toHaveCount(1);
    for (const request of requests) {
      const party = request.config.parties.find(
        (candidate) => candidate.id === request.acting_party_id,
      );
      if (!party) throw new Error(`Unknown responding party ${request.acting_party_id}.`);
      await expect(page.locator('#transcript .msg').filter({
        hasText: `Mock ${party.role} response.`,
      })).toHaveCount(1);
    }
    await expect(page.locator('#transcript')).not.toContainText('Orchestrator');
  });
}

test('Practice actions call the backend step endpoint and update the live transcript', async ({ page }) => {
  const stepRequests: BackendStepRequest[] = [];
  const responseOffers: (Record<string, number> | null)[] = [];
  const fullRunRequests: string[] = [];

  await page.route('**/api/v1/sessions?limit=50', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/api/v1/negotiate/run', async (route) => {
    fullRunRequests.push(route.request().url());
    await route.fulfill({ status: 500, body: 'Practice must use /negotiate/step.' });
  });
  await page.route('**/api/v1/negotiate/step', async (route) => {
    const request = route.request().postDataJSON() as BackendStepRequest;
    stepRequests.push(request);
    const party = request.config.parties.find(
      (candidate) => candidate.id === request.acting_party_id,
    );
    if (!party) throw new Error(`Unknown acting party: ${request.acting_party_id}`);
    const target = party.target;
    const offer = request.scenario === 'vendor'
      ? {
        price: target.price,
        delivery_days: target.delivery,
        warranty_months: target.warranty,
        payment_days: target.payment,
      }
      : target;
    responseOffers.push(offer);

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        round: request.current_round,
        speaker: party.role,
        speaker_id: party.id,
        decision: request.table ? 'counter' : 'open',
        utility: 0.8,
        message: `LLM ${party.role} reply ${stepRequests.length} in ₹.`,
        offer,
        reasoning: `LLM reasoning for ${party.role}.`,
        deal_reached: false,
      }),
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Start new negotiation' }).click();
  await page.locator('.modecard:has(h3:has-text("Practice, You play"))').click();
  await page.locator('.scard:has(h3:has-text("Vendor Pricing"))').click();
  await page.getByRole('button', { name: 'Next: Table setup' }).click();
  await page.getByRole('button', { name: 'Next: Briefing' }).click();
  await page.getByRole('button', { name: 'Enter Arena' }).click();

  await expect(page.locator('#offer-state-note')).toContainText(
    'Messages are for discussion only and do not change the offer on the table.',
  );
  await expect(page.locator('#transcript')).toContainText('LLM Vendor reply 1');
  await expect.poll(() => stepRequests.length).toBe(1);
  expect(stepRequests[0]).toMatchObject({
    scenario: 'vendor',
    current_round: 0,
    table: null,
    acting_party_id: 'vendor',
  });
  expect(stepRequests[0].config.currency).toBe('INR');
  expect(stepRequests[0].config.opening_offer).toEqual({
    price: 1250000,
    delivery_days: 40,
    warranty_months: 6,
    payment_days: 0,
  });
  expect(stepRequests[0].config.issues.find(({ id }) => id === 'price')?.unit).toBe('INR');
  expect(stepRequests[0].transcript_so_far).toEqual(
    [],
  );
  await expect(page.locator('#transcript')).not.toContainText('Session opened.');
  await expect(page.locator('#transcript')).not.toContainText('Round 1 / 12');

  const humanMessage = 'Can you improve the delivery terms?';
  await page.locator('#msginput').fill(humanMessage);
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect.poll(() => stepRequests.length).toBe(3);
  await expect(page.locator('#transcript')).toContainText(humanMessage);
  await expect(page.locator('#transcript')).toContainText('LLM Finance reply 2');
  await expect(page.locator('#transcript')).toContainText('LLM Vendor reply 3');
  await expect(page.locator('#transcript .msg').filter({
    hasText: humanMessage,
  })).toHaveCount(1);
  for (const request of stepRequests) {
    const party = request.config.parties.find(
      (candidate) => candidate.id === request.acting_party_id,
    );
    if (!party) throw new Error(`Unknown responding party ${request.acting_party_id}.`);
    const message = `LLM ${party.role} reply ${stepRequests.indexOf(request) + 1} in ₹.`;
    await expect(page.locator('#transcript .msg').filter({ hasText: message })).toHaveCount(1);
  }
  await expect(page.locator('#a-round')).toContainText('2 / 12');
  expect(stepRequests[1]).toMatchObject({
    scenario: 'vendor',
    current_round: 1,
    acting_party_id: 'finance',
  });
  expect(stepRequests[1].table).not.toBeNull();
  expect(stepRequests[1].table).toEqual(responseOffers[0]);
  expect(stepRequests[2].transcript_so_far).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        speaker_id: 'buyer',
        message: humanMessage,
        decision: 'message',
        offer: null,
      }),
    ]),
  );
  expect(stepRequests[2].table).toEqual(responseOffers[1]);
  expect(stepRequests[2]).toMatchObject({
    scenario: 'vendor',
    current_round: 2,
    acting_party_id: 'vendor',
  });
  expect(fullRunRequests).toHaveLength(0);
});

for (const scenario of offerScenarios) {
  test(`Practice ${scenario.title} shows the structured offer sent to the backend`, async ({ page }) => {
    const stepRequests: BackendStepRequest[] = [];
    await installPracticeBackendMocks(page, stepRequests);

    await page.goto('/');
    await page.getByRole('button', { name: 'Start new negotiation' }).click();
    await page.locator('.modecard:has(h3:has-text("Practice, You play"))').click();
    await page.locator(`.scard:has(h3:has-text("${scenario.cardTitle ?? scenario.title}"))`).click();
    await page.getByRole('button', { name: 'Next: Table setup' }).click();
    await page.getByRole('button', { name: 'Next: Briefing' }).click();
    await page.getByRole('button', { name: 'Enter Arena' }).click();

    const makeOffer = page.getByRole('button', { name: 'Make offer' });
    await expect(makeOffer).toBeEnabled({ timeout: 20000 });
    await makeOffer.click();

    if (scenario.id === 'budget') {
      const rows = page.locator('.offerform .of');
      const engineeringSlider = rows.nth(0).locator('input[type="range"]');
      await engineeringSlider.press('ArrowLeft');
      await expect(rows.nth(2).locator('label b')).toHaveText('₹9 L');
      expect(Number(await engineeringSlider.inputValue())).toBe(27);
    }

    const formTerms = await page.locator('.offerform .of').evaluateAll((rows) =>
      rows.slice(0, 4).map((row) => row.querySelector('label b')?.textContent?.trim() ?? ''),
    );
    const priorRequestCount = stepRequests.length;
    await page.getByRole('button', { name: 'Send offer' }).click();
    await expect.poll(() => stepRequests.length).toBeGreaterThan(priorRequestCount);

    const request = stepRequests[priorRequestCount];
    const table = request.table;
    if (!table) throw new Error('The next backend turn did not receive the submitted offer.');
    const humanEntry = [...request.transcript_so_far]
      .reverse()
      .find((entry) => entry.speaker === 'You' && entry.offer !== null);
    if (!humanEntry?.offer) throw new Error('The submitted human offer was missing from the transcript.');

    const expectedTerms = scenario.fields.map((field, index) => {
      const value = table[field.backendKey];
      if (typeof value !== 'number') {
        throw new Error(`The backend table is missing ${String(field.backendKey)}.`);
      }
      const formatted = field.format(value);
      expect(formTerms[index]).toBe(formatted);
      return `${field.label}: ${formatted}`;
    });
    expect(humanEntry.offer).toEqual(table);
    expect(humanEntry.message).toBe(`I propose: ${expectedTerms.join('; ')}.`);
    await expect(page.locator('#transcript')).toContainText(humanEntry.message);
  });
}

for (const scenario of [
  {
    id: 'vendor' as const,
    title: 'Vendor Pricing',
    slider: 'Opening Price',
    key: 'ArrowLeft',
    expected: { price: 1240000, delivery_days: 40, warranty_months: 6, payment_days: 0 },
  },
  {
    id: 'job' as const,
    title: 'Job Offer',
    slider: 'Opening Base salary',
    key: 'ArrowRight',
    expected: { salary: 14.5, bonus: 0, start: 3, remote: 2 },
  },
  {
    id: 'budget' as const,
    title: 'Project Budget',
    slider: 'Opening Engineering',
    key: 'ArrowLeft',
    expected: { eng: 27, mkt: 14, ops: 9, timeline: 9 },
  },
]) {
  test(`Practice ${scenario.title} uses the custom opening offer consistently`, async ({ page }) => {
    const requests: BackendStepRequest[] = [];
    await installPracticeBackendMocks(page, requests);

    await page.goto('/');
    await page.getByRole('button', { name: 'Start new negotiation' }).click();
    await page.locator('.modecard:has(h3:has-text("Practice, You play"))').click();
    await page.locator(`.scard:has(h3:has-text("${scenario.title}"))`).click();
    await page.getByRole('button', { name: 'Next: Table setup' }).click();
    await page.getByRole('checkbox', { name: 'Customize opening offer' }).check();
    await page.getByRole('slider', { name: scenario.slider }).press(scenario.key);
    await page.getByRole('button', { name: 'Next: Briefing' }).click();
    await page.getByRole('button', { name: 'Enter Arena' }).click();

    if (scenario.id === 'budget') {
      await expect(page.getByRole('button', { name: 'Make offer' })).toBeEnabled();
      await expect.poll(() => requests.length).toBe(0);
      await page.getByRole('button', { name: 'Make offer' }).click();
      await page.getByRole('button', { name: 'Send offer' }).click();
    }

    await expect.poll(() => requests.length).toBeGreaterThan(0);
    expect(requests[0].config.opening_offer).toEqual(scenario.expected);
    if (scenario.id === 'budget') {
      expect(requests[0].table).toEqual(scenario.expected);
      expect(requests[0].transcript_so_far).toContainEqual(
        expect.objectContaining({
          speaker_id: requests[0].config.opener_id,
          decision: 'open',
          offer: scenario.expected,
        }),
      );
    } else {
      expect(requests[0].table).toBeNull();
      expect(requests[0].acting_party_id).toBe(requests[0].config.opener_id);
      expect(requests[0].transcript_so_far).toEqual([]);
      await expect(page.locator('#transcript .msg').filter({
        hasText: `Mock ${requests[0].config.parties.find((party) => party.id === requests[0].config.opener_id)?.role} response.`,
      })).toHaveCount(1);
    }
  });
}
