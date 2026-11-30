// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/PoolLifecycleModule.sol";
interface INativeRescueBridge {
    function rescueSyncNative(uint256 position) external returns(uint256);
}
/// @notice Two-approved exact NFT evacuation and strict same-source restoration. H stays
/// frozen outside custody; already funded claims remain live. No H mint/burn or arbitrary BEM
/// withdrawal. Old ERC1155 units NEVER leave this root: their physical NFT retains the old
/// fixed dual-control rescue process and original ledger recovery rules.
library PoolNativeRescueModule {
    using SafeERC20 for IERC20;
    address private constant BEM=0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    address private constant LEDGER=0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f;
    IPoolMining private constant MINING=IPoolMining(0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46);
    bytes32 private constant SOURCE_PROXY_HASH=0xed6b710a769987f50494d713f278817992e3266e45898a990be878efc2fcbbce;
    struct Rescue { address destination; uint256 position; uint256 debtAtEvacuation; bool sourceMarkerAvailable; bool open; }
    struct Store { mapping(uint256=>Rescue) items; }
    event NativeEvacuated(uint256 indexed inventory,address indexed destination,uint256 position,uint256 debtAtEvacuation,bool sourceMarkerAvailable);
    event NativeRestored(uint256 indexed inventory,address indexed destination,uint256 returnedCash,uint256 recognizedCash);
    error RescueUnavailable(); error RescueIncomeReview(); error RescueExactCash();
    function _root() private view returns(IPoolLifecycleBridge) { return IPoolLifecycleBridge(address(this)); }
    function context(PoolCustodyModule.Store storage custody,uint256 inventory,address destination) public view returns(bytes32) {
        PoolCustodyModule.Miner storage m=custody.miners[inventory];
        require(destination!=address(0)&&destination!=address(this)&&m.collection!=LEDGER,RescueUnavailable());
        return keccak256(abi.encode(PoolLifecycleModule.context(custody,inventory),destination,destination.codehash));
    }
    function evacuate(Store storage s,PoolCustodyModule.Store storage custody,uint256 inventory,address destination,bytes32 expectedContext) public {
        require(context(custody,inventory,destination)==expectedContext&&!s.items[inventory].open,RescueUnavailable());
        PoolCustodyModule.Miner storage m=custody.miners[inventory];uint256 position=custody.nativePosition[inventory];
        ProductionNativeIncome.NativePosition memory p=_root().nativePositions(position);
        require(p.active&&p.collection==m.collection&&p.tokenId==m.tokenId&&p.weight*1e18==m.power&&IERC721(m.collection).ownerOf(m.tokenId)==address(this),RescueUnavailable());
        uint256 debt=p.recognizedDebt;bool available;
        // Evacuation must NOT require a functioning upstream index, claim or pending reader.
        // If even the bounded paid-marker read is unavailable, destination accepts the
        // conservative obligation to cover the entire not-yet-recognized source cash on return.
        if(address(MINING).codehash==SOURCE_PROXY_HASH){
            try MINING.getMiner{gas:120000}(keccak256(abi.encodePacked(m.collection,m.tokenId))) returns(IPoolMining.Miner memory state){
                if(state.circuits==m.collection&&state.circuitId==m.tokenId&&state.debt>=debt){debt=state.debt;available=true;}
            }catch{}
        }
        s.items[inventory]=Rescue(destination,position,debt,available,true);m.quarantined=true;
        IERC721(m.collection).safeTransferFrom(address(this),destination,m.tokenId);
        require(IERC721(m.collection).ownerOf(m.tokenId)==destination,RescueUnavailable());
        emit NativeEvacuated(inventory,destination,position,debt,available);
    }
    function restore(Store storage s,PoolCustodyModule.Store storage custody,uint256 inventory) public returns(uint256 returnedCash) {
        Rescue storage r=s.items[inventory];PoolCustodyModule.Miner storage m=custody.miners[inventory];
        require(r.open&&msg.sender==r.destination&&m.active&&m.quarantined&&!m.writtenOff&&custody.nativePosition[inventory]==r.position,RescueUnavailable());
        ProductionNativeIncome.NativePosition memory p=_root().nativePositions(r.position);
        uint256 index=IProductionIncomeCore(address(this)).moduleCheckpoint();
        ProductionNativeIncome.NativeState memory state=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
        uint256 accrued=Math.mulDiv(p.weight,index,1e27);
        require(p.active&&state.owner==r.destination&&state.eligible&&state.weight==p.weight&&state.debt>=r.debtAtEvacuation&&state.debt<=accrued&&state.pending==accrued-state.debt,RescueIncomeReview());
        if(state.pending>0){
            uint256 beforeOwner=IERC20(BEM).balanceOf(r.destination);MINING.claim(MINING.minerKey(m.collection,m.tokenId));
            ProductionNativeIncome.NativeState memory afterState=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
            require(afterState.owner==r.destination&&afterState.eligible&&afterState.weight==p.weight&&afterState.pending==0&&afterState.debt==accrued&&IERC20(BEM).balanceOf(r.destination)-beforeOwner==state.pending,RescueExactCash());
        }
        returnedCash=accrued-r.debtAtEvacuation;
        if(returnedCash>0){uint256 beforeCash=IERC20(BEM).balanceOf(address(this));IERC20(BEM).safeTransferFrom(r.destination,address(this),returnedCash);require(IERC20(BEM).balanceOf(address(this))-beforeCash==returnedCash,RescueExactCash());}
        custody.receiving=PoolCustodyModule.Expected(m.collection,r.destination,m.tokenId,1,1);
        IERC721(m.collection).safeTransferFrom(r.destination,address(this),m.tokenId);
        require(custody.receiving.kind==0&&IERC721(m.collection).ownerOf(m.tokenId)==address(this),RescueUnavailable());
        uint256 recognized=INativeRescueBridge(address(this)).rescueSyncNative(r.position);
        // Same active source lifetime and historical H ownership, never an operator-entered
        // period. Current exact debt proves the full interval; unknown/changed models fail closed.
        require(recognized==accrued-p.recognizedDebt,RescueIncomeReview());
        r.open=false;m.quarantined=false;emit NativeRestored(inventory,msg.sender,returnedCash,recognized);
    }
}
