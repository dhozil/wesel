// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title BuyerSmartWallet
/// @notice Minimal Safe-style buyer wallet for the Wesel pool. It owns one EOA
/// and proves that ownership two ways: EIP-1271 for the acceptance witness, and
/// an owner-only `execute` so the wallet itself can call `fund` as msg.sender.
///
/// The pool requires `msg.sender == receipt.buyer` for contract buyers, so a
/// relayer cannot fund on the wallet's behalf. Only the owner can move it.
contract BuyerSmartWallet {
    bytes4 internal constant MAGIC = 0x1626ba7e;
    bytes4 internal constant INVALID = 0xffffffff;

    address public immutable owner;

    event Executed(address indexed target, uint256 value, bytes data);
    event OwnerSigned(bytes32 indexed digest);

    error NotOwner();
    error CallFailed(bytes reason);

    constructor(address owner_) {
        require(owner_ != address(0), "owner required");
        owner = owner_;
    }

    /// @notice EIP-1271: the owner signed the digest with `eth_sign` semantics.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (signature.length != 65) return INVALID;
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (v < 27) v += 27;
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return INVALID;
        }
        if (v != 27 && v != 28) return INVALID;
        bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", hash));
        address signer = ecrecover(ethHash, v, r, s);
        if (signer == address(0) || signer != owner) return INVALID;
        return MAGIC;
    }

    function execute(address target, uint256 value, bytes calldata data)
        external
        returns (bytes memory result)
    {
        if (msg.sender != owner) revert NotOwner();
        (bool ok, bytes memory out) = target.call{value: value}(data);
        if (!ok) revert CallFailed(out);
        emit Executed(target, value, data);
        return out;
    }
}
