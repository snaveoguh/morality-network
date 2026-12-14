// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import "../src/AnonComments.sol";

/// @notice Deploys AnonComments (implementation + ERC1967 proxy). Phase 2 stays
///         off: the owner calls `setMembership` and `setPostVerifier` later.
///         Env:
///           PRIVATE_KEY            deployer (pays gas once; not the owner)
///           ANON_COMMENTS_OWNER    owner (the treasury Safe, not a hot key)
///           ANON_COMMENTS_RELAYER  relayer address (the only `postSigned` caller)
///           ANON_ROOT_MAX_AGE_SECONDS  optional, default 2592000 (30 days)
/// Usage (Base Sepolia first, per docs/PRIVACY_SPEC.md §3e):
///   cd contracts && source .env && \
///   forge script script/DeployAnonComments.s.sol --rpc-url "$BASE_SEPOLIA_RPC_URL" --broadcast
contract DeployAnonComments is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address owner = vm.envAddress("ANON_COMMENTS_OWNER");
        address relayer = vm.envAddress("ANON_COMMENTS_RELAYER");
        uint256 rootMaxAge = vm.envOr("ANON_ROOT_MAX_AGE_SECONDS", uint256(30 days));

        vm.startBroadcast(deployerKey);
        AnonComments impl = new AnonComments();
        ERC1967Proxy proxy =
            new ERC1967Proxy(address(impl), abi.encodeCall(AnonComments.initialize, (owner, relayer, rootMaxAge)));
        vm.stopBroadcast();

        AnonComments anon = AnonComments(address(proxy));
        console.log("chainId:", block.chainid);
        console.log("AnonComments implementation:", address(impl));
        console.log("AnonComments proxy (NEXT_PUBLIC_ANON_COMMENTS_ADDRESS):", address(proxy));
        console.log("owner:", anon.owner());
        console.log("relayer:", anon.relayer());
        console.log("rootMaxAge:", anon.rootMaxAge());
    }
}
