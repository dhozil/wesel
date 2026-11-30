"""Direct-mode tests for the Wesel underwriting contract.

These run the contract in-process (no server) and mock the external world:
public treasury pages, governance pages, delivery evidence, the LLM, and the
Base JSON-RPC receipt used to verify repayment.

Consensus itself is exercised with direct_vm.run_validator(), which replays the
captured validator function against the current mocks. That is how we prove a
validator re-derives the grade instead of trusting the leader.
"""

import json
from datetime import datetime, timedelta, timezone

import pytest

USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e"
POOL = "0x1111111111111111111111111111111111111111"
RPC = "https://sepolia.base.org"
TREASURY_URL = "https://treasury.example/org/acme-dao"
GOVERNANCE_URL = "https://gov.example/org/acme-dao"
DELIVERY_URL = "https://agency.example/work/acme-audit.pdf"

DAY = 86_400
T0 = datetime(2032, 1, 1, tzinfo=timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


@pytest.fixture(autouse=True)
def clock(direct_vm):
    direct_vm.warp(iso(T0))
    return direct_vm


def treasury_body(wallet: str, note: str = "") -> str:
    return (
        "ACME DAO treasury dashboard. Multisig wallet: "
        + wallet
        + ". Stablecoin balance: 4,820,000 USDC across Base and Ethereum. "
        + "Monthly burn 180,000 USDC. Treasury runway 26 months. "
        + "Last rebalance 12 days ago by the treasury council. " + note
    )


TREASURY_TEXT = (
    "ACME DAO treasury dashboard. Multisig wallet 0xWALLET. Stablecoin balance: "
    "4,820,000 USDC across Base and Ethereum. Monthly burn 180,000 USDC. "
    "Runway 26 months. Grants programme pays vendors on the 15th of each month."
)
GOVERNANCE_TEXT = (
    "ACME DAO governance. 41 proposals executed this year, 6 active. Quorum is "
    "reached regularly. The treasury council approved the Q3 vendor budget."
)


def llm_grade(grade: str, confidence: int = 82, rationale: str = "Treasury is live and funded.") -> str:
    return json.dumps(
        {
            "grade": grade,
            "confidence": confidence,
            "signals": {
                "treasury_evidence": 5,
                "governance_health": 4,
                "payment_capacity": 5,
                "counterparty_clarity": 4,
            },
            "flags": ["TREASURY_PUBLIC", "VENDOR_SPEND"],
            "rationale": rationale,
        }
    )


def llm_default(outcome: str, reason: str = "Treasury visible and funded.") -> str:
    return json.dumps(
        {
            "outcome": outcome,
            "confidence": 74,
            "signals": {"treasury_live": True, "funds_visible": True, "governance_active": True},
            "reason": reason,
        }
    )


def mock_sources(direct_vm, wallet: str, treasury: str = TREASURY_TEXT) -> None:
    body = treasury.replace("0xWALLET", wallet)
    direct_vm.mock_web(r"treasury\.example", {"status": 200, "body": body})
    direct_vm.mock_web(r"gov\.example", {"status": 200, "body": GOVERNANCE_TEXT})
    direct_vm.mock_web(r"agency\.example", {"status": 200, "body": "Signed audit delivery report."})
    direct_vm.mock_web(r"sepolia\.base\.org", {"status": 200, "body": "{}", "method": "POST"})


@pytest.fixture
def contract(direct_deploy):
    return direct_deploy("contracts/wesel.py", POOL, RPC, USDC)


def register_buyer(contract, direct_vm, buyer_id: str, wallet: str, treasury_url: str = TREASURY_URL):
    contract.register_buyer(
        buyer_id,
        "Acme DAO",
        treasury_url,
        GOVERNANCE_URL,
        "base",
        wallet,
    )


def active_buyer(contract, direct_vm, owner_addr, wallet_addr, buyer_id: str = "acme"):
    direct_vm.sender = owner_addr
    register_buyer(contract, direct_vm, buyer_id, wallet_addr.as_hex)
    direct_vm.sender = wallet_addr
    contract.confirm_buyer(buyer_id)
    direct_vm.sender = owner_addr


def open_invoice(contract, supplier_addr, direct_vm, invoice_id: str = "inv-001", amount: int = 12_000_000_000):
    direct_vm.sender = supplier_addr
    contract.create_invoice(
        invoice_id,
        "acme",
        amount,
        90,
        "Q3 security audit for the ACME vault contracts, milestone 2 of 3.",
        "https://agency.example/po/acme-q3.pdf",
        DELIVERY_URL,
    )


def underwrite(contract, direct_vm, supplier_addr, grade: str = "A", invoice_id: str = "inv-001"):
    wallet = contract.get_buyer("acme")["wallet"]
    mock_sources(direct_vm, wallet)
    direct_vm.mock_llm(r"WESEL UNDERWRITING DESK", llm_grade(grade))
    direct_vm.sender = supplier_addr
    contract.underwrite(invoice_id)


def fund(contract, direct_vm, relayer_addr, invoice_id: str = "inv-001"):
    invoice = contract.get_invoice(invoice_id)
    advance = int(invoice["advance_amount"])
    direct_vm.clear_mocks()
    direct_vm.mock_web(
        r"sepolia\.base\.org",
        {
            "status": 200,
            "body": transfer_body(POOL, invoice["supplier"], advance),
            "method": "POST",
        },
    )
    direct_vm.sender = relayer_addr
    contract.record_funding(invoice_id, "0x" + "ab" * 32)


def transfer_body(from_addr: str, to_addr: str, amount: int, success: bool = True, usdc: str = USDC) -> str:
    topic_to = "0x" + "0" * 24 + to_addr[2:].lower()
    topic_from = "0x" + "0" * 24 + from_addr[2:].lower()
    data = "0x" + amount.to_bytes(32, "big").hex()
    return json.dumps(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "result": {
                "status": "0x1" if success else "0x0",
                "logs": [
                    {
                        "address": usdc,
                        "topics": [
                            "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
                            topic_from,
                            topic_to,
                        ],
                        "data": data,
                    }
                ],
            },
        }
    )


