// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {RigHashratePool} from "RigHashrate.sol";

/// Same source proofs, rewards and redemption as the existing RIG pool. Fixed wallet symbol.
contract NamedRigHashratePool is RigHashratePool {
    constructor(address ledger,address inspector,address proposer,address approver)
        RigHashratePool(ledger,inspector,proposer,approver) {}
    function name() public pure override returns(string memory) { return "MineWeave X-BEM Hashrate"; }
    function symbol() public pure override returns(string memory) { return "X-BEM-H"; }
}
