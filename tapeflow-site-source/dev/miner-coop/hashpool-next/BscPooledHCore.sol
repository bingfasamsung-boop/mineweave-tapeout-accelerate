// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscPooledHCustody.sol";
import "hashpool-next/ModularHLoss.sol";
/// @notice Common custody/history/loss root. Governance and noncustodial emergency policy
/// are separate fixed implementations; no proxy or source-upgrade authority is introduced.
abstract contract BscPooledHCore is BscPooledHCustody, ModularHLoss {
    bool internal controllerPaused=true;
    constructor(address clock_,address inspector_,address reader_) BscPooledHCustody(clock_,inspector_,reader_) {}
    function paused() public view returns(bool) { return controllerPaused||lossActive(); }
    function _poolAvailable() internal view override returns(bool) { return !paused(); }
    function _poolLossEpoch() internal view override returns(uint256) { return lossModule.lossEpoch(); }
    function _otherHMovementAllowed() internal view override returns(bool) { return !controllerPaused; }
    function _yieldIndex() internal view override returns(uint256) { return lossActive()?_frozenLossIndex():officialClock.storedIndex(); }
    function _checkpointYieldIndex() internal virtual override returns(uint256) { return lossActive()?_frozenLossIndex():officialClock.checkpoint(); }
}
