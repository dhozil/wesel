// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {WeselPool} from "../contracts/evm/WeselPool.sol";
import {MockUSDC} from "../contracts/evm/MockUSDC.sol";

/// @notice Deploys the pool against Circle's USDC on Base Sepolia.
/// @dev    forge script script/Deploy.s.sol --rpc-url base_sepolia --broadcast
///
/// Env:
///   USDC_ADDRESS        USDC to use (defaults to Base Sepolia USDC)
///   ATTESTOR_ADDRESS    signer trusted for funding/loss receipts
///   DEPLOYER_PRIVATE_KEY
contract Deploy is Script {
    address internal constant BASE_SEPOLIA_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;

    function run() external returns (WeselPool pool) {
        address usdc = vm.envOr("USDC_ADDRESS", BASE_SEPOLIA_USDC);
        address attestor = vm.envAddress("ATTESTOR_ADDRESS");
        uint256 key = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(key);

        vm.startBroadcast(key);
        pool = new WeselPool(usdc, deployer, attestor);
        vm.stopBroadcast();

        console2.log("WeselPool", address(pool));
        console2.log("USDC", usdc);
        console2.log("owner", deployer);
        console2.log("attestor", attestor);
    }
}

/// @notice Deploys a mock USDC and a pool on a local anvil chain.
contract DeployLocal is Script {
    function run() external returns (MockUSDC usdc, WeselPool pool) {
        uint256 key = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address attestor = vm.addr(key);

        address deployer = vm.addr(key);

        vm.startBroadcast(key);
        usdc = new MockUSDC();
        pool = new WeselPool(address(usdc), deployer, attestor);
        vm.stopBroadcast();

        console2.log("MockUSDC", address(usdc));
        console2.log("WeselPool", address(pool));
    }
}
