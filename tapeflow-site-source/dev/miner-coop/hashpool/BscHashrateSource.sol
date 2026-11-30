// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool/HashratePool.sol";

interface IPoolMining {
    struct Miner {address circuits;uint64 circuitId;uint32 taskId;uint32 gateCount;uint32 stateCount;uint32 depth;uint64 area;uint32 mult;uint64 since;uint8 status;address registrant;uint32 nandBurn;uint32 latchBurn;uint64 bstar;uint64 bonus;bool optimal;uint64 commitBlock;uint64 firstUnusedId;uint64 stopBlock;uint128 verifWeight;uint128 unverWeight;uint256 debt;}
    function minerKey(address,uint256) external pure returns(bytes32);
    function getMiner(bytes32) external view returns(Miner memory);
    function paused() external view returns(bool);
    function processorMultiplier(address) external view returns(uint256);
    function claim(bytes32) external;
}
interface IPoolLens {
    function pendingLive(bytes32) external view returns(uint256);
    function refsEligible(address,uint256) external view returns(bool);
}

/// @notice Official BSC ordinary verified miners only. No admin, mutable source or optimal-first admission.
/// IMPORTANT: an external proxy's implementation slot cannot be read by this contract.
/// Proxy runtime checks do NOT detect its implementation upgrades. Off-chain preflight must also
/// pin the implementation/storage slot; monitoring/dual pause is required, not an immutability promise.
contract BscHashrateSource is IHashrateSource {
    address public constant TAPEOUT=0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C;
    address public constant BEHEMOTH=0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C;
    IPoolMining public constant MINING=IPoolMining(0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46);
    IPoolLens public constant LENS=IPoolLens(0x2243Eaf4Dd308AeA7E243C06d7b95265a90b0134);
    bytes32 public constant MINING_PROXY_HASH=0xed6b710a769987f50494d713f278817992e3266e45898a990be878efc2fcbbce;
    bytes32 public constant LENS_HASH=0x35fce662c1c6d6d20139e36e99791677a9f87936b0823a2fad4fd59f462bf5cc;
    constructor(){_bindings();}
    function _bindings() private view {
        require(address(MINING).codehash==MINING_PROXY_HASH&&address(LENS).codehash==LENS_HASH,"SOURCE_RUNTIME_CHANGED");
    }
    function _collection(address collection) private pure {require(collection==TAPEOUT||collection==BEHEMOTH,"NOT_OFFICIAL_COLLECTION");}
    function inspect(address collection,uint256 id) external view returns(uint256 power,bool eligible,bool permanentlyRevoked){
        _bindings();_collection(collection);
        IPoolMining.Miner memory m=MINING.getMiner(MINING.minerKey(collection,id));
        require(m.circuits==collection&&m.circuitId==id,"MINER_IDENTITY_MISMATCH");
        power=m.verifWeight;
        // Official bundle enum: NONE=0, ACTIVE=1, REVOKED=2, COOLING=3.
        // Cooling, ineligible references, pause and read failures are NOT permanent-loss proof.
        permanentlyRevoked=m.status==2&&m.verifWeight==0&&m.unverWeight==0;
        eligible=!MINING.paused()&&m.status==1&&m.taskId>0&&power>0&&!m.optimal
            &&power==uint256(m.bstar)*m.mult&&m.mult==MINING.processorMultiplier(collection)
            &&LENS.refsEligible(collection,id);
    }
    function pending(address collection,uint256 id) external view returns(uint256){
        _bindings();_collection(collection);return LENS.pendingLive(MINING.minerKey(collection,id));
    }
    function harvest(address collection,uint256 id) external {
        _bindings();_collection(collection);require(IERC721(collection).ownerOf(id)==msg.sender,"CURRENT_POOL_ONLY");
        MINING.claim(MINING.minerKey(collection,id));
    }
}
