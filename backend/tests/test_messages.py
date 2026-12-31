import unittest
from unittest.mock import patch

from app.engine.messages import write_message
from app.models import Decision, Terms
from app.engine.orchestrator import run_negotiation
from app.engine.scenarios import build_frontend_config, build_scenario


class MessageTests(unittest.TestCase):
    def test_fallback_messages_use_inr_for_every_monetary_scenario(self):
        cases = (
            ("vendor", Terms(price=1250000, delivery_days=30, warranty_months=24, payment_days=30), "₹12,50,000"),
            ("job", Terms(salary=22, bonus=1.25, start=4, remote=3), "₹22.0 LPA"),
            ("budget", Terms(eng=22, mkt=15, ops=13, timeline=6), "₹22L"),
        )
        for scenario, terms, expected in cases:
            with self.subTest(scenario=scenario):
                agent, _ = build_scenario(scenario, "collaborative", "collaborative")
                message = write_message(agent, "open", terms)

                self.assertIn(expected, message)
                self.assertIn("₹", message)
                self.assertNotRegex(message, r"[$€£¥]")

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
        cases = (
            ("vendor", ("price", "delivery", "warranty", "payment")),
            ("job", ("salary", "bonus", "start", "remote days/week")),
            ("budget", ("Engineering", "Marketing", "Operations", "Timeline")),
        )
        for scenario, terms in cases:
            with self.subTest(scenario=scenario):
                agent, _ = build_scenario(scenario, "collaborative", "collaborative")

                message = write_message(agent, "accept", agent.target)

                for term in terms:
                    self.assertIn(term.casefold(), message.casefold())
                self.assertNotIn("Deal", message)

    def test_final_accept_message_includes_the_complete_offer(self):
        agent, _ = build_scenario("budget", "collaborative", "collaborative")

        message = write_message(
            agent,
            "accept",
            agent.target,
            deal_reached=True,
        )

        self.assertIn("Deal", message)
        for field in ("Engineering", "Marketing", "Operations", "Timeline"):
            self.assertIn(field, message)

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
        accepted = Decision(decision="accept", utility=1, reasoning="The offer works.")

        with (
            patch("app.engine.orchestrator.evaluate_offer", return_value=accepted),
            patch("app.engine.llm_provider.create_provider", return_value=None),
        ):
            result = run_negotiation("job", "collaborative", "collaborative", 3, config)

        acceptance_messages = [
            entry["message"] for entry in result["transcript"]
            if entry["decision"] == "accept"
        ]
        self.assertGreaterEqual(len(acceptance_messages), 2)
        self.assertNotIn("Deal", acceptance_messages[0])
        self.assertIn("salary", acceptance_messages[0])
        self.assertIn("remote days/week", acceptance_messages[0])
        self.assertIn("Deal", acceptance_messages[-1])
        self.assertIn("salary", acceptance_messages[-1])

    def test_api_result_includes_reason_and_consecutive_counters_vary(self):
        with patch("app.engine.llm_provider.create_provider", return_value=None):
            result = run_negotiation("vendor", "collaborative", "collaborative", 12)
        self.assertIn(result["outcome"], ("deal", "breakdown"))
        self.assertTrue(result["outcome_reason"])

        counter_messages = [
            entry["message"] for entry in result["transcript"]
            if entry["decision"] == "counter"
        ]
        for previous, current in zip(counter_messages, counter_messages[1:]):
            self.assertNotEqual(previous, current)


if __name__ == "__main__":
    unittest.main()
