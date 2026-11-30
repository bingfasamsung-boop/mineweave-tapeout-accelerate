// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";
import "hashpool-next/BoundedHLossModule.sol";

/// @notice Fixed code split, SAME pool custody. No proxy, delegatecall or upgrade/configuration key.
/// Still ABSTRACT: final parent supplies real backing proof and loss-aware official clock hooks.
abstract contract ModularHLoss is FundedHRewards {
    error LOSS_ALREADY_ACTIVE_OR_EMPTY_CONTEXT();
    error LOSS_INVALID_AMOUNT();
    error LOSS_INVALID_INDEX();
    error LOSS_BOUNDARY_INDEX_CHANGED();
    error LOSS_FIXED_MODULE_ONLY();
    error LOSS_CLOCK_NOT_FROZEN();
    BoundedHLossModule public immutable lossModule;
    bool private moduleBurning;
    constructor() { lossModule = new BoundedHLossModule(address(this)); }
    function _assertBackingLoss(uint256 amount, bytes32 context, uint256 index, uint256 supply) internal view virtual;
    function _otherHMovementAllowed() internal view virtual returns (bool);
    function lossActive() public view returns (bool) { return lossModule.active(); }
    function lossEpoch() external view returns (uint256) { return lossModule.lossEpoch(); }
    function _frozenLossIndex() internal view returns (uint256) { return lossModule.frozenIndex(); }
    function _ownershipChangeAllowed() internal view override returns (bool) {
        return moduleBurning || (!lossActive() && _otherHMovementAllowed());
    }
    function _startVerifiedLoss(uint256 amount, bytes32 context) internal {
        require(!lossActive() && context != bytes32(0), LOSS_ALREADY_ACTIVE_OR_EMPTY_CONTEXT());
        uint256 supply = totalSupply(); require(amount > 0 && amount <= supply, LOSS_INVALID_AMOUNT());
        uint256 index = _checkpointYieldIndex();
        require(index >= lastObservedIndex && index <= MAX_YIELD_INDEX, LOSS_INVALID_INDEX());
        _assertBackingLoss(amount, context, index, supply);
        if (index > lastEpochEnd) _closeRewardEpoch();
        require(_checkpointYieldIndex() == index, LOSS_BOUNDARY_INDEX_CHANGED());
        lossModule.start(amount, context, index, supply);
    }
    /// @dev Only the constructor-created immutable module, not a controller or public caller.
    function burnLossFromModule(address user, uint256 amount) external nonReentrant {
        require(msg.sender == address(lossModule) && lossActive(), LOSS_FIXED_MODULE_ONLY());
        require(_checkpointYieldIndex() == _frozenLossIndex(), LOSS_CLOCK_NOT_FROZEN());
        moduleBurning = true; if (amount > 0) _burn(user, amount); moduleBurning = false;
        require(_checkpointYieldIndex() == _frozenLossIndex(), LOSS_CLOCK_NOT_FROZEN());
    }
    /// @dev Forwarder intentionally has no pool lock: module's lock covers the work, and its
    /// callback uses the pool's lock. No root state or external arbitrary target is used here.
    function processLoss(address[] calldata users) external { lossModule.processLoss(users); }
}
