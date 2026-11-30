// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

contract EpochClockForTest {
    uint256 public index;
    bool public unavailable;
    function set(uint256 value) external { index = value; }
    function setUnavailable(bool value) external { unavailable = value; }
    function read() external view returns (uint256) { require(!unavailable, "CLOCK_UNAVAILABLE"); return index; }
}

/// @notice Test-only controller methods and synthetic cash receipt. Cannot deploy on BSC.
contract EpochLedgerHarness is FundedHRewards {
    using SafeERC20 for IERC20;
    EpochClockForTest public immutable clock;
    address public immutable testController;
    bool public movementPaused;
    constructor(address bem_, address clock_) FundedHRewards(bem_, "TEST ONLY H rewards", "TEST-H") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY");
        clock = EpochClockForTest(clock_); testController = msg.sender;
    }
    modifier onlyTestController() { require(msg.sender == testController, "TEST_CONTROLLER_ONLY"); _; }
    function _yieldIndex() internal view override returns (uint256) { return clock.read(); }
    function _ownershipChangeAllowed() internal view override returns (bool) { return !movementPaused; }
    function _collectYield(bytes memory context) internal override {
        uint256 amount = abi.decode(context, (uint256));
        rewardToken.safeTransferFrom(msg.sender, address(this), amount);
    }
    function mintForTest(address user, uint256 amount) external onlyTestController nonReentrant { _mint(user, amount); }
    function burnForTest(address user, uint256 amount) external onlyTestController nonReentrant { _burn(user, amount); }
    function pauseForTest(bool value) external onlyTestController { movementPaused = value; }
    function closeForTest() external onlyTestController nonReentrant returns (uint256) { return _closeRewardEpoch(); }
    function captureForTest(bytes32 receipt, uint256 amount) external onlyTestController nonReentrant returns (uint256) {
        return _captureRewardCash(receipt, abi.encode(amount));
    }
    function allocateForTest(bytes32 receipt, uint256[] calldata ids, uint256[] calldata amounts) external onlyTestController nonReentrant {
        _allocateRewardCash(receipt, ids, amounts);
    }
    function preEntryForTest(bytes32 receipt, address user, uint256 amount) external onlyTestController nonReentrant {
        _creditPreEntryIncome(receipt, user, amount);
    }
}

contract EpochBEMForTest is ERC20 {
    address public callback;
    bytes public callbackData;
    bool public callbackSucceeded;
    bool public taxDelivery;
    address public watchedSender;
    constructor() ERC20("TEST BEM", "TEST-BEM") { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); }
    function decimals() public pure override returns (uint8) { return 8; }
    function mint(address user, uint256 amount) external { _mint(user, amount); }
    function burn(address user, uint256 amount) external { _burn(user, amount); }
    function setCallback(address to, bytes calldata data, address sender) external { callback=to;callbackData=data;watchedSender=sender; }
    function setTax(bool value, address sender) external { taxDelivery=value;watchedSender=sender; }
    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from == watchedSender && value > 0 && from != address(0)) {
            if (taxDelivery) super._update(to, address(0), 1);
            if (callback != address(0)) (callbackSucceeded,) = callback.call(callbackData);
        }
    }
}
