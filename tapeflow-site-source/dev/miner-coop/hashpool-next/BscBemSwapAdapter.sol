// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ICanonicalPancakeRouter {
    struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }
    function factory() external view returns (address);
    function exactInputSingle(ExactInputSingleParams calldata) external payable returns (uint256);
}
interface ICanonicalPancakeFactory { function getPool(address, address, uint24) external view returns (address); }

/// @notice Candidate exact-input adapter, no administrator, arbitrary path or arbitrary recipient.
/// Fully consumes the CALLER's approved BEM and returns its actual USDT output only to that caller.
/// Does not authorize loan delivery or guarantee debt coverage. Mainnet integration remains gated.
contract BscBemSwapAdapter is ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public constant bem = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    address public constant usdt = 0x55d398326f99059fF775485246999027B3197955;
    address public constant ROUTER = 0x1b81D678ffb9C0263b24A97847620C99d213eB14;
    address public constant FACTORY = 0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865;
    uint24 public immutable fee;
    address public immutable pool;
    bytes32 public immutable routerHash;
    bytes32 public immutable poolHash;
    constructor(uint24 fee_) {
        require(block.chainid == 56 || block.chainid == 31337, "BSC_OR_LOCAL_FORK_ONLY");
        require(fee_ == 100 || fee_ == 10000, "REVIEWED_FEE_ONLY");
        require(ROUTER.code.length > 0 && ICanonicalPancakeRouter(ROUTER).factory() == FACTORY, "CANONICAL_ROUTER");
        fee = fee_; pool = ICanonicalPancakeFactory(FACTORY).getPool(bem, usdt, fee_);
        require(pool.code.length > 0, "CANONICAL_POOL");
        routerHash = ROUTER.codehash; poolHash = pool.codehash;
    }
    function swapAll(uint256 amount, uint256 minimumUsdt, uint256 deadline) external nonReentrant returns (uint256 received) {
        require(amount > 0 && minimumUsdt > 0 && deadline >= block.timestamp && deadline <= block.timestamp + 5 minutes, "REVIEWED_SWAP_LIMITS");
        require(ROUTER.codehash == routerHash && pool.codehash == poolHash, "SWAP_RUNTIME_CHANGED");
        IERC20 input = IERC20(bem); IERC20 output = IERC20(usdt);
        uint256 beforeInput = input.balanceOf(address(this)); uint256 beforeUserInput = input.balanceOf(msg.sender);
        uint256 beforeOutput = output.balanceOf(address(this)); uint256 beforeUserOutput = output.balanceOf(msg.sender);
        input.safeTransferFrom(msg.sender, address(this), amount);
        require(input.balanceOf(address(this)) - beforeInput == amount && beforeUserInput - input.balanceOf(msg.sender) == amount, "EXACT_SWAP_INPUT");
        input.forceApprove(ROUTER, amount);
        uint256 quotedReturn = ICanonicalPancakeRouter(ROUTER).exactInputSingle(ICanonicalPancakeRouter.ExactInputSingleParams(bem, usdt, fee, address(this), deadline, amount, minimumUsdt, 0));
        input.forceApprove(ROUTER, 0);
        received = output.balanceOf(address(this)) - beforeOutput;
        require(received >= minimumUsdt && received == quotedReturn && input.balanceOf(address(this)) == beforeInput, "EXACT_SWAP_OUTPUT");
        output.safeTransfer(msg.sender, received);
        require(output.balanceOf(address(this)) == beforeOutput && output.balanceOf(msg.sender) - beforeUserOutput == received, "EXACT_SWAP_DELIVERY");
    }
}
