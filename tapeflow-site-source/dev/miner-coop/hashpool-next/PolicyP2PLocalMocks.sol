// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/PolicyP2PLending.sol";

/// @notice Explicit artificial prices for isolated 31337 testing only, not a deployed price source.
contract PolicyRiskPricesForTest is IPolicyRiskPrices {
    address public immutable bem;
    address public immutable usdt;
    uint256 public low = 1e18;
    uint256 public high = 1e18;
    uint64 public timestamp;
    bool public broken;
    constructor(address b, address u) { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); bem = b; usdt = u; }
    function set(uint256 a, uint256 b, uint64 stamp, bool failure) external { low = a; high = b; timestamp = stamp; broken = failure; }
    function riskQuote(uint256 amount) external view returns (uint256, uint256, uint64) {
        require(!broken, "TEST_RISK_UNAVAILABLE");
        return (Math.mulDiv(amount, low, 1e8), Math.mulDiv(amount, high, 1e8), timestamp == 0 ? uint64(block.timestamp) : timestamp);
    }
}

/// @notice Prefunded exact token movements and failure modes. Never a production swap adapter.
contract PolicySwapForTest is IPolicyBemSwap {
    using SafeERC20 for IERC20;
    address public immutable bem;
    address public immutable usdt;
    uint256 public output = 60e18;
    uint256 public inputBps = 10000;
    bool public broken;
    bool public lie;
    bool public ignoreMinimum;
    address public callback;
    bytes public callbackData;
    bool public callbackSucceeded;
    constructor(address b, address u) { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); bem = b; usdt = u; }
    function configure(uint256 out, uint256 takeBps, bool fail, bool wrongReturn, bool ignore) external {
        output = out; inputBps = takeBps; broken = fail; lie = wrongReturn; ignoreMinimum = ignore;
    }
    function setCallback(address target, bytes calldata data) external { callback = target; callbackData = data; }
    function swapAll(uint256 amount, uint256 minimum, uint256 deadline) external returns (uint256) {
        require(!broken && block.timestamp <= deadline, "TEST_SWAP_FAILED");
        require(ignoreMinimum || output >= minimum, "TEST_SLIPPAGE");
        IERC20(bem).safeTransferFrom(msg.sender, address(this), Math.mulDiv(amount, inputBps, 10000));
        if (callback != address(0)) (callbackSucceeded,) = callback.call(callbackData);
        if (output > 0) IERC20(usdt).safeTransfer(msg.sender, output);
        return lie ? output + 1 : output;
    }
}
