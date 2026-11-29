"""Comprehensive Milestone 2 tests for OrchestratorAgent & AgentReasoningEngine."""

import json
import unittest

from fastapi.testclient import TestClient

from app.llm_client import LLMError, ScriptedClient
from app.main import app
from app.models import NegotiationConfig, NegotiationContext, Terms
from app.orchestrator import OrchestratorAgent, run_negotiation
from app.reasoning import AgentReasoningEngine
from app.scenarios import build_configured_agents, build_frontend_config, build_scenario


def _llm_reply(
    decision: str,
    offer: dict | None,
    reasoning: str = "Contextual move based on history.",
    message: str = "Here is my response.",
    tone: str = "warm",
) -> str:
    return json.dumps(
        {
            "reasoning": reasoning,
            "decision": decision,
            "message": message,
            "offer": offer,
            "tone": tone,
        }
    )


class OrchestratorAgentTests(unittest.TestCase):
    def test_turn_order_starts_at_opener_and_cycles_multi_party(self):
        config = build_frontend_config("job", "collaborative", "collaborative", 6)
        agents = build_configured_agents(config)
        orch = OrchestratorAgent(
            scenario="job",
            agents=agents,
            opener_id=config.opener_id,
            max_rounds=config.rounds_limit,
            deadlock_after_stalled_rounds=config.deadlock_after_stalled_rounds,
            issues=config.issues,
            constraint=config.constraint,
            provider="offline",
        )

        # Opener in job template is 'recruiter', followed by 'manager', then 'candidate'.
        state0 = orch.get_state()
        self.assertEqual(state0.status, "initialized")
        self.assertEqual(state0.round_number, 0)
        self.assertEqual(state0.turn_order, ["recruiter", "manager", "candidate"])
        self.assertEqual(state0.current_speaker_id, "recruiter")

        open_entry = orch.open_negotiation()
        self.assertEqual(open_entry["speaker_id"], "recruiter")
        self.assertEqual(open_entry["round"], 0)
        self.assertEqual(open_entry["decision"], "open")

        state1 = orch.get_state()
        self.assertEqual(state1.status, "running")
        self.assertEqual(state1.round_number, 1)
        self.assertEqual(state1.turn_count, 1)
        self.assertEqual(state1.offer_by, "recruiter")
        self.assertEqual(state1.approvals, ["recruiter"])
        self.assertEqual(state1.current_speaker_id, "manager")

        round1_entries = orch.step_round()
        self.assertGreaterEqual(len(round1_entries), 1)
        self.assertTrue(all(e["round"] == 1 for e in round1_entries))

        final_result = orch.run()
        self.assertIn(final_result["outcome"], ("deal", "breakdown", "deadlock"))
        self.assertGreaterEqual(final_result["rounds"], 1)

    def test_history_passed_to_agents_excludes_private_reasoning(self):
        client = ScriptedClient(
            [
                _llm_reply(
                    "counter",
                    {"price": 1200000, "delivery": 30, "warranty": 6, "payment": 15},
                    reasoning="SECRET_SUPPLIER_LIMIT_900K",
                    message="Supplier opens at ₹12,00,000.",
                    tone="firm",
                ),
                _llm_reply(
                    "counter",
                    {"price": 1000000, "delivery": 25, "warranty": 12, "payment": 45},
                    reasoning="SECRET_BUYER_LIMIT_1150K",
                    message="Buyer counters at ₹10,00,000.",
                    tone="warm",
                ),
                _llm_reply(
                    "accept",
                    None,
                    reasoning="Deal works well above my walk-away.",
                    message="Supplier accepts ₹10,00,000.",
                    tone="warm",
                ),
            ]
        )

        result = run_negotiation("vendor", "aggressive", "collaborative", max_rounds=6, client=client)
        self.assertEqual(result["outcome"], "deal")
        self.assertEqual(result["final_terms"]["price"], 1000000)
        self.assertEqual(len(client.calls), 3)

        # Turn 2 (Buyer) sees Supplier's public message but NEVER Supplier's private reasoning.
        _, buyer_user_prompt = client.calls[1]
        self.assertIn("Supplier opens at", buyer_user_prompt)
        self.assertNotIn("SECRET_SUPPLIER_LIMIT_900K", buyer_user_prompt)

        # Turn 3 (Supplier) sees full conversation history (both Supplier opening and Buyer counter).
        _, supplier_r2_user_prompt = client.calls[2]
        self.assertIn("Supplier opens at", supplier_r2_user_prompt)
        self.assertIn("Buyer counters at", supplier_r2_user_prompt)
        self.assertNotIn("SECRET_BUYER_LIMIT_1150K", supplier_r2_user_prompt)


