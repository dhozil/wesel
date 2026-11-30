// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/*//////////////////////////////////////////////////////////////////////////////
                                WESEL POOL
////////////////////////////////////////////////////////////////////////////////

USDC liquidity pool that buys receivables from Wesel suppliers.

The GenLayer Intelligent Contract (contracts/wesel.py) decides two things a
deterministic chain cannot: the buyer's credit grade and, after the due date,
whether a receivable is still recoverable. This pool never re-judges those
decisions. It only verifies that a receipt was signed by the attestor for this
exact chain and contract, and then moves USDC.

Dev-mode trust model: a single attestor signs receipts. The attestor is meant to
be a small service that watches GenLayer finality and signs only after the
settlement receipt for that invoice is final. The production path removes the
attestor entirely: an Intelligent Contract emits an EVM call on finality
(gl.evm.contract_interface), which is executed by GenLayer's ghost contract.
Both paths carry the same receipt fields, so switching is a pool-side change,
not an accounting change.

Accounting is conservative: a position is carried at its advance price, never at
face value. The discount is recognised only when the buyer pays, which means the
share price cannot be inflated by signing a receipt.
//////////////////////////////////////////////////////////////////////////////*/

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);

    function transfer(address to, uint256 amount) external returns (bool);

    function transferFrom(address from, address to, uint256 amount) external returns (bool);

    function decimals() external view returns (uint8);
}

/// @notice A new receivable the pool is asked to buy.
struct FundingReceipt {
    bytes32 invoiceKey; // keccak256(utf8(genlayer invoice_id))
    bytes32 buyerKey; // keccak256(utf8(genlayer buyer_id))
    address supplier;
    uint256 faceAmount; // USDC base units the buyer owes
    uint256 advanceAmount; // USDC base units paid to the supplier today
    uint256 dueAt; // unix seconds
    uint256 nonce; // underwriting timestamp from the IC
    bytes32 evidenceHash; // keccak256 of grade/flags/rationale, informational
}

/// @notice Authorises a write-off after the IC adjudicated a default.
struct LossReceipt {
    bytes32 invoiceKey;
    uint256 lossAmount; // carried book value to remove
    uint256 nonce; // IC write_off timestamp
}

