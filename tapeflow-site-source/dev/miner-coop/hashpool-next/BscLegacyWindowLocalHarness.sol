// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscLegacyWindowReader.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

/// @notice Real-source LOCAL fork integration. Not complete production pool/loss/emergency custody.
contract BscLegacyWindowLocalHarness is LegacyWindowIncome, IERC1155Receiver {
    BscLegacyWindowReader public immutable reader;
    BscOfficialClock private immutable clock;
    IWindowLedger public immutable legacy;
    bool private receiving;
    address private expectedFrom;
    uint256 private expectedSeries;
    uint256 private expectedQuantity;
    constructor() FundedHRewards(0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a, "LOCAL TEST legacy H", "TEST-H") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY");
        clock = new BscOfficialClock(); reader = new BscLegacyWindowReader(); legacy = reader.LEDGER();
    }
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == type(IERC1155Receiver).interfaceId || id == type(IERC165).interfaceId; }
    function onERC1155Received(address operator, address from, uint256 id, uint256 amount, bytes calldata) external returns (bytes4) {
        require(receiving && msg.sender == address(legacy) && operator == address(this) && from == expectedFrom && id == expectedSeries && amount == expectedQuantity, "EXPECTED_LEGACY_UNITS_ONLY");
        receiving = false; return this.onERC1155Received.selector;
    }
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external pure returns (bytes4) { revert("NO_BATCH_ENTRY"); }
    function _yieldIndex() internal view override returns (uint256) { return clock.storedIndex(); }
    function _checkpointYieldIndex() internal override returns (uint256) { return clock.checkpoint(); }
    function _ownershipChangeAllowed() internal pure override returns (bool) { return true; }
    function _collectYield(bytes memory) internal pure override { revert("LEGACY_VERIFIED_PAID_ONLY"); }
    function _readLegacy(address ledger, uint256 series) internal view override returns (LegacyState memory) {
        require(ledger == address(legacy), "PINNED_LEDGER_ONLY"); return reader.read(address(this), series, clock.storedIndex());
    }
    function _collectLegacy(address ledger, uint256 series) internal override {
        require(ledger == address(legacy), "PINNED_LEDGER_ONLY");
        if (legacy.debt(series, address(this)) > 0) legacy.retryPayment(series, address(this));
        // Only used to decide whether the old function will accept a call, never as source proof.
        if (legacy.expected(series, address(this)) > 0) legacy.claim(series);
    }
    function depositShares(uint256 series, uint256 quantity, uint256 minimumH) external nonReentrant returns (uint256 id, uint256 mintedH) {
        require(quantity > 0 && legacy.balanceOf(msg.sender, series) >= quantity, "LEGACY_OWNED_UNITS_REQUIRED");
        clock.checkpoint(); bytes32 key = keccak256(abi.encode(address(legacy), series)); uint256 old = activeLegacyPosition[key]; uint256 oldPower;
        if (old != 0) { LegacyPosition storage previous = legacyPositions[old]; oldPower = Math.mulDiv(previous.wholePower * 1e18, previous.quantity, previous.totalShares); _endLegacy(old); }
        uint256 beforeCash = rewardToken.balanceOf(address(this)); uint256 beforePaid = legacy.paid(series, address(this)); uint256 beforeQuantity = legacy.balanceOf(address(this), series);
        receiving = true; expectedFrom = msg.sender; expectedSeries = series; expectedQuantity = quantity;
        legacy.safeTransferFrom(msg.sender, address(this), series, quantity, "");
        require(!receiving && legacy.balanceOf(address(this), series) == beforeQuantity + quantity, "LEGACY_ENTRY_NOT_DELIVERED");
        if (old == 0) {
            // First partial entry: old ledger cannot claim for a non-holder. Receive, settle,
            // and reserve the exact pre-entry pool payment privately for this depositor.
            _collectLegacy(address(legacy), series);
            uint256 prior = legacy.paid(series, address(this)) - beforePaid;
            require(rewardToken.balanceOf(address(this)) - beforeCash == prior, "LEGACY_PRE_ENTRY_EXACT_PAYMENT");
            if (prior > 0) {
                bytes32 receipt = keccak256(abi.encode(address(this), "legacy-pre-entry", series, msg.sender, beforePaid, beforePaid + prior));
                require(!receipts[receipt].exists && rewardToken.balanceOf(address(this)) >= reservedCash + prior, "LEGACY_PRE_ENTRY_REPLAY_OR_CASH");
                receipts[receipt] = Receipt(prior, prior, true); reservedCash += prior; totalReceived += prior;
                emit CashCaptured(receipt, prior); _creditPreEntryIncome(receipt, msg.sender, prior);
            }
        } else require(legacy.paid(series, address(this)) == beforePaid, "LEGACY_CALLBACK_CHANGED_PAYMENT");
        uint256 combinedPower; (id, combinedPower) = _trackLegacy(address(legacy), series);
        require(combinedPower > oldPower, "LEGACY_NO_NEW_H"); mintedH = combinedPower - oldPower;
        require(mintedH >= minimumH, "LEGACY_MINIMUM_H"); _mintWithLegacyBoundary(msg.sender, mintedH);
    }
    function redeemShares(uint256 id, uint256 quantity, address recipient, uint256 maximumH) external nonReentrant returns (uint256 burnedH) {
        LegacyPosition storage p = legacyPositions[id]; require(p.active && quantity > 0 && quantity <= p.quantity && recipient != address(0) && recipient != address(this), "LEGACY_REDEMPTION_TERMS");
        _endLegacy(id); uint256 remaining = p.quantity - quantity;
        uint256 oldPower = Math.mulDiv(p.wholePower * 1e18, p.quantity, p.totalShares);
        uint256 newPower = Math.mulDiv(p.wholePower * 1e18, remaining, p.totalShares);
        burnedH = oldPower - newPower; require(burnedH <= maximumH, "LEGACY_MAXIMUM_H"); _burnWithLegacyBoundary(msg.sender, burnedH);
        uint256 paid = legacy.paid(p.series, address(this)); legacy.safeTransferFrom(address(this), recipient, p.series, quantity, "");
        require(legacy.paid(p.series, address(this)) == paid, "LEGACY_CALLBACK_CHANGED_PAYMENT");
        if (remaining > 0) { (, uint256 checkPower) = _trackLegacy(address(legacy), p.series); require(checkPower == newPower, "LEGACY_REMAINING_POWER"); }
    }
    function syncLegacy(uint256 id, bool collect) external nonReentrant returns (uint256) { return _syncLegacy(id, collect); }
    function fundLegacy(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundLegacyEpochs(id, steps); }
    function closeTest() external nonReentrant { _closeRewardEpoch(); }
}