class ReasoningEngineTests(unittest.TestCase):
    def test_prompt_receives_persona_goals_constraints_and_history(self):
        _, buyer = build_scenario("vendor", "aggressive", "collaborative")
        client = ScriptedClient(
            [
                _llm_reply(
                    "counter",
                    {"price": 1020000, "delivery": 24, "warranty": 12, "payment": 45},
                    reasoning="Splitting toward middle on price and delivery.",
                    message="We can do ₹10,20,000 with 24-day delivery.",
                )
            ]
        )
        engine = AgentReasoningEngine(client=client)
        context = NegotiationContext(
            scenario="vendor",
            round_number=1,
            max_rounds=10,
            current_offer=Terms(price=1200000, delivery_days=30, warranty_months=6, payment_days=15),
            offer_by="supplier",
            previous_offer=None,
            conversation_history=[
                {
                    "round": 0,
                    "speaker": "Supplier",
                    "speaker_id": "supplier",
                    "decision": "open",
                    "utility": 1.0,
                    "message": "Opening at 12L.",
                    "offer": {"price": 1200000, "delivery_days": 30, "warranty_months": 6, "payment_days": 15},
                }
            ],
        )

        res = engine.reason_turn(agent=buyer, context=context)
        self.assertEqual(res.source, "llm")
        self.assertEqual(res.decision, "counter")
        self.assertEqual(res.offer.price, 1020000)

        sys_prompt, user_prompt = client.calls[0]
        self.assertIn("Buyer", sys_prompt)
        self.assertIn("collaborative", sys_prompt)
        self.assertIn("Target Price", sys_prompt)
        self.assertIn("Walk-away limit", sys_prompt)
        self.assertIn("Opening at 12L.", user_prompt)

    def test_guardrails_clamp_llm_offer_and_enforce_budget_sum_constraint(self):
        config = build_frontend_config("budget", "aggressive", "collaborative", 10)
        agents = build_configured_agents(config)
        mkt_head = next(a for a in agents if a.id == "mkt")

        # LLM proposes invalid ops (doesn't sum to 50) and out-of-limit eng=33 (mkt walk_away for eng is 30).
        client = ScriptedClient(
            [
                _llm_reply(
                    "counter",
                    {"eng": 33, "mkt": 15, "ops": 99, "timeline": 12},
                    reasoning="Testing guardrails.",
                    message="Adjusted budget.",
                )
            ]
        )
        engine = AgentReasoningEngine(client=client)
        context = NegotiationContext(
            scenario="budget",
            round_number=1,
            max_rounds=10,
            current_offer=Terms(eng=28, mkt=14, ops=8, timeline=9),
            offer_by="eng",
            previous_offer=None,
            conversation_history=[],
        )

        res = engine.reason_turn(
            agent=mkt_head,
            context=context,
            issues=config.issues,
            constraint=config.constraint,
        )
        self.assertEqual(res.decision, "counter")
        self.assertIsNotNone(res.offer)
        # Sum constraint must hold strictly: eng + mkt + ops == 50.
        self.assertEqual(res.offer.eng + res.offer.mkt + res.offer.ops, 50)
        self.assertLessEqual(res.offer.eng, mkt_head.batna.eng)
        self.assertGreaterEqual(res.offer.ops, 5)
        self.assertLessEqual(res.offer.ops, 28)
        self.assertGreaterEqual(res.offer.timeline, 3)
        self.assertLessEqual(res.offer.timeline, 9)

    def test_guardrails_block_unsafe_accept_below_batna(self):
        _, buyer = build_scenario("vendor", "aggressive", "collaborative")
        # Table offer has price 12.5L which is worse than buyer's BATNA (11.5L).
        client = ScriptedClient(
            [
                _llm_reply(
                    "accept",
                    None,
                    reasoning="Model mistakenly tried to accept above walk-away.",
                    message="Sure, I accept.",
                )
            ]
        )
        engine = AgentReasoningEngine(client=client)
        context = NegotiationContext(
            scenario="vendor",
            round_number=1,
            max_rounds=10,
            current_offer=Terms(price=1250000, delivery_days=35, warranty_months=6, payment_days=15),
            offer_by="supplier",
            previous_offer=None,
            conversation_history=[],
        )

        res = engine.reason_turn(agent=buyer, context=context)
        self.assertEqual(res.decision, "counter")
        self.assertIsNotNone(res.offer)
        self.assertLessEqual(res.offer.price, buyer.batna.price)

    def test_llm_error_gracefully_falls_back(self):
        _, buyer = build_scenario("vendor", "aggressive", "collaborative")
        client = ScriptedClient([LLMError("HTTP 503 overloaded")])
        result = run_negotiation("vendor", "aggressive", "collaborative", max_rounds=6, client=client)
        self.assertEqual(result["outcome"], "deal")
        self.assertGreater(result["rounds"], 0)
        self.assertTrue(all(entry["message"] for entry in result["transcript"]))


