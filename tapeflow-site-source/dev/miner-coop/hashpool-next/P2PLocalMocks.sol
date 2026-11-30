// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

contract LoanTokenForTest is ERC20 {
    uint8 private immutable places;
    bool public tax;
    bool public rejectTransfers;
    address public callback;
    bytes public callbackData;
    bool public reentered;
    constructor(uint8 places_) ERC20("LOCAL TEST TOKEN", "TEST") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); places = places_;
    }
    function decimals() public view override returns (uint8) { return places; }
    function mint(address to, uint256 amount) external { _mint(to, amount); }
    function burn(address from, uint256 amount) external { _burn(from, amount); }
    function configure(bool tax_, bool reject_, address callback_, bytes calldata data) external {
        tax = tax_; rejectTransfers = reject_; callback = callback_; callbackData = data;
    }
    function _update(address from, address to, uint256 amount) internal override {
        require(!rejectTransfers || from == address(0), "TEST_TOKEN_PAUSED");
        super._update(from, to, amount);
        if (from != address(0) && to != address(0) && amount > 0) {
            if (tax) super._update(to, address(0), 1);
            if (callback != address(0)) (reentered,) = callback.call(callbackData);
        }
    }
}

contract LoanHForTest is FundedHRewards {
    using SafeERC20 for IERC20;
    address public immutable bem;
    bool public paused;
    uint256 public lossEpoch;
    uint256 public index;
    constructor(address bem_) FundedHRewards(bem_, "LOCAL TEST H", "TEST-H") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); bem = bem_;
    }
    function _yieldIndex() internal view override returns (uint256) { return index; }
    function _ownershipChangeAllowed() internal view override returns (bool) { return !paused; }
    function _collectYield(bytes memory context) internal override { rewardToken.safeTransferFrom(msg.sender, address(this), abi.decode(context,(uint256))); }
    function mint(address to, uint256 amount) external nonReentrant { _mint(to, amount); }
    function setPaused(bool value) external { paused = value; }
    function lossForTest(address from, uint256 amount) external nonReentrant { _burn(from, amount); lossEpoch++; }
    function tick(uint256 value) external { index = value; }
    function close() external nonReentrant { _closeRewardEpoch(); }
    function fund(bytes32 receipt, uint256 epoch, uint256 amount) external nonReentrant {
        _captureRewardCash(receipt, abi.encode(amount));
        uint256[] memory ids = new uint256[](1); ids[0] = epoch;
        uint256[] memory amounts = new uint256[](1); amounts[0] = amount;
        _allocateRewardCash(receipt, ids, amounts);
    }
}

/// @notice Artificial price input for LOCAL tests only, not a production price source.
contract BemOracleForTest {
    address public immutable bem;
    address public immutable usdt;
    uint256 public price = 1e18;
    uint64 public timestamp;
    bool public broken;
    constructor(address bem_, address usdt_) { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); bem=bem_; usdt=usdt_; }
    function set(uint256 price_, uint64 timestamp_, bool broken_) external { price=price_; timestamp=timestamp_; broken=broken_; }
    function quote(uint256 amount) external view returns (uint256, uint64) {
        require(!broken, "TEST_PRICE_UNAVAILABLE");
        return (Math.mulDiv(amount, price, 1e8), timestamp == 0 ? uint64(block.timestamp) : timestamp);
    }
}

/// @notice A contract borrower with a deliberate token callback, synthetic chain only.
contract OfferCallbackActorForTest {
    address public target;
    bytes public data;
    bool public attempted;
    bool public succeeded;
    bytes public result;
    constructor() { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); }
    function execute(address target_, bytes calldata data_) external returns (bytes memory value) {
        (bool ok, bytes memory returned) = target_.call(data_); require(ok, "TEST_EXECUTION_FAILED"); return returned;
    }
    function configure(address target_, bytes calldata data_) external { target = target_; data = data_; }
    function onTokenCallback() external { attempted = true; (succeeded, result) = target.call(data); }
}
