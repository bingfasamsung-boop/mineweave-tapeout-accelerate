// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "MinerCustody.sol";

interface ITapeOutMining {
    struct Miner { address circuits; uint64 circuitId; uint32 taskId; uint32 gateCount; uint32 stateCount; uint32 depth; uint64 area; uint32 mult; uint64 since; uint8 status; address registrant; uint32 nandBurn; uint32 latchBurn; uint64 bstar; uint64 bonus; bool optimal; uint64 commitBlock; uint64 firstUnusedId; uint64 stopBlock; uint128 verifWeight; uint128 unverWeight; uint256 debt; }
    function minerKey(address circuits,uint256 circuitId) external pure returns(bytes32);
    function getMiner(bytes32 key) external view returns(Miner memory);
    function claim(bytes32 key) external;
    function paused() external view returns(bool);
}
interface ITapeOutLens {
    function pendingLive(bytes32 key) external view returns(uint256);
    function refsEligible(address circuits,uint256 circuitId) external view returns(bool);
}
/// @notice Pinned protocol ABI adapter. Not deployed on mainnet by this local project.
contract TapeOutMiningAdapter is IMiningSource {
    address public immutable tapeOut;
    address public immutable behemoth;
    ITapeOutMining public immutable source;
    ITapeOutLens public immutable lens;
    constructor(address tapeOut_,address behemoth_,address source_,address lens_) { tapeOut=tapeOut_; behemoth=behemoth_; source=ITapeOutMining(source_); lens=ITapeOutLens(lens_); }
    function minerKey(address collection,uint256 tokenId) public pure returns(bytes32) { return keccak256(abi.encodePacked(collection,tokenId)); }
    function eligible(address collection,uint256 tokenId) external view returns(bool) {
        if(collection != tapeOut && collection != behemoth) return false;
        ITapeOutMining.Miner memory m = source.getMiner(source.minerKey(collection,tokenId));
        return !source.paused() && m.circuits == collection && m.circuitId == tokenId && m.status == 1 && m.taskId > 0 && m.verifWeight > 0 && !m.optimal && lens.refsEligible(collection,tokenId);
    }
    function pending(address collection,uint256 tokenId) external view returns(uint256) { return lens.pendingLive(source.minerKey(collection,tokenId)); }
    function claim(address collection,uint256 tokenId) external { require(IERC721(collection).ownerOf(tokenId) == msg.sender,"CURRENT_VAULT_ONLY"); source.claim(source.minerKey(collection,tokenId)); }
}