def receipt_body(to_pool: str, amount: int, usdc: str = USDC, success: bool = True) -> str:
    return transfer_body("0x" + "beef" * 10, to_pool, amount, success, usdc)


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------
def test_deploy_defaults(contract):
    cfg = contract.get_config()
    assert cfg["pool"] == POOL
    assert cfg["usdc"] == USDC
    assert cfg["paused"] is False
    assert cfg["base_discount_bps"]["A"] == 45
    assert cfg["min_tenor_days"] == 7
    assert cfg["max_discount_bps"] == 1800


def test_buyer_starts_pending_until_wallet_confirms(contract, direct_vm, direct_owner, direct_bob):
    direct_vm.sender = direct_owner
    register_buyer(contract, direct_vm, "acme", direct_bob.as_hex)
    buyer = contract.get_buyer("acme")
    assert buyer["status"] == "PENDING"
    assert buyer["verified"] is False

    with direct_vm.expect_revert("only the listed buyer wallet can confirm"):
        contract.confirm_buyer("acme")

    direct_vm.sender = direct_bob
    contract.confirm_buyer("acme")
    buyer = contract.get_buyer("acme")
    assert buyer["status"] == "ACTIVE"
    assert buyer["verified"] is True
    assert buyer["limit"] == 75_000_000_000  # seeded grade C


def test_registration_rejects_private_hosts(contract, direct_vm, direct_owner, direct_bob):
    direct_vm.sender = direct_owner
    with direct_vm.expect_revert("must be a public host"):
        contract.register_buyer(
            "evil",
            "Evil Corp",
            "https://127.0.0.1/treasury",
            "",
            "base",
            direct_bob.as_hex,
        )


