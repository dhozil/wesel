// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {WeselPool, FundingReceipt, LossReceipt, BuyerAcceptance} from "../../contracts/evm/WeselPool.sol";
import {MockUSDC} from "../../contracts/evm/MockUSDC.sol";
import {BuyerSmartWallet} from "../../contracts/evm/BuyerSmartWallet.sol";

/// @dev Contract wallet that answers EIP-1271 only for digests its owners
/// approved. Mirrors a Safe-style threshold wallet: the wallet itself decides.
contract SmartWalletBuyer {
    bytes4 internal constant MAGIC = 0x1626ba7e;
    address public immutable owner;
    mapping(bytes32 => bool) public approved;

    constructor(address owner_) {
        owner = owner_;
    }

    function approve(bytes32 digest) external {
        approved[digest] = true;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        // OpenZeppelin's ECDSA check, so a threshold wallet can be driven by an
        // owner key exactly as in production.
        if (signature.length != 65) return approved[hash] ? MAGIC : bytes4(0xffffffff);
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        if (v < 27) v += 27;
        if (uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0) {
            return bytes4(0xffffffff);
        }
        address signer = ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", hash)), v, r, s);
        return signer != address(0) && signer == owner ? MAGIC : bytes4(0xffffffff);
    }
}

/// @dev Contract wallet that always returns the magic value. Proves that the
/// pool's own envelope binding, not the wallet's honesty, stops cross-invoice
/// and cross-pool replay.
contract PermissiveBuyer {
    function isValidSignature(bytes32, bytes memory) external pure returns (bytes4) {
        return 0x1626ba7e;
    }
}

