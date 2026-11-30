// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {WeselPool, FundingReceipt, LossReceipt} from "../../contracts/evm/WeselPool.sol";
import {MockUSDC} from "../../contracts/evm/MockUSDC.sol";

contract WeselPoolTest is Test {
    MockUSDC internal usdc;
    WeselPool internal pool;

    uint256 internal constant ATTESTOR_PK = 0xA11CE;
    address internal attestor;
    address internal lp = address(0x11);
    address internal supplier = address(0x22);
    address internal buyer = address(0x33);
    address internal stranger = address(0x44);

    uint256 internal constant FACE = 100_000e6;
    uint256 internal constant ADVANCE = 98_650e6; // A grade, 90 days at 45 bps / 30 days

    function setUp() public {
        attestor = vm.addr(ATTESTOR_PK);
        usdc = new MockUSDC();
        pool = new WeselPool(address(usdc), address(this), attestor);

        usdc.mint(lp, 500_000e6);
        vm.prank(lp);
        usdc.approve(address(pool), type(uint256).max);
        vm.prank(lp);
        pool.deposit(500_000e6);

        usdc.mint(buyer, 1_000_000e6);
        vm.prank(buyer);
        usdc.approve(address(pool), type(uint256).max);
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------
    function _receipt(bytes32 invoiceKey, uint256 face, uint256 advance, uint256 dueAt)
        internal
        view
        returns (FundingReceipt memory)
    {
        return FundingReceipt({
            invoiceKey: invoiceKey,
            buyerKey: keccak256("acme"),
            supplier: supplier,
            faceAmount: face,
            advanceAmount: advance,
            dueAt: dueAt,
            nonce: 1_800_000_000,
            evidenceHash: keccak256("A:TREASURY_PUBLIC")
        });
    }

    function _signFunding(FundingReceipt memory receipt) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTESTOR_PK, pool.fundingDigest(receipt));
        return abi.encodePacked(r, s, v);
    }

    function _signLoss(LossReceipt memory receipt) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTESTOR_PK, pool.lossDigest(receipt));
        return abi.encodePacked(r, s, v);
    }

    function _fundDefault() internal returns (bytes32 key) {
        key = keccak256("inv-001");
        FundingReceipt memory receipt = _receipt(key, FACE, ADVANCE, block.timestamp + 90 days);
        pool.fund(receipt, _signFunding(receipt));
    }

    // ------------------------------------------------------------------
    // Liquidity
    // ------------------------------------------------------------------
    function testDepositMintsSharesAtPar() public view {
        assertEq(pool.balanceOf(lp), 500_000e6);
        assertEq(pool.totalAssets(), 500_000e6);
        assertEq(pool.sharePrice(), 1e18);
    }

    function testFundingKeepsSharePriceFlat() public {
        uint256 before = pool.sharePrice();
        _fundDefault();

        assertEq(usdc.balanceOf(supplier), ADVANCE);
        assertEq(pool.idleLiquidity(), 500_000e6 - ADVANCE);
        assertEq(pool.totalBook(), ADVANCE);
        // Face value is not booked, so signing a receipt cannot inflate the pool.
        assertEq(pool.totalAssets(), 500_000e6);
        assertEq(pool.sharePrice(), before);
    }

    function testWithdrawIsLimitedToIdleLiquidity() public {
        _fundDefault();
        uint256 shares = pool.balanceOf(lp);

        vm.prank(lp);
        vm.expectRevert(WeselPool.InsufficientLiquidity.selector);
        pool.withdraw(shares);

        vm.prank(lp);
        pool.withdraw(100_000e6);
        assertEq(usdc.balanceOf(lp), 100_000e6);
    }

    // ------------------------------------------------------------------
    // Funding guards
    // ------------------------------------------------------------------
    function testCannotFundTheSameInvoiceTwice() public {
        _fundDefault();
        FundingReceipt memory again = _receipt(keccak256("inv-001"), FACE, ADVANCE, block.timestamp + 90 days);
        bytes memory signature = _signFunding(again);

        vm.expectRevert(WeselPool.PositionExists.selector);
        pool.fund(again, signature);
    }

    function testRejectsSignatureFromAnotherKey() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-002"), FACE, ADVANCE, block.timestamp + 90 days);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, pool.fundingDigest(receipt));

        vm.expectRevert(WeselPool.BadSignature.selector);
        pool.fund(receipt, abi.encodePacked(r, s, v));
    }

    function testRejectsTamperedReceipt() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-003"), FACE, ADVANCE, block.timestamp + 90 days);
        bytes memory signature = _signFunding(receipt);
        receipt.advanceAmount = 99_000e6;

        vm.expectRevert(WeselPool.BadSignature.selector);
        pool.fund(receipt, signature);
    }

    function testRejectsAdvanceAboveFace() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-004"), FACE, FACE, block.timestamp + 90 days);
        bytes memory signature = _signFunding(receipt);

        vm.expectRevert(WeselPool.AmountOutOfBounds.selector);
        pool.fund(receipt, signature);
    }

    function testRejectsPastDueInvoice() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-005"), FACE, ADVANCE, block.timestamp - 1);
        bytes memory signature = _signFunding(receipt);

        vm.expectRevert(WeselPool.NotDueYet.selector);
        pool.fund(receipt, signature);
    }

    function testBuyerCapIsEnforced() public {
        pool.setLimits(250_000e6, 250_000e6, 150_000e6);
        _fundDefault();

        FundingReceipt memory second = _receipt(keccak256("inv-006"), FACE, ADVANCE, block.timestamp + 30 days);
        bytes memory signature = _signFunding(second);
        vm.expectRevert(WeselPool.OverBuyerCap.selector);
        pool.fund(second, signature);
    }

    function testPauseOnlyStopsFunding() public {
        pool.setFundingPaused(true);
        FundingReceipt memory receipt = _receipt(keccak256("inv-007"), FACE, ADVANCE, block.timestamp + 90 days);
        bytes memory signature = _signFunding(receipt);

        vm.expectRevert(WeselPool.Paused.selector);
        pool.fund(receipt, signature);

        // LPs can still exit while funding is paused.
        vm.prank(lp);
        pool.withdraw(10_000e6);
    }

    function testAttestorCannotBeZero() public {
        vm.expectRevert(WeselPool.ZeroAddress.selector);
        pool.setAttestor(address(0));
    }

    // ------------------------------------------------------------------
    // Repayment
    // ------------------------------------------------------------------
    function testRepayReturnsFaceAndRealisesTheDiscount() public {
        _fundDefault();
        uint256 before = pool.totalAssets();

        vm.prank(buyer);
        uint256 profit = pool.repay(keccak256("inv-001"), FACE);

        assertEq(profit, FACE - ADVANCE);
        assertEq(pool.totalAssets(), before + (FACE - ADVANCE));
        assertEq(pool.totalBook(), 0);
        assertEq(pool.totalFace(), 0);
        assertEq(pool.buyerExposure(keccak256("acme")), 0);

        (,,, , , uint8 status) = pool.getPosition(keccak256("inv-001"));
        assertEq(status, uint8(WeselPool.Status.Repaid));
    }

    function testRepayRejectsShortPaymentAndReplay() public {
        _fundDefault();

        vm.prank(buyer);
        vm.expectRevert(WeselPool.AmountOutOfBounds.selector);
        pool.repay(keccak256("inv-001"), FACE - 1);

        vm.prank(buyer);
        pool.repay(keccak256("inv-001"), FACE);

        vm.prank(buyer);
        vm.expectRevert(WeselPool.PositionClosed.selector);
        pool.repay(keccak256("inv-001"), FACE);
    }

    function testLatePayerSurplusStaysWithLps() public {
        _fundDefault();
        uint256 before = pool.totalAssets();

        vm.prank(buyer);
        pool.repay(keccak256("inv-001"), FACE + 500e6);

        assertEq(pool.totalAssets(), before + (FACE - ADVANCE) + 500e6);
    }

    // ------------------------------------------------------------------
    // Defaults
    // ------------------------------------------------------------------
    function testWriteOffRequiresGraceAndAttestor() public {
        _fundDefault();
        LossReceipt memory loss = LossReceipt({
            invoiceKey: keccak256("inv-001"),
            lossAmount: ADVANCE,
            nonce: 1_900_000_000
        });
        bytes memory signature = _signLoss(loss);

        vm.expectRevert(WeselPool.LateWriteOff.selector);
        pool.writeOff(loss, signature);

        vm.warp(block.timestamp + 90 days + 7 days + 1);

        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, pool.lossDigest(loss));
        vm.expectRevert(WeselPool.BadSignature.selector);
        pool.writeOff(loss, abi.encodePacked(r, s, v));

        pool.writeOff(loss, signature);
        assertEq(pool.totalBook(), 0);
        assertEq(pool.totalFace(), 0);
        assertEq(pool.buyerExposure(keccak256("acme")), 0);

        // A second write-off of the same invoice is refused.
        vm.expectRevert(WeselPool.PositionClosed.selector);
        pool.writeOff(loss, signature);
    }

    function testWriteOffCannotExceedBookValue() public {
        _fundDefault();
        vm.warp(block.timestamp + 90 days + 7 days + 1);
        LossReceipt memory loss = LossReceipt({
            invoiceKey: keccak256("inv-001"),
            lossAmount: FACE, // pool only ever carried the advance
            nonce: 1_900_000_000
        });
        bytes memory signature = _signLoss(loss);

        vm.expectRevert(WeselPool.AmountOutOfBounds.selector);
        pool.writeOff(loss, signature);
    }

    function testMarkDelinquentIsKeeperOnlyAndTimeBound() public {
        _fundDefault();

        vm.prank(stranger);
        vm.expectRevert(WeselPool.NotKeeper.selector);
        pool.markDelinquent(keccak256("inv-001"));

        pool.setKeeper(stranger, true);
        vm.prank(stranger);
        vm.expectRevert(WeselPool.NotDueYet.selector);
        pool.markDelinquent(keccak256("inv-001"));

        vm.warp(block.timestamp + 90 days + 7 days + 1);
        vm.prank(stranger);
        pool.markDelinquent(keccak256("inv-001"));

        (,,,,, uint8 status) = pool.getPosition(keccak256("inv-001"));
        assertEq(status, uint8(WeselPool.Status.Delinquent));
    }

    // ------------------------------------------------------------------
    // Share token
    // ------------------------------------------------------------------
    function testSharesAreTransferable() public {
        vm.prank(lp);
        pool.transfer(stranger, 1_000e6);
        assertEq(pool.balanceOf(stranger), 1_000e6);
        assertEq(pool.balanceOf(lp), 499_000e6);
    }

    function testApproveAndTransferFrom() public {
        vm.prank(lp);
        pool.approve(stranger, 5_000e6);

        vm.prank(stranger);
        pool.transferFrom(lp, stranger, 2_000e6);
        assertEq(pool.balanceOf(stranger), 2_000e6);
        assertEq(pool.allowance(lp, stranger), 3_000e6);
    }

    function testOnlyOwnerCanChangeLimits() public {
        vm.prank(stranger);
        vm.expectRevert(WeselPool.NotOwner.selector);
        pool.setLimits(1, 1, 1);
    }

    function testDomainSeparatorBindsChainAndContract() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-008"), FACE, ADVANCE, block.timestamp + 90 days);
        bytes32 digestHere = pool.fundingDigest(receipt);

        vm.chainId(84532);
        assertTrue(digestHere != pool.fundingDigest(receipt));
    }
}