def test_only_buyer_wallet_updates_evidence(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    direct_vm.sender = direct_alice
    with direct_vm.expect_revert("buyer wallet or owner only"):
        contract.update_buyer_evidence("acme", "https://treasury.example/fake", "")

    direct_vm.sender = direct_bob
    contract.update_buyer_evidence("acme", "https://treasury.example/org/acme-dao-v2", "")
    assert contract.get_buyer("acme")["treasury_url"].endswith("acme-dao-v2")


# ---------------------------------------------------------------------------
# Invoice creation
# ---------------------------------------------------------------------------
def test_invoice_requires_active_buyer(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    direct_vm.sender = direct_owner
    register_buyer(contract, direct_vm, "acme", direct_bob.as_hex)
    direct_vm.sender = direct_alice
    with direct_vm.expect_revert("buyer is not active"):
        open_invoice(contract, direct_alice, direct_vm)


def test_invoice_bounds_and_duplicates(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    with direct_vm.expect_revert("amount outside the invoice bounds"):
        direct_vm.sender = direct_alice
        contract.create_invoice("inv-small", "acme", 1_000, 30, "Too small to be a real invoice.", "", "")

    open_invoice(contract, direct_alice, direct_vm)
    with direct_vm.expect_revert("duplicate invoice fingerprint"):
        open_invoice(contract, direct_alice, direct_vm, invoice_id="inv-002")


def test_buyer_cannot_finance_its_own_invoice(contract, direct_vm, direct_owner, direct_bob):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("cannot finance its own invoice"):
        contract.create_invoice(
            "inv-self",
            "acme",
            12_000_000_000,
            30,
            "Self dealing invoice for the same wallet.",
            "",
            "",
        )


# ---------------------------------------------------------------------------
# Underwriting
# ---------------------------------------------------------------------------
def test_underwrite_prices_from_the_grade(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")

    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "APPROVED"
    assert inv["grade"] == "A"
    assert inv["discount_bps"] == 135  # 45 bps per 30 days x 90 days
    assert inv["advance_bps"] == 9_865
    assert inv["advance_amount"] == 12_000_000_000 * 9_865 // 10_000
    assert "TREASURY_PUBLIC" in inv["risk_flags"]


def test_wallet_missing_caps_the_grade(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    mock_sources(direct_vm, "", treasury=TREASURY_TEXT.replace("0xWALLET", "0x0000000000000000000000000000000000000000"))
    direct_vm.mock_llm(r"WESEL UNDERWRITING DESK", llm_grade("A"))
    direct_vm.sender = direct_alice
    contract.underwrite("inv-001")

    inv = contract.get_invoice("inv-001")
    assert inv["wallet_listed"] is False
    assert inv["grade"] == "C"
    assert "wallet-not-on-treasury-page" in inv["risk_flags"]


def test_grade_d_is_declined_without_a_price(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "D")

    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "DECLINED"
    assert inv["advance_amount"] == 0
    assert inv["discount_bps"] == 0


def test_validator_recomputes_the_same_grade(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "B")
    assert direct_vm.run_validator() is True


def test_validator_rejects_a_different_grade(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")

    direct_vm.clear_mocks()
    mock_sources(direct_vm, contract.get_buyer("acme")["wallet"])
    direct_vm.mock_llm(r"WESEL UNDERWRITING DESK", llm_grade("C"))
    assert direct_vm.run_validator() is False


def test_underwriting_is_capped_after_three_attempts(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    # Grade D twice, then resubmit twice; the third attempt has no budget left.
    underwrite(contract, direct_vm, direct_alice, "D")
    direct_vm.sender = direct_alice
    contract.resubmit_invoice("inv-001", "", "Better evidence attached.")
    underwrite(contract, direct_vm, direct_alice, "D")
    direct_vm.sender = direct_alice
    contract.resubmit_invoice("inv-001", "", "Third attempt please.")
    underwrite(contract, direct_vm, direct_alice, "D")
    with direct_vm.expect_revert("underwriting attempts exhausted"):
        direct_vm.sender = direct_alice
        contract.underwrite("inv-001")


def test_resubmit_is_supplier_only(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "D")
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("supplier only"):
        contract.resubmit_invoice("inv-001", "", "Let me in.")

def test_underwrite_is_supplier_only(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("supplier only"):
        contract.underwrite("inv-001")


def test_underwrite_records_the_evidence_set(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    inv = contract.get_invoice("inv-001")
    assert inv["evidence_hash"].startswith("0x")
    assert len(inv["evidence_hash"]) == 66
    assert "treasury=" + TREASURY_URL in inv["evidence_urls"]
    assert "agency.example" in inv["evidence_urls"]


# ---------------------------------------------------------------------------
# Funding and repayment
# ---------------------------------------------------------------------------
def test_funding_sets_due_date_and_exposure(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    fund(contract, direct_vm, direct_owner)

    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "FUNDED"
    assert inv["due_at"] == int(T0.timestamp()) + 90 * DAY
    buyer = contract.get_buyer("acme")
    assert buyer["outstanding"] == 12_000_000_000
    supplier = contract.get_supplier(direct_alice.as_hex)
    assert supplier["funded"] == 1
    assert supplier["open_face"] == 12_000_000_000


def test_funding_requires_relayer(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("relayer only"):
        contract.record_funding("inv-001", "0x" + "cd" * 32)

def test_funding_verifies_the_pool_transfer(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "FUNDED"
    assert inv["funding_tx"] == "0x" + "ab" * 32
    assert contract.get_buyer("acme")["outstanding"] == 12_000_000_000


def test_funding_rejects_a_short_transfer(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    inv = contract.get_invoice("inv-001")
    direct_vm.clear_mocks()
    body = transfer_body(POOL, inv["supplier"], int(inv["advance_amount"]) - 1)
    direct_vm.mock_web(r"sepolia\.base\.org", {"status": 200, "body": body, "method": "POST"})
    direct_vm.sender = direct_owner
    with direct_vm.expect_revert("below the advance"):
        contract.record_funding("inv-001", "0x" + "ac" * 32)


def test_funding_rejects_a_failed_transfer(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    inv = contract.get_invoice("inv-001")
    direct_vm.clear_mocks()
    body = transfer_body(POOL, inv["supplier"], int(inv["advance_amount"]), success=False)
    direct_vm.mock_web(r"sepolia\.base\.org", {"status": 200, "body": body, "method": "POST"})
    direct_vm.sender = direct_owner
    with direct_vm.expect_revert("funding transaction failed"):
        contract.record_funding("inv-001", "0x" + "ad" * 32)


def test_repayment_verifies_the_onchain_transfer(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    fund(contract, direct_vm, direct_owner)

    direct_vm.clear_mocks()
    direct_vm.mock_web(
        r"sepolia\.base\.org",
        {"status": 200, "body": receipt_body(POOL, 12_000_000_000), "method": "POST"},
    )
    direct_vm.sender = direct_bob
    contract.record_repayment("inv-001", "0x" + "ee" * 32)

    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "REPAID"
    assert inv["repaid_amount"] == 12_000_000_000
    assert inv["repayment_source"] == "RPC"
    buyer = contract.get_buyer("acme")
    assert buyer["outstanding"] == 0
    assert buyer["repaid"] == 1


def test_repayment_rejects_a_failed_transaction_even_for_the_owner(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    direct_vm.clear_mocks()
    direct_vm.mock_web(
        r"sepolia\.base\.org",
        {"status": 200, "body": transfer_body("0x" + "beef" * 10, POOL, 12_000_000_000, success=False), "method": "POST"},
    )
    direct_vm.sender = direct_owner
    with direct_vm.expect_revert("repayment transaction failed"):
        contract.record_repayment("inv-001", "0x" + "f0" * 32)


def test_manual_repayment_is_owner_only_and_stamped(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("owner only"):
        contract.record_repayment_manual("inv-001", "0x" + "ab" * 32, "rpc down")
    direct_vm.sender = direct_owner
    contract.record_repayment_manual("inv-001", "0x" + "ab" * 32, "rpc down")
    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "REPAID"
    assert inv["repayment_source"] == "MANUAL"
    assert inv["rationale"] == "rpc down"


def test_repayment_rejects_short_payments(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    fund(contract, direct_vm, direct_owner)

    direct_vm.clear_mocks()
    direct_vm.mock_web(
        r"sepolia\.base\.org",
        {"status": 200, "body": receipt_body(POOL, 5_000_000_000), "method": "POST"},
    )
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("below the face value"):
        contract.record_repayment("inv-001", "0x" + "ef" * 32)


def test_repayment_ignores_transfers_to_other_addresses(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    fund(contract, direct_vm, direct_owner)

    direct_vm.clear_mocks()
    direct_vm.mock_web(
        r"sepolia\.base\.org",
        {
            "status": 200,
            "body": receipt_body("0x2222222222222222222222222222222222222222", 12_000_000_000),
            "method": "POST",
        },
    )
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("below the face value"):
        contract.record_repayment("inv-001", "0x" + "aa" * 32)


# ---------------------------------------------------------------------------
# Default adjudication
# ---------------------------------------------------------------------------
def funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "A")
    fund(contract, direct_vm, direct_owner)


def test_default_cannot_be_adjudicated_before_grace(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    with direct_vm.expect_revert("grace period has not elapsed"):
        contract.adjudicate_default("inv-001")


def test_default_writes_off_and_emits_loss_receipt(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    direct_vm.warp(iso(T0 + timedelta(days=90 + 8)))

    direct_vm.clear_mocks()
    mock_sources(
        direct_vm,
        contract.get_buyer("acme")["wallet"],
        treasury="ACME DAO treasury dashboard. Balance 0 USDC. " * 3,
    )
    direct_vm.mock_llm(r"WESEL COLLECTIONS DESK", llm_default("DEFAULT"))

    advance = contract.get_invoice("inv-001")["advance_amount"]
    assert advance < 12_000_000_000

    contract.adjudicate_default("inv-001")
    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "DEFAULTED"
    assert inv["write_off_amount"] == advance
    assert inv["default_outcome"] == "DEFAULT"

    buyer = contract.get_buyer("acme")
    assert buyer["defaults"] == 1
    assert buyer["grade"] == "D"
    assert buyer["outstanding"] == 0

    receipt = contract.settlement_receipt("inv-001")
    assert receipt["kind"] == "LOSS"
    assert receipt["loss_amount"] == advance
    assert receipt["face_amount"] == 12_000_000_000


def test_default_can_be_kept_open(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    direct_vm.warp(iso(T0 + timedelta(days=90 + 8)))

    direct_vm.clear_mocks()
    mock_sources(direct_vm, contract.get_buyer("acme")["wallet"])
    direct_vm.mock_llm(r"WESEL COLLECTIONS DESK", llm_default("RECOVERABLE"))

    contract.adjudicate_default("inv-001")
    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "LATE"
    assert inv["write_off_amount"] == 0
    buyer = contract.get_buyer("acme")
    assert buyer["late"] == 1
    with direct_vm.expect_revert("no settlement receipt"):
        contract.settlement_receipt("inv-001")


def test_default_review_cooldown(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    direct_vm.warp(iso(T0 + timedelta(days=90 + 8)))
    direct_vm.clear_mocks()
    mock_sources(direct_vm, contract.get_buyer("acme")["wallet"])
    direct_vm.mock_llm(r"WESEL COLLECTIONS DESK", llm_default("RECOVERABLE"))
    contract.adjudicate_default("inv-001")
    with direct_vm.expect_revert("cooldown"):
        contract.adjudicate_default("inv-001")

def test_default_is_bounded_after_the_workout_window(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    funded_invoice(contract, direct_vm, direct_owner, direct_bob, direct_alice)
    direct_vm.warp(iso(T0 + timedelta(days=90 + 7 + 180)))
    contract.adjudicate_default("inv-001")

    inv = contract.get_invoice("inv-001")
    assert inv["status"] == "DEFAULTED"
    assert inv["default_outcome"] == "DEFAULT"
    assert "workout window" in inv["default_reason"]
    assert contract.get_buyer("acme")["defaults"] == 1
    assert contract.get_buyer("acme")["outstanding"] == 0


# ---------------------------------------------------------------------------
# Controls and views
# ---------------------------------------------------------------------------
def test_pause_blocks_writes(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    direct_vm.sender = direct_owner
    contract.pause(True)
    with direct_vm.expect_revert("protocol is paused"):
        register_buyer(contract, direct_vm, "acme", direct_bob.as_hex)


def test_config_is_owner_only(contract, direct_vm, direct_alice):
    direct_vm.sender = direct_alice
    with direct_vm.expect_revert("owner only"):
        contract.set_config("grace_days", 9)


def test_preview_quote_matches_underwriting(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    quote = contract.preview_quote("B", 60)
    assert quote["discount_bps"] == 180
    assert quote["limit"] == 250_000_000_000

    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    underwrite(contract, direct_vm, direct_alice, "B")
    inv = contract.get_invoice("inv-001")
    assert inv["discount_bps"] == 270  # 90-day tenor


def test_receipt_is_withheld_until_approved(contract, direct_vm, direct_owner, direct_bob, direct_alice):
    active_buyer(contract, direct_vm, direct_owner, direct_bob)
    open_invoice(contract, direct_alice, direct_vm)
    with direct_vm.expect_revert("no settlement receipt"):
        contract.settlement_receipt("inv-001")

    underwrite(contract, direct_vm, direct_alice, "C")
    receipt = contract.settlement_receipt("inv-001")
    assert receipt["kind"] == "FUND"
    assert receipt["face_amount"] == 12_000_000_000
    assert receipt["advance_amount"] < receipt["face_amount"]
