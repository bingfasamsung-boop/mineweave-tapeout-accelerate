// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;

import "../CollateralPrices.sol";
import "@openzeppelin/contracts/utils/introspection/IERC165.sol";

// ABI subset of Chainlink Client.sol, IRouterClient and IAny2EVMMessageReceiverV2.
library BemLane {
    uint64 internal constant BSC = 11344663589394136015;
    uint64 internal constant XLAYER = 3016212468291539606;
    address internal constant SOURCE_ROUTER = 0x34B03Cb9086d7D758AC55af71584F81A598759FE;
    address internal constant DEST_ROUTER = 0xF2b6Cb7867EB5502C3249dD37D7bc1Cc148e5232;
    address internal constant TOKEN = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    address internal constant CASH = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant ORACLE = 0xEECcf577a948E385466b38ab199Dbd4BbD0f4BbC;
    bytes32 internal constant SCHEMA = keccak256("MineWeave.BscBemUsdtBounds.56.196.v1");
    struct Amount { address token; uint256 amount; }
    struct Outgoing {bytes receiver; bytes data; Amount[] tokenAmounts; address feeToken; bytes extraArgs;}
    struct Incoming {bytes32 messageId; uint64 sourceChainSelector; bytes sender; bytes data; Amount[] destTokenAmounts;}
    struct Report {bytes32 schema; address token; address cash; uint64 sourceBlock; uint64 observedAt; uint128 low; uint128 high;}
}
interface IBemRouter {
    function isChainSupported(uint64 selector) external view returns(bool);
    function getFee(uint64 selector, BemLane.Outgoing calldata message) external view returns(uint256);
    function ccipSend(uint64 selector, BemLane.Outgoing calldata message) external payable returns(bytes32);
}
interface IBscRisk {
    function bem() external view returns(address);
    function usdt() external view returns(address);
    function riskQuote(uint256 amount) external view returns(uint256,uint256,uint64);
}
interface IBemCcipReceive {
    function ccipReceive(BemLane.Incoming calldata message) external;
}
interface IBemCcipFinality is IBemCcipReceive {
    function getCCVsAndFinalityConfig(uint64, bytes calldata) external view returns(address[] memory,address[] memory,uint8,bytes4);
}

/// Anyone may fund their own report. No caller supplies prices, dates, router or target.
contract BscBemReportSender {
    address public immutable receiver;
    bytes32 public immutable sourceHash;
    uint64 public lastPublishedBlock;
    event Sent(bytes32 indexed messageId,uint64 sourceBlock,uint64 observedAt,uint256 fee);

    constructor(address destination, bytes32 auditedSourceHash) {
        require(block.chainid == 56 && destination != address(0), "SENDER_CHAIN_OR_PEER");
        require(BemLane.ORACLE.code.length > 0 && BemLane.ORACLE.codehash == auditedSourceHash, "RISK_RUNTIME");
        IBscRisk oracle = IBscRisk(BemLane.ORACLE);
        require(oracle.bem() == BemLane.TOKEN && oracle.usdt() == BemLane.CASH, "BSC_PAIR");
        require(IERC20Metadata(BemLane.TOKEN).decimals() == 8 && IERC20Metadata(BemLane.CASH).decimals() == 18, "BSC_UNITS");
        require(IBemRouter(BemLane.SOURCE_ROUTER).isChainSupported(BemLane.XLAYER), "LANE");
        receiver = destination;
        sourceHash = auditedSourceHash;
    }
    function _make() private view returns(BemLane.Outgoing memory m, uint64 observedAt) {
        require(BemLane.ORACLE.codehash == sourceHash && block.number <= type(uint64).max, "SOURCE_CHANGED");
        (uint256 low,uint256 high,uint64 time) = IBscRisk(BemLane.ORACLE).riskQuote(1e8);
        XLayerAssets.fresh(time);
        require(low > 0 && high >= low && high <= type(uint128).max, "BSC_BOUNDS");
        BemLane.Report memory r = BemLane.Report(BemLane.SCHEMA,BemLane.TOKEN,BemLane.CASH,uint64(block.number),time,uint128(low),uint128(high));
        m.receiver = abi.encode(receiver);
        m.data = abi.encode(r);
        m.tokenAmounts = new BemLane.Amount[](0);
        m.extraArgs = abi.encodeWithSelector(bytes4(0x181dcf10),uint256(150000),true);
        return (m,time);
    }
    function fee() external view returns(uint256) {
        (BemLane.Outgoing memory message,) = _make();
        return IBemRouter(BemLane.SOURCE_ROUTER).getFee(BemLane.XLAYER,message);
    }
    function publish(uint16 minimumSecondsLeft) external payable returns(bytes32 id) {
        require(block.number > lastPublishedBlock, "ALREADY_SENT");
        (BemLane.Outgoing memory message,uint64 observedAt) = _make();
        require(block.timestamp - observedAt + minimumSecondsLeft <= 300, "VALIDITY_MARGIN");
        IBemRouter router = IBemRouter(BemLane.SOURCE_ROUTER);
        uint256 cost = router.getFee(BemLane.XLAYER,message);
        require(msg.value >= cost, "MESSAGE_FEE");
        lastPublishedBlock = uint64(block.number);
        id = router.ccipSend{value:cost}(BemLane.XLAYER,message);
        if(msg.value > cost) {
            (bool refunded,) = msg.sender.call{value:msg.value-cost}("");
            require(refunded,"REFUND");
        }
        emit Sent(id,uint64(block.number),observedAt,cost);
    }
}