contract WeselPool {
    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------
    bytes32 private constant FUNDING_TYPEHASH = keccak256(
        "Funding(bytes32 invoiceKey,bytes32 buyerKey,address supplier,uint256 faceAmount,uint256 advanceAmount,uint256 dueAt,uint256 nonce,bytes32 evidenceHash)"
    );
    bytes32 private constant LOSS_TYPEHASH =
        keccak256("Loss(bytes32 invoiceKey,uint256 lossAmount,uint256 nonce)");

    uint256 private constant BPS = 10_000;

    // ---------------------------------------------------------------------
    // Share token (ERC-20, 6 decimals like USDC)
    // ---------------------------------------------------------------------
    string public constant name = "Wesel LP";
    string public constant symbol = "wLP";
    uint8 public constant decimals = 18;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    // ---------------------------------------------------------------------
    // State
    // ---------------------------------------------------------------------
    enum Status {
        None,
        Open,
        Delinquent,
        Repaid,
        WrittenOff
    }

    struct Position {
        bytes32 buyerKey;
        address supplier;
        uint256 face;
        uint256 advance; // book value, always < face
        uint256 dueAt;
        Status status;
    }

    IERC20 public immutable usdc;
    address public owner;
    address public attestor;

    bool public fundingPaused;
    uint256 public gracePeriod = 7 days;
    uint256 public maxFaceAmount = 250_000e6;
    uint256 public maxAdvanceAmount = 250_000e6;
    uint256 public maxBuyerExposure = 1_000_000e6;

    uint256 public totalBook; // sum of outstanding advance cost
    uint256 public totalFace; // sum of outstanding face values

    mapping(bytes32 => Position) public positions;
    mapping(bytes32 => uint256) public buyerExposure;
    mapping(bytes32 => bool) public usedReceipt;
    mapping(bytes32 => bool) public usedLoss;
    mapping(address => bool) public keepers;

    // ---------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------
    event Deposited(address indexed lp, uint256 assets, uint256 shares);
    event Withdrawn(address indexed lp, uint256 assets, uint256 shares);
    event Funded(
        bytes32 indexed invoiceKey,
        bytes32 indexed buyerKey,
        address indexed supplier,
        uint256 face,
        uint256 advance,
        uint256 dueAt
    );
    event Repaid(bytes32 indexed invoiceKey, address indexed payer, uint256 amount, uint256 profit);
    event WrittenOff(bytes32 indexed invoiceKey, uint256 loss);
    event Delinquent(bytes32 indexed invoiceKey);
    event AttestorChanged(address indexed previous, address indexed next);
    event FundingPaused(bool paused);
    event LimitsChanged(uint256 maxFaceAmount, uint256 maxAdvanceAmount, uint256 maxBuyerExposure);
    event KeepersChanged(address indexed keeper, bool allowed);

    // ---------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------
    error NotOwner();
    error NotKeeper();
    error ZeroAddress();
    error Paused();
    error BadSignature();
    error ReceiptUsed();
    error PositionExists();
    error UnknownPosition();
    error PositionClosed();
    error NotDueYet();
    error AmountOutOfBounds();
    error OverBuyerCap();
    error InsufficientLiquidity();
    error InsufficientShares();
    error TransferFailed();
    error LateWriteOff();

    // ---------------------------------------------------------------------
    // Construction
    // ---------------------------------------------------------------------
    constructor(address usdc_, address owner_, address attestor_) {
        if (usdc_ == address(0) || owner_ == address(0) || attestor_ == address(0)) {
            revert ZeroAddress();
        }
        usdc = IERC20(usdc_);
        owner = owner_;
        attestor = attestor_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyKeeper() {
        if (msg.sender != owner && !keepers[msg.sender]) revert NotKeeper();
        _;
    }

    // ---------------------------------------------------------------------
    // Accounting
    // ---------------------------------------------------------------------
    /// @notice Assets under management: idle USDC plus the cost basis of open
    /// receivables. Face value is deliberately excluded.
    function totalAssets() public view returns (uint256) {
        return usdc.balanceOf(address(this)) + totalBook;
    }

    function idleLiquidity() public view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function sharePrice() public view returns (uint256) {
        if (totalSupply == 0) return 1e18;
        return totalAssets() * 1e18 / totalSupply;
    }

    // ---------------------------------------------------------------------
    // LP entry and exit
    // ---------------------------------------------------------------------
    function deposit(uint256 amount) external returns (uint256 shares) {
        if (amount == 0) revert AmountOutOfBounds();
        uint256 assetsBefore = totalAssets();
        if (!usdc.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();

        if (totalSupply == 0) {
            shares = amount;
        } else {
            shares = amount * totalSupply / assetsBefore;
        }
        if (shares == 0) revert AmountOutOfBounds();

        totalSupply += shares;
        balanceOf[msg.sender] += shares;
        emit Deposited(msg.sender, amount, shares);
    }

    function withdraw(uint256 shares) external returns (uint256 amount) {
        if (shares == 0 || shares > balanceOf[msg.sender]) revert InsufficientShares();
        uint256 assetsNow = totalAssets();
        amount = shares * assetsNow / totalSupply;
        if (amount > idleLiquidity()) revert InsufficientLiquidity();

        totalSupply -= shares;
        balanceOf[msg.sender] -= shares;
        if (!usdc.transfer(msg.sender, amount)) revert TransferFailed();
        emit Withdrawn(msg.sender, amount, shares);
    }

    // ---------------------------------------------------------------------
    // Funding
    // ---------------------------------------------------------------------
    function fundingDigest(FundingReceipt calldata receipt) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                FUNDING_TYPEHASH,
                receipt.invoiceKey,
                receipt.buyerKey,
                receipt.supplier,
                receipt.faceAmount,
                receipt.advanceAmount,
                receipt.dueAt,
                receipt.nonce,
                receipt.evidenceHash
            )
        );
        return _typedDataHash(structHash);
    }

    function lossDigest(LossReceipt calldata receipt) public view returns (bytes32) {
        bytes32 structHash =
            keccak256(abi.encode(LOSS_TYPEHASH, receipt.invoiceKey, receipt.lossAmount, receipt.nonce));
        return _typedDataHash(structHash);
    }

    /// @notice Buy a receivable at the advance price, paying the supplier today.
    function fund(FundingReceipt calldata receipt, bytes calldata signature) external returns (bool) {
        if (fundingPaused) revert Paused();
        if (receipt.invoiceKey == bytes32(0) || receipt.buyerKey == bytes32(0)) revert AmountOutOfBounds();
        if (receipt.supplier == address(0)) revert ZeroAddress();
        if (usedReceipt[receipt.invoiceKey] || positions[receipt.invoiceKey].status != Status.None) {
            revert PositionExists();
        }
        if (receipt.faceAmount == 0 || receipt.advanceAmount == 0) revert AmountOutOfBounds();
        if (receipt.advanceAmount >= receipt.faceAmount) revert AmountOutOfBounds();
        if (receipt.faceAmount > maxFaceAmount || receipt.advanceAmount > maxAdvanceAmount) {
            revert AmountOutOfBounds();
        }
        if (receipt.dueAt <= block.timestamp) revert NotDueYet();
        if (buyerExposure[receipt.buyerKey] + receipt.faceAmount > maxBuyerExposure) revert OverBuyerCap();
        if (receipt.advanceAmount > idleLiquidity()) revert InsufficientLiquidity();
        if (!_verify(fundingDigest(receipt), signature)) revert BadSignature();

        usedReceipt[receipt.invoiceKey] = true;
        positions[receipt.invoiceKey] = Position({
            buyerKey: receipt.buyerKey,
            supplier: receipt.supplier,
            face: receipt.faceAmount,
            advance: receipt.advanceAmount,
            dueAt: receipt.dueAt,
            status: Status.Open
        });
        totalBook += receipt.advanceAmount;
        totalFace += receipt.faceAmount;
        buyerExposure[receipt.buyerKey] += receipt.faceAmount;

        if (!usdc.transfer(receipt.supplier, receipt.advanceAmount)) revert TransferFailed();
        emit Funded(
            receipt.invoiceKey,
            receipt.buyerKey,
            receipt.supplier,
            receipt.faceAmount,
            receipt.advanceAmount,
            receipt.dueAt
        );
        return true;
    }

    // ---------------------------------------------------------------------
    // Repayment
    // ---------------------------------------------------------------------
    /// @notice The buyer (or anyone) settles the face value. Any surplus is a
    /// late fee and stays with the LPs.
    function repay(bytes32 invoiceKey, uint256 amount) external returns (uint256 profit) {
        Position storage position = positions[invoiceKey];
        if (position.status == Status.None) revert UnknownPosition();
        if (position.status == Status.Repaid || position.status == Status.WrittenOff) {
            revert PositionClosed();
        }
        if (amount < position.face) revert AmountOutOfBounds();
        if (!usdc.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();

        profit = amount - position.advance;
        totalBook -= position.advance;
        totalFace -= position.face;
        _dropExposure(position.buyerKey, position.face);
        position.status = Status.Repaid;
        emit Repaid(invoiceKey, msg.sender, amount, profit);
    }

    // ---------------------------------------------------------------------
    // Defaults
    // ---------------------------------------------------------------------
    /// @notice Permissionless flag once the grace period elapsed; keeps the UI
    /// honest without moving money.
    function markDelinquent(bytes32 invoiceKey) external onlyKeeper {
        Position storage position = positions[invoiceKey];
        if (position.status != Status.Open) revert PositionClosed();
        if (block.timestamp < position.dueAt + gracePeriod) revert NotDueYet();
        position.status = Status.Delinquent;
        emit Delinquent(invoiceKey);
    }

    /// @notice Apply the IC's write-off decision. Requires a signed loss receipt
    /// so the pool cannot drop a receivable on its own.
    function writeOff(LossReceipt calldata receipt, bytes calldata signature) external returns (bool) {
        Position storage position = positions[receipt.invoiceKey];
        if (position.status == Status.None) revert UnknownPosition();
        if (position.status == Status.Repaid || position.status == Status.WrittenOff) {
            revert PositionClosed();
        }
        if (block.timestamp < position.dueAt + gracePeriod) revert LateWriteOff();
        if (usedLoss[receipt.invoiceKey]) revert ReceiptUsed();
        if (receipt.lossAmount == 0 || receipt.lossAmount > position.advance) revert AmountOutOfBounds();
        if (!_verify(lossDigest(receipt), signature)) revert BadSignature();

        usedLoss[receipt.invoiceKey] = true;
        totalBook -= receipt.lossAmount;
        totalFace -= position.face;
        _dropExposure(position.buyerKey, position.face);
        position.status = Status.WrittenOff;
        emit WrittenOff(receipt.invoiceKey, receipt.lossAmount);
        return true;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------
    function getPosition(bytes32 invoiceKey)
        external
        view
        returns (bytes32 buyerKey, address supplier, uint256 face, uint256 advance, uint256 dueAt, uint8 status)
    {
        Position storage position = positions[invoiceKey];
        return (
            position.buyerKey,
            position.supplier,
            position.face,
            position.advance,
            position.dueAt,
            uint8(position.status)
        );
    }

    function bookValue(bytes32 invoiceKey) external view returns (uint256) {
        return positions[invoiceKey].advance;
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------
    function setAttestor(address next) external onlyOwner {
        if (next == address(0)) revert ZeroAddress();
        emit AttestorChanged(attestor, next);
        attestor = next;
    }

    function setFundingPaused(bool paused) external onlyOwner {
        fundingPaused = paused;
        emit FundingPaused(paused);
    }

    function setLimits(uint256 faceCap, uint256 advanceCap, uint256 buyerCap) external onlyOwner {
        maxFaceAmount = faceCap;
        maxAdvanceAmount = advanceCap;
        maxBuyerExposure = buyerCap;
        emit LimitsChanged(faceCap, advanceCap, buyerCap);
    }

    function setGracePeriod(uint256 seconds_) external onlyOwner {
        gracePeriod = seconds_;
    }

    function setKeeper(address keeper, bool allowed) external onlyOwner {
        keepers[keeper] = allowed;
        emit KeepersChanged(keeper, allowed);
    }

    function transferOwnership(address next) external onlyOwner {
        if (next == address(0)) revert ZeroAddress();
        owner = next;
    }

    // ---------------------------------------------------------------------
    // ERC-20 shares
    // ---------------------------------------------------------------------
    function transfer(address to, uint256 amount) external returns (bool) {
        return _moveShares(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < amount) revert InsufficientShares();
            allowance[from][msg.sender] = allowed - amount;
        }
        return _moveShares(from, to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function _moveShares(address from, address to, uint256 amount) private returns (bool) {
        if (to == address(0)) revert ZeroAddress();
        if (balanceOf[from] < amount) revert InsufficientShares();
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------
    function _dropExposure(bytes32 buyerKey, uint256 face) private {
        uint256 current = buyerExposure[buyerKey];
        buyerExposure[buyerKey] = current > face ? current - face : 0;
    }

    function _typedDataHash(bytes32 structHash) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
    }

    function _domainSeparator() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("WeselPool")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    function _verify(bytes32 digest, bytes calldata signature) private view returns (bool) {
        if (signature.length != 65) return false;
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        if (v < 27) v += 27;
        if (v != 27 && v != 28) return false;
        // Reject malleable signatures.
        if (uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0) {
            return false;
        }
        address recovered = ecrecover(digest, v, r, s);
        return recovered != address(0) && recovered == attestor;
    }
}
