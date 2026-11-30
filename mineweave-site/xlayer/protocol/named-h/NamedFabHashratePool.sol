// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {FabHashratePool} from "hashrate/FabHashrate.sol";

/// Same custody, rewards and redemption as the existing FAB pool. Fixed wallet symbol.
contract NamedFabHashratePool is FabHashratePool {
    constructor(address ledger,address inspector,address proposer,address approver)
        FabHashratePool(ledger,inspector,proposer,approver) {}
    function symbol() public pure override returns(string memory) { return "FAB-H"; }
}