contract WeselPoolTest is Test {
    MockUSDC internal usdc;
    WeselPool internal pool;

    uint256 internal constant ATTESTOR_PK = 0xA11CE;
    uint256 internal constant BUYER_PK = 0xB0B;
    uint256 internal constant ATTACKER_PK = 0xBAD;
    address internal attestor;
    address internal lp = address(0x11);
    address internal supplier = address(0x22);
    address internal buyer;
    address internal stranger = address(0x44);

    uint256 internal constant FACE = 100_000e6;
    uint256 internal constant ADVANCE = 98_650e6; // A grade, 90 days at 45 bps / 30 days

    function setUp() public {
        attestor = vm.addr(ATTESTOR_PK);
        buyer = vm.addr(BUYER_PK);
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
    function _acceptance(bytes32 invoiceKey, uint256 face, uint256 advance, uint256 dueAt)
        internal
        view
        returns (BuyerAcceptance memory)
    {
        return BuyerAcceptance({
            invoiceKey: invoiceKey,
            buyerKey: keccak256("acme"),
            buyer: buyer,
            supplier: supplier,
            faceAmount: face,
            advanceAmount: advance,
            dueAt: dueAt,
            acceptanceHash: keccak256(abi.encodePacked("wesel.accept.v1", invoiceKey)),
            notAfter: 0 // EOA buyers sign directly; no witness deadline.
        });
    }

    function _receipt(bytes32 invoiceKey, uint256 face, uint256 advance, uint256 dueAt)
        internal
        view
        returns (FundingReceipt memory)
    {
        BuyerAcceptance memory acceptance = _acceptance(invoiceKey, face, advance, dueAt);
        return FundingReceipt({
            invoiceKey: invoiceKey,
            buyerKey: keccak256("acme"),
            buyer: buyer,
            supplier: supplier,
            faceAmount: face,
            advanceAmount: advance,
            dueAt: dueAt,
            nonce: 1_800_000_000,
            evidenceHash: keccak256("A:TREASURY_PUBLIC"),
            acceptanceHash: acceptance.acceptanceHash
        });
    }

    function _signFunding(FundingReceipt memory receipt) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTESTOR_PK, pool.fundingDigest(receipt));
        return abi.encodePacked(r, s, v);
    }

    function _signBuyer(BuyerAcceptance memory acceptance) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(BUYER_PK, pool.buyerAcceptanceDigest(acceptance));
        return abi.encodePacked(r, s, v);
    }

    function _fund(FundingReceipt memory receipt) internal {
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        pool.fund(receipt, acceptance, _signBuyer(acceptance), _signFunding(receipt));
    }

    // Precompute both signatures before expectRevert so the cheatcode applies
    // to the actual fund call, not to a digest staticcall.
    function _expectFundRevert(FundingReceipt memory receipt, bytes4 selector) internal {
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        bytes memory buyerSignature = _signBuyer(acceptance);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.expectRevert(selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
    }

    function _signLoss(LossReceipt memory receipt) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTESTOR_PK, pool.lossDigest(receipt));
        return abi.encodePacked(r, s, v);
    }

    function _fundDefault() internal returns (bytes32 key) {
        key = keccak256("inv-001");
        FundingReceipt memory receipt = _receipt(key, FACE, ADVANCE, block.timestamp + 90 days);
        _fund(receipt);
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

        _expectFundRevert(again, WeselPool.PositionExists.selector);
    }

    function testRejectsSignatureFromAnotherKey() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-002"), FACE, ADVANCE, block.timestamp + 90 days);
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTACKER_PK, pool.fundingDigest(receipt));
        bytes memory buyerSignature = _signBuyer(acceptance);

        vm.expectRevert(WeselPool.BadSignature.selector);
        pool.fund(receipt, acceptance, buyerSignature, abi.encodePacked(r, s, v));
    }

    function testRejectsTamperedReceipt() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-003"), FACE, ADVANCE, block.timestamp + 90 days);
        bytes memory attestorSignature = _signFunding(receipt);
        receipt.advanceAmount = 99_000e6;
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        bytes memory buyerSignature = _signBuyer(acceptance);

        vm.expectRevert(WeselPool.BadSignature.selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
    }

    function testRejectsAdvanceAboveFace() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-004"), FACE, FACE, block.timestamp + 90 days);

        _expectFundRevert(receipt, WeselPool.AmountOutOfBounds.selector);
    }

    function testRejectsPastDueInvoice() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-005"), FACE, ADVANCE, block.timestamp - 1);

        _expectFundRevert(receipt, WeselPool.NotDueYet.selector);
    }

    function testBuyerCapIsEnforced() public {
        pool.setLimits(250_000e6, 250_000e6, 150_000e6);
        _fundDefault();

        FundingReceipt memory second = _receipt(keccak256("inv-006"), FACE, ADVANCE, block.timestamp + 30 days);
        _expectFundRevert(second, WeselPool.OverBuyerCap.selector);
    }

    function testPauseOnlyStopsFunding() public {
        pool.setFundingPaused(true);
        FundingReceipt memory receipt = _receipt(keccak256("inv-007"), FACE, ADVANCE, block.timestamp + 90 days);

        _expectFundRevert(receipt, WeselPool.Paused.selector);

        // LPs can still exit while funding is paused.
        vm.prank(lp);
        pool.withdraw(10_000e6);
    }

    function testRejectsFundingWithoutBuyerAcceptance() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-009"), FACE, ADVANCE, block.timestamp + 90 days);
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        receipt.acceptanceHash = bytes32(0);
        acceptance.acceptanceHash = bytes32(0);
        bytes memory buyerSignature = _signBuyer(acceptance);
        bytes memory attestorSignature = _signFunding(receipt);

        vm.expectRevert(WeselPool.BuyerNotAccepted.selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
    }

    function testRejectsBuyerSignatureFromAnotherKey() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-010"), FACE, ADVANCE, block.timestamp + 90 days);
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTACKER_PK, pool.buyerAcceptanceDigest(acceptance));
        bytes memory attestorSignature = _signFunding(receipt);

        vm.expectRevert(WeselPool.BadBuyerSignature.selector);
        pool.fund(receipt, acceptance, abi.encodePacked(r, s, v), attestorSignature);
    }

    function testRejectsAcceptanceForDifferentTerms() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-011"), FACE, ADVANCE, block.timestamp + 90 days);
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt + 1 days
        );
        bytes memory buyerSignature = _signBuyer(acceptance);
        bytes memory attestorSignature = _signFunding(receipt);

        vm.expectRevert(WeselPool.AcceptanceMismatch.selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
    }

    function testRejectsAcceptanceForDifferentInvoice() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-012"), FACE, ADVANCE, block.timestamp + 90 days);
        BuyerAcceptance memory acceptance = _acceptance(
            keccak256("inv-other"), receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        bytes memory buyerSignature = _signBuyer(acceptance);
        bytes memory attestorSignature = _signFunding(receipt);

        vm.expectRevert(WeselPool.AcceptanceMismatch.selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
    }

    function testRejectsAcceptanceForDifferentBuyerWallet() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-013"), FACE, ADVANCE, block.timestamp + 90 days);
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        acceptance.buyer = stranger;
        bytes memory buyerSignature = _signBuyer(acceptance);
        bytes memory attestorSignature = _signFunding(receipt);

        vm.expectRevert(WeselPool.AcceptanceMismatch.selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
    }

    function testAttestorSignatureBindsTheBuyerAddress() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-014"), FACE, ADVANCE, block.timestamp + 90 days);
        bytes memory attestorSignature = _signFunding(receipt);
        address impostor = vm.addr(ATTACKER_PK);
        receipt.buyer = impostor;

        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        acceptance.buyer = impostor;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTACKER_PK, pool.buyerAcceptanceDigest(acceptance));

        vm.expectRevert(WeselPool.BadSignature.selector);
        pool.fund(receipt, acceptance, abi.encodePacked(r, s, v), attestorSignature);
    }

    function testRejectsZeroBuyerAddress() public {
        FundingReceipt memory receipt = _receipt(keccak256("inv-015"), FACE, ADVANCE, block.timestamp + 90 days);
        receipt.buyer = address(0);
        BuyerAcceptance memory acceptance = _acceptance(
            receipt.invoiceKey, receipt.faceAmount, receipt.advanceAmount, receipt.dueAt
        );
        acceptance.buyer = address(0);
        bytes memory buyerSignature = _signBuyer(acceptance);
        bytes memory attestorSignature = _signFunding(receipt);

        vm.expectRevert(WeselPool.ZeroAddress.selector);
        pool.fund(receipt, acceptance, buyerSignature, attestorSignature);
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

    // ------------------------------------------------------------------
    // EIP-1271 contract-wallet buyers
    // ------------------------------------------------------------------
    function _acceptAsWallet(WeselPool target, address wallet, bytes32 invoiceKey, bytes32 digest, uint256 notAfter)
        internal
        returns (bytes32 witnessHash)
    {
        bytes32 witness = target.buyerWitnessDigest(wallet, invoiceKey, digest, notAfter);
        witnessHash = target.acceptInvoiceAsContract(wallet, invoiceKey, digest, notAfter, "");
        assertEq(witnessHash, witness);
    }

    function _contractAcceptance(address wallet, bytes32 invoiceKey, uint256 dueAt)
        internal
        view
        returns (BuyerAcceptance memory)
    {
        BuyerAcceptance memory acceptance = _acceptanceFrom(wallet, invoiceKey, FACE, ADVANCE, dueAt);
        return acceptance;
    }

    function _walletSignature(uint256 pk, bytes32 witness) internal pure returns (bytes memory) {
        bytes32 personal = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", witness));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, personal);
        return abi.encodePacked(r, s, v);
    }

    function testContractBuyerAcceptsOwnInvoice() public {
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-eoa-free");
        BuyerAcceptance memory acceptance = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        bytes32 digest = pool.buyerAcceptanceDigest(acceptance);
        uint256 notAfter = block.timestamp + 1 hours;

        // A Safe-style wallet: its owner key signs the EIP-1271 digest and the
        // relayer submits it on the buyer's behalf.
        bytes32 witness = pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter);
        bytes memory signature = _walletSignature(0xC0FFEE, witness);
        bytes32 recorded = pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, notAfter, signature);

        assertEq(recorded, witness);
        assertTrue(pool.buyerWitnessRecorded(witness));
        // Recording an acceptance never touches pool accounting or USDC.
        assertEq(pool.totalBook(), 0);
        assertEq(pool.idleLiquidity(), 500_000e6);
    }

    function testContractBuyerRejectsForeignInvoiceAndDigest() public {
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-a");
        bytes32 otherKey = keccak256("inv-b");
        bytes32 digest = keccak256("digest-a");
        uint256 notAfter = block.timestamp + 1 hours;

        // The wallet approved only (invoice A, digest A).
        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter));

        // Same signature replayed onto another invoice: different witness.
        vm.expectRevert(WeselPool.BadBuyerSignature.selector);
        pool.acceptInvoiceAsContract(address(wallet), otherKey, digest, notAfter, "");

        // Same invoice, another acceptance digest: different witness.
        vm.expectRevert(WeselPool.BadBuyerSignature.selector);
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, keccak256("digest-b"), notAfter, "");
    }

    function testContractBuyerWitnessIsBoundToOnePool() public {
        WeselPool other = new WeselPool(address(usdc), address(this), attestor);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-cross-pool");
        bytes32 digest = keccak256("digest-cross-pool");
        uint256 notAfter = block.timestamp + 1 hours;

        // EIP-712 domain separator names the verifying contract, so the same
        // buyer, invoice and digest hash differently per pool.
        bytes32 here = pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter);
        bytes32 there = other.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter);
        assertTrue(here != there);

        // The wallet only approved the pool-A witness.
        wallet.approve(here);
        _acceptAsWallet(pool, address(wallet), invoiceKey, digest, notAfter);

        // Replaying into pool B fails: the wallet never answered for that digest.
        vm.expectRevert(WeselPool.BadBuyerSignature.selector);
        other.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, notAfter, "");
        assertFalse(other.buyerWitnessRecorded(there));
    }

    function testContractBuyerWitnessBindsTheWalletAddress() public {
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        PermissiveBuyer otherWallet = new PermissiveBuyer();
        bytes32 invoiceKey = keccak256("inv-wallet-bind");
        bytes32 digest = keccak256("digest-wallet-bind");
        uint256 notAfter = block.timestamp + 1 hours;

        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter));
        assertTrue(
            pool.buyerWitnessDigest(address(otherWallet), invoiceKey, digest, notAfter)
                != pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter)
        );

        // A permissive wallet signs anything, but the envelope still binds the
        // invoice key it was signed for.
        _acceptAsWallet(pool, address(otherWallet), invoiceKey, digest, notAfter);
        assertTrue(
            pool.buyerWitnessDigest(address(otherWallet), keccak256("other"), digest, notAfter)
                != pool.buyerWitnessDigest(address(otherWallet), invoiceKey, digest, notAfter)
        );
    }

    /// Route A: a Safe-style buyer enrolls an EIP-1271 witness for one invoice,
    /// then funds it itself. No 65-byte ECDSA signature is involved.
    function testContractBuyerFundsThroughRouteA() public {
        vm.warp(1_800_000_000);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-route-a");
        BuyerAcceptance memory acceptance = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        acceptance.notAfter = block.timestamp + 1 hours;
        uint256 notAfter = acceptance.notAfter;
        bytes32 digest = pool.buyerAcceptanceDigest(acceptance);
        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter));
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, notAfter, "");

        FundingReceipt memory receipt = _contractReceipt(address(wallet), invoiceKey, acceptance, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);

        vm.prank(address(wallet));
        assertTrue(pool.fund(receipt, acceptance, "", attestorSignature));

        assertEq(usdc.balanceOf(supplier), ADVANCE);
        assertEq(pool.totalBook(), ADVANCE);
        assertEq(pool.buyerExposure(acceptance.buyerKey), FACE);
    }

    function testRouteABuyerCannotFundWithSomeoneElsesWitness() public {
        vm.warp(1_800_000_000);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-observe");
        BuyerAcceptance memory acceptance = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        acceptance.notAfter = block.timestamp + 1 hours;
        bytes32 digest = pool.buyerAcceptanceDigest(acceptance);
        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, acceptance.notAfter));
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, acceptance.notAfter, "");

        // The relayer holds a valid attestor signature, but funding must come
        // from the buyer itself with the witness it enrolled.
        FundingReceipt memory receipt = _contractReceipt(address(wallet), invoiceKey, acceptance, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.expectRevert(WeselPool.BadBuyerSignature.selector);
        pool.fund(receipt, acceptance, "", attestorSignature);

        assertEq(pool.totalBook(), 0);
        assertEq(usdc.balanceOf(supplier), 0);
    }

    function testRouteABuyerCannotFundInvoiceThatWasNotEnrolled() public {
        vm.warp(1_800_000_000);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-not-enrolled");
        BuyerAcceptance memory acceptance = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        acceptance.notAfter = block.timestamp + 1 hours;

        FundingReceipt memory receipt = _contractReceipt(address(wallet), invoiceKey, acceptance, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.prank(address(wallet));
        vm.expectRevert(WeselPool.BuyerNotAccepted.selector);
        pool.fund(receipt, acceptance, "", attestorSignature);
    }

    function testRouteACannotFundFromAnotherInvoiceWitness() public {
        vm.warp(1_800_000_000);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 enrolledKey = keccak256("inv-enrolled");
        bytes32 otherKey = keccak256("inv-other");

        // The buyer enrolled an acceptance for invoice A only.
        BuyerAcceptance memory forA = _contractAcceptance(address(wallet), enrolledKey, block.timestamp + 90 days);
        forA.notAfter = block.timestamp + 1 hours;
        bytes32 digestA = pool.buyerAcceptanceDigest(forA);
        wallet.approve(pool.buyerWitnessDigest(address(wallet), enrolledKey, digestA, forA.notAfter));
        pool.acceptInvoiceAsContract(address(wallet), enrolledKey, digestA, forA.notAfter, "");

        // Funding invoice B needs a witness over invoice B's digest, which does
        // not exist: the enrolled witness is bound to invoice A.
        BuyerAcceptance memory forB = _contractAcceptance(address(wallet), otherKey, block.timestamp + 90 days);
        forB.notAfter = forA.notAfter;
        FundingReceipt memory receipt = _contractReceipt(address(wallet), otherKey, forB, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.prank(address(wallet));
        vm.expectRevert(WeselPool.BuyerNotAccepted.selector);
        pool.fund(receipt, forB, "", attestorSignature);
    }

    function testRouteACannotFundAfterChangingTerms() public {
        vm.warp(1_800_000_000);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-terms");
        BuyerAcceptance memory approved = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        approved.notAfter = block.timestamp + 1 hours;
        bytes32 digest = pool.buyerAcceptanceDigest(approved);
        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, approved.notAfter));
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, approved.notAfter, "");

        // The relayer tries to fund a smaller advance than the buyer accepted.
        BuyerAcceptance memory altered = approved;
        altered.advanceAmount = 1e6;
        FundingReceipt memory receipt = _contractReceipt(address(wallet), invoiceKey, altered, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.prank(address(wallet));
        vm.expectRevert(WeselPool.BuyerNotAccepted.selector);
        pool.fund(receipt, altered, "", attestorSignature);
    }

    function testRouteABuyerCannotFundAnotherInvoiceTwice() public {
        vm.warp(1_800_000_000);
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-replay-fund");
        BuyerAcceptance memory acceptance = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        acceptance.notAfter = block.timestamp + 1 hours;
        bytes32 digest = pool.buyerAcceptanceDigest(acceptance);
        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, acceptance.notAfter));
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, acceptance.notAfter, "");

        FundingReceipt memory receipt = _contractReceipt(address(wallet), invoiceKey, acceptance, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.prank(address(wallet));
        pool.fund(receipt, acceptance, "", attestorSignature);

        vm.prank(address(wallet));
        vm.expectRevert(WeselPool.PositionExists.selector);
        pool.fund(receipt, acceptance, "", attestorSignature);
        assertEq(usdc.balanceOf(supplier), ADVANCE);
    }

    function _contractReceipt(
        address wallet,
        bytes32 invoiceKey,
        BuyerAcceptance memory acceptance,
        uint256 nonce
    ) internal view returns (FundingReceipt memory) {
        return FundingReceipt({
            invoiceKey: invoiceKey,
            buyerKey: acceptance.buyerKey,
            buyer: wallet,
            supplier: supplier,
            faceAmount: acceptance.faceAmount,
            advanceAmount: acceptance.advanceAmount,
            dueAt: acceptance.dueAt,
            nonce: nonce,
            evidenceHash: keccak256("A:TREASURY_PUBLIC"),
            acceptanceHash: acceptance.acceptanceHash
        });
    }
    function testContractBuyerWitnessCannotBeReplayed() public {
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-replay");
        bytes32 digest = keccak256("digest-replay");
        uint256 notAfter = block.timestamp + 1 hours;
        wallet.approve(pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter));
        _acceptAsWallet(pool, address(wallet), invoiceKey, digest, notAfter);

        vm.expectRevert(WeselPool.WitnessReplayed.selector);
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, notAfter, "");
    }

    function testContractBuyerWitnessRejectsExpiredAndOverlongWarranty() public {
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-expiry");
        bytes32 digest = keccak256("digest-expiry");

        vm.expectRevert(WeselPool.WitnessExpired.selector);
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, block.timestamp - 1, "");

        vm.expectRevert(WeselPool.WitnessExpired.selector);
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, block.timestamp + 2 days, "");
    }

    function testContractBuyerWitnessRejectsZeroWallet() public {
        vm.expectRevert(WeselPool.ZeroAddress.selector);
        pool.acceptInvoiceAsContract(address(0), keccak256("inv"), keccak256("digest"), block.timestamp + 1 hours, "");
    }

    function testContractBuyerRejectsSignatureFromAnotherOwner() public {
        SmartWalletBuyer wallet = new SmartWalletBuyer(vm.addr(0xC0FFEE));
        bytes32 invoiceKey = keccak256("inv-wrong-owner");
        bytes32 digest = keccak256("digest-wrong-owner");
        uint256 notAfter = block.timestamp + 1 hours;
        // Valid 65-byte ECDSA, but from a key that is not this wallet's owner.
        bytes memory signature = _walletSignature(0xBAD, pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, notAfter));

        vm.expectRevert(WeselPool.BadBuyerSignature.selector);
        pool.acceptInvoiceAsContract(address(wallet), invoiceKey, digest, notAfter, signature);
    }

    function testEoaBuyerStillFailsContractPath() public {
        bytes32 invoiceKey = keccak256("inv-eoa-path");
        bytes32 digest = keccak256("digest-eoa");
        // An EOA has no isValidSignature: the pool's try/catch turns the empty
        // call into a revert instead of a silent success.
        vm.expectRevert();
        pool.acceptInvoiceAsContract(buyer, invoiceKey, digest, block.timestamp + 1 hours, "");
    }

    function _acceptanceFrom(address wallet, bytes32 invoiceKey, uint256 face, uint256 advance, uint256 dueAt)
        internal
        view
        returns (BuyerAcceptance memory)
    {
        return BuyerAcceptance({
            invoiceKey: invoiceKey,
            buyerKey: keccak256(abi.encodePacked("acme", wallet)),
            buyer: wallet,
            supplier: supplier,
            faceAmount: face,
            advanceAmount: advance,
            dueAt: dueAt,
            acceptanceHash: keccak256(abi.encodePacked("wesel.accept.v1", invoiceKey, wallet)),
            notAfter: 0
        });
    }

    // ------------------------------------------------------------------
    // The production buyer wallet, driven end to end
    // ------------------------------------------------------------------
    function _ownerSig(uint256 pk, bytes32 witness) internal pure returns (bytes memory) {
        return _walletSignature(pk, witness);
    }

    function testSmartWalletFundsItsOwnInvoice() public {
        vm.warp(1_800_000_000);
        uint256 ownerPk = 0x5EAF;
        BuyerSmartWallet wallet = new BuyerSmartWallet(vm.addr(ownerPk));
        bytes32 invoiceKey = keccak256("inv-smart-wallet");
        BuyerAcceptance memory acceptance = _contractAcceptance(address(wallet), invoiceKey, block.timestamp + 90 days);
        acceptance.notAfter = block.timestamp + 1 hours;
        bytes32 digest = pool.buyerAcceptanceDigest(acceptance);
        bytes32 witness = pool.buyerWitnessDigest(address(wallet), invoiceKey, digest, acceptance.notAfter);

        // The owner signs the witness once; the wallet submits both calls, so
        // msg.sender is the buyer and no relayer can fund on its behalf.
        bytes memory sig = _ownerSig(ownerPk, witness);
        vm.prank(vm.addr(ownerPk));
        wallet.execute(
            address(pool),
            0,
            abi.encodeCall(
                WeselPool.acceptInvoiceAsContract, (address(wallet), invoiceKey, digest, acceptance.notAfter, sig)
            )
        );
        assertTrue(pool.buyerWitnessRecorded(witness));

        FundingReceipt memory receipt = _contractReceipt(address(wallet), invoiceKey, acceptance, 1_800_000_000);
        bytes memory attestorSignature = _signFunding(receipt);
        vm.prank(vm.addr(ownerPk));
        wallet.execute(
            address(pool), 0, abi.encodeCall(WeselPool.fund, (receipt, acceptance, "", attestorSignature))
        );

        assertEq(usdc.balanceOf(supplier), ADVANCE);
        assertEq(pool.totalBook(), ADVANCE);
    }

    function testSmartWalletRejectsForeignExecute() public {
        uint256 ownerPk = 0x5EAF;
        BuyerSmartWallet wallet = new BuyerSmartWallet(vm.addr(ownerPk));
        vm.prank(address(0xBAD));
        vm.expectRevert(BuyerSmartWallet.NotOwner.selector);
        wallet.execute(address(pool), 0, abi.encodeCall(WeselPool.fund, (FundingReceipt(bytes32(0), bytes32(0), address(0), address(0), 0, 0, 0, 0, bytes32(0), bytes32(0)), _emptyAcceptance(), "", "")));
    }

    function testSmartWalletRejectsNonOwnerSignature() public {
        BuyerSmartWallet wallet = new BuyerSmartWallet(vm.addr(0x5EAF));
        bytes32 digest = keccak256("any");
        bytes memory foreign = _walletSignature(0xBAD, digest);
        assertEq(wallet.isValidSignature(digest, foreign), bytes4(0xffffffff));
        bytes memory good = _walletSignature(0x5EAF, digest);
        assertEq(wallet.isValidSignature(digest, good), bytes4(0x1626ba7e));
    }

    function _emptyAcceptance() internal pure returns (BuyerAcceptance memory) {
        return BuyerAcceptance(bytes32(0), bytes32(0), address(0), address(0), 0, 0, 0, bytes32(0), 0);
    }
}
