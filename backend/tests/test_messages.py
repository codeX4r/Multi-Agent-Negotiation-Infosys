import unittest
from unittest.mock import patch

from app.engine.messages import write_message
from app.models import Decision
from app.engine.orchestrator import run_negotiation
from app.engine.scenarios import build_frontend_config, build_scenario


class MessageTests(unittest.TestCase):
    def test_counter_lines_vary_and_name_the_issue(self):
        for personality in ("aggressive", "collaborative", "risk_averse"):
            with self.subTest(personality=personality):
                supplier, _ = build_scenario("vendor", personality, "collaborative")
                messages = [
                    write_message(supplier, "counter", supplier.target, index)
                    for index in range(4)
                ]

                self.assertEqual(len(set(messages)), 4)
                self.assertIn("price", messages[0])
                self.assertIn("delivery timing", messages[1])
                self.assertIn("warranty", messages[2])
                self.assertIn("payment timing", messages[3])

    def test_reject_lines_are_personality_specific_and_issue_aware(self):
        expected = {
            "aggressive": "walking away",
            "collaborative": "workable agreement",
            "risk_averse": "level of risk",
        }
        for personality, phrase in expected.items():
            with self.subTest(personality=personality):
                supplier, _ = build_scenario("vendor", personality, "collaborative")
                message = write_message(supplier, "reject", supplier.target)
                self.assertIn(phrase, message)
                self.assertIn("price", message)

    def test_rejection_can_name_the_actual_walkaway_issue(self):
        supplier, _ = build_scenario("vendor", "risk_averse", "collaborative")

        message = write_message(
            supplier,
            "reject",
            supplier.target,
            counter_index=0,
            issue_index=3,
        )

        self.assertIn("payment timing", message)

    def test_accept_message_waits_until_the_whole_negotiation_is_agreed(self):
        for personality in ("aggressive", "collaborative", "risk_averse"):
            with self.subTest(personality=personality):
                agent, _ = build_scenario("vendor", personality, "collaborative")

                message = write_message(agent, "accept", agent.target)

                self.assertEqual(message, "I can accept this, if the others agree.")
                self.assertNotIn("Deal", message)

    def test_only_the_final_acceptance_uses_the_agreement_message(self):
        config = build_frontend_config(
            "job",
            "collaborative",
            "collaborative",
            3,
            party_personalities={
                "candidate": "collaborative",
                "recruiter": "collaborative",
                "manager": "collaborative",
            },
        )
        import json
        from unittest.mock import Mock, patch
        mock_p = Mock()
        replies = [
            (json.dumps({"action": "open", "reasoning_summary": "Open", "message": "Opening offer.", "proposed_terms": {"salary": 16, "bonus": 1, "start": 4, "remote": 3}, "concessions": [], "confidence": 0.9}), 20, 10),
            (json.dumps({"action": "accept", "reasoning_summary": "Works for me", "message": "I can accept this, if the others agree.", "proposed_terms": None, "concessions": [], "confidence": 0.9}), 20, 10),
            (json.dumps({"action": "accept", "reasoning_summary": "Agreed", "message": "Deal — we have an agreement.", "proposed_terms": None, "concessions": [], "confidence": 0.9}), 20, 10),
        ]
        mock_p.complete_with_tokens.side_effect = replies
        mock_p.complete.side_effect = lambda s, u: replies.pop(0)[0]
        with patch("app.engine.llm_provider.create_provider", return_value=mock_p):
            result = run_negotiation("job", "collaborative", "collaborative", 3, config)

        acceptance_messages = [
            entry["message"] for entry in result["transcript"]
            if entry["decision"] == "accept"
        ]
        self.assertEqual(len(acceptance_messages), 2)
        self.assertEqual(acceptance_messages[0], "I can accept this, if the others agree.")
        self.assertIn("Deal", acceptance_messages[-1])

    def test_api_result_includes_reason_and_consecutive_counters_vary(self):
        result = run_negotiation("vendor", "collaborative", "collaborative", 12)
        self.assertIn(result["outcome"], ("deal", "breakdown", "deadlock"))
        self.assertTrue(result["outcome_reason"])

        counter_messages = [
            entry["message"] for entry in result["transcript"]
            if entry["decision"] == "counter"
        ]
        for previous, current in zip(counter_messages, counter_messages[1:]):
            self.assertNotEqual(previous, current)


if __name__ == "__main__":
    unittest.main()