class EndToEndThreeScenariosTests(unittest.TestCase):
    def test_end_to_end_ai_vs_ai_all_three_scenarios_with_llm_client(self):
        scenario_scripts = {
            "vendor": [
                _llm_reply("open", {"price": 1200000, "delivery": 30, "warranty": 6, "payment": 15}),
                _llm_reply("counter", {"price": 1020000, "delivery": 22, "warranty": 12, "payment": 45}),
                _llm_reply("accept", None, message="Agreed on those terms."),
            ],
            "job": [
                _llm_reply("open", {"salary": 14, "bonus": 0, "start": 3, "remote": 2}),
                _llm_reply("counter", {"salary": 18.5, "bonus": 1.5, "start": 4, "remote": 3}),
                _llm_reply("accept", None, message="Candidate accepts."),
                _llm_reply("accept", None, message="Recruiter confirms."),
            ],
            "budget": [
                _llm_reply("open", {"eng": 28, "mkt": 14, "ops": 8, "timeline": 9}),
                _llm_reply("counter", {"eng": 20, "mkt": 18, "ops": 12, "timeline": 6}),
                _llm_reply("accept", None, message="Ops accepts."),
                _llm_reply("accept", None, message="Eng accepts."),
            ],
        }

        for scenario, replies in scenario_scripts.items():
            with self.subTest(scenario=scenario):
                result = run_negotiation(
                    scenario,
                    "aggressive",
                    "collaborative",
                    max_rounds=8,
                    client=ScriptedClient(replies),
                )
                self.assertEqual(result["outcome"], "deal")
                self.assertIsNotNone(result["final_terms"])
                self.assertGreater(len(result["transcript"]), 1)

    def test_fastapi_endpoints_all_three_scenarios(self):
        client = TestClient(app)
        health = client.get("/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json()["status"], "healthy")

        for scenario in ("vendor", "job", "budget"):
            with self.subTest(scenario=scenario):
                resp = client.post(
                    "/negotiate/run",
                    json={
                        "scenario": scenario,
                        "opener_personality": "aggressive",
                        "responder_personality": "collaborative",
                        "max_rounds": 12,
                        "provider": "offline",
                    },
                )
                self.assertEqual(resp.status_code, 200)
                data = resp.json()
                self.assertEqual(data["scenario"], scenario)
                self.assertIn(data["outcome"], ("deal", "breakdown", "deadlock"))
                self.assertGreater(len(data["transcript"]), 1)


if __name__ == "__main__":
    unittest.main()
