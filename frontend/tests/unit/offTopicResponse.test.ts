import { describe, expect, it } from 'vitest';
import { getOffTopicResponse } from '@/lib/offTopicResponse';

describe('getOffTopicResponse', () => {
  it('acknowledges greetings and redirects to negotiation terms', () => {
    expect(getOffTopicResponse('Hello')).toBe(
      "Hello! Let's focus on the negotiation terms. What would you like to discuss?",
    );
    expect(getOffTopicResponse('Hi!')).toBe(
      "Hello! Let's focus on the negotiation terms. What would you like to discuss?",
    );
  });

  it('briefly redirects casual check-ins without starting casual conversation', () => {
    expect(getOffTopicResponse('How are you?')).toBe(
      "Thanks for asking. Personal questions are outside this negotiation; let's return to the terms.",
    );
  });

  it('identifies unrelated questions and requests without answering them', () => {
    expect(getOffTopicResponse('Who is the PM of India?')).toBe(
      "That question is outside the scope of this negotiation. Let's refocus on the terms and priorities.",
    );
    expect(getOffTopicResponse('Tell me a joke')).toBe(
      "That question is outside the scope of this negotiation. Let's refocus on the terms and priorities.",
    );
  });

  it('uses a concise negotiation-focused fallback for other off-topic messages', () => {
    expect(getOffTopicResponse('I like mangoes')).toBe(
      "Let's keep our discussion focused on the negotiation and the terms at hand.",
    );
  });
});