/// Authenticated BSC-USDT values per 1 BEM; denomination and source time are preserved.
contract XBemReportReceiver is IERC165, IBemCcipFinality {
    address public immutable sender;
    uint128 public low;
    uint128 public high;
    uint64 public observedAt;
    uint64 public sourceBlock;
    event Received(bytes32 indexed messageId,uint64 sourceBlock,uint64 observedAt);

    constructor(address sourceSender) {
        require(block.chainid == 196 && sourceSender != address(0) && BemLane.DEST_ROUTER.code.length > 0, "RECEIVER_CHAIN_OR_PEER");
        sender = sourceSender;
    }
    function supportsInterface(bytes4 id) external pure returns(bool) {
        return id == type(IERC165).interfaceId || id == type(IBemCcipReceive).interfaceId || id == type(IBemCcipFinality).interfaceId;
    }
    function getCCVsAndFinalityConfig(uint64,bytes calldata) external pure returns(address[] memory,address[] memory,uint8,bytes4) {
        // Chainlink defaults: lane committee verifier and WAIT_FOR_FINALITY_FLAG.
        return (new address[](0),new address[](0),0,bytes4(0));
    }
    function ccipReceive(BemLane.Incoming calldata m) external {
        require(msg.sender == BemLane.DEST_ROUTER && m.sourceChainSelector == BemLane.BSC, "ROUTER_OR_CHAIN");
        require(keccak256(m.sender) == keccak256(abi.encode(sender)) && m.destTokenAmounts.length == 0, "PEER_OR_TOKENS");
        require(m.data.length == 224, "REPORT_SIZE");
        BemLane.Report memory r = abi.decode(m.data,(BemLane.Report));
        require(r.schema == BemLane.SCHEMA && r.token == BemLane.TOKEN && r.cash == BemLane.CASH, "REPORT_PAIR");
        XLayerAssets.fresh(r.observedAt);
        require(r.sourceBlock > sourceBlock && r.observedAt >= observedAt, "OLD_REPORT");
        require(r.low > 0 && r.high >= r.low, "REPORT_BOUNDS");
        (low,high,observedAt,sourceBlock) = (r.low,r.high,r.observedAt,r.sourceBlock);
        emit Received(m.messageId,r.sourceBlock,r.observedAt);
    }
    function unitRange() external view returns(uint128,uint128,uint64) {
        XLayerAssets.fresh(observedAt);
        return (low,high,observedAt);
    }
}
