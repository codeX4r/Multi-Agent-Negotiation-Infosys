const CASUAL_CHECK_IN =
  /\b(?:how are you|how're you|how are things|how is it going|how's it going|what's up)\b/i;
const GREETING =
  /^\s*(?:hi|hello|hey|greetings|good morning|good afternoon|good evening)\b[\s!,.?]*$/i;
const UNRELATED_QUESTION_OR_REQUEST =
  /[?]|\b(?:who|what|when|where|why|tell me|give me|weather|joke)\b/i;

export function getOffTopicResponse(message: string): string {
  if (CASUAL_CHECK_IN.test(message)) {
    return "Thanks for asking. Personal questions are outside this negotiation; let's return to the terms.";
  }

  if (GREETING.test(message)) {
    return "Hello! Let's focus on the negotiation terms. What would you like to discuss?";
  }

  if (UNRELATED_QUESTION_OR_REQUEST.test(message)) {
    return "That question is outside the scope of this negotiation. Let's refocus on the terms and priorities.";
  }

  return "Let's keep our discussion focused on the negotiation and the terms at hand.";
}
