// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/PoolCustodyModule.sol";

interface IPoolLifecycleBridge {
    function inspector() external view returns(address);
    function legacyReader() external view returns(address);
    function nativePositions(uint256 id) external view returns(ProductionNativeIncome.NativePosition memory);
    function legacyPositions(uint256 id) external view returns(ProductionLegacyIncome.LegacyPosition memory);
    function lifecycleStartLoss(uint256 amount,bytes32 context) external;
}

/// @notice Compiler-linked canonical proof/lifecycle implementation. No actor-selected source,
/// amount, epoch, beneficiary or external withdrawal. Reset/unknown source accounting fails closed.
library PoolLifecycleModule {
    address private constant BEM=0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    IWindowLedger private constant LEDGER=IWindowLedger(0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f);
    IWindowFactory private constant FACTORY=IWindowFactory(0x152089649CbA749b8f03FA1799117a1ac2082aE4);
    IWindowRescue private constant RESCUE=IWindowRescue(0x42a853Beb75296f492E8a8185daF64712635dF0c);
    address private constant ADAPTER=0x8E3751E9A5631b2Af0b7d77AAEB0533AAFd21E91;
    struct Proof { bytes32 context; uint256 amount; uint256 index; uint256 supply; }
    struct Store { Proof pending; }
    event BackingLossProved(uint256 indexed inventory,bytes32 indexed context,uint256 amount,uint256 index,bool legacyShares);
    error InvalidLifecycle(); error NotPermanentLoss(); error SourceIncomeUnresolved(); error RevokedPendingIncome(); error LegacyBindingsChanged();
    function _root() private view returns(IPoolLifecycleBridge) { return IPoolLifecycleBridge(address(this)); }
    function context(PoolCustodyModule.Store storage custody,uint256 inventory) public view returns(bytes32) {
        PoolCustodyModule.Miner storage m=custody.miners[inventory];require(m.active&&!m.writtenOff&&!m.quarantined&&m.power>0,InvalidLifecycle());
        return keccak256(abi.encode(block.chainid,address(this),inventory,m.collection,m.tokenId,m.power,custody.nativePosition[inventory],custody.legacyPosition[inventory],custody.totalBacking));
    }
    function assertPending(Store storage s,uint256 amount,bytes32 ctx,uint256 index,uint256 supply) public view {
        Proof storage p=s.pending;require(ctx!=bytes32(0)&&p.context==ctx&&p.amount==amount&&p.index==index&&p.supply==supply,InvalidLifecycle());
    }
    function _revoked(address collection,uint256 tokenId,address expectedOwner) private view returns(uint256 debt) {
        BscHashrateSource source=BscHashrateSource(_root().inspector());
        (uint256 weight,bool eligible,bool revoked)=source.inspect(collection,tokenId);
        require(!eligible&&revoked&&weight==0&&IERC721(collection).ownerOf(tokenId)==expectedOwner,NotPermanentLoss());
        // The pinned official Lens uses MAX_UINT for inactive miners. It is NOT a
        // balance or zero. A permanent source revocation independently proves the
        // end of backing; retirement preserves ONLY the already-paid marker and
        // recorded cash. Never extrapolate the old power beyond that marker.
        uint256 pending=source.pending(collection,tokenId);
        require(pending==0||pending==type(uint256).max,RevokedPendingIncome());
        IPoolMining mining=source.MINING();debt=mining.getMiner(mining.minerKey(collection,tokenId)).debt;
    }
    function _legacyState(uint256 position) private view returns(ProductionLegacyIncome.LegacyState memory s) {
        ProductionLegacyIncome.LegacyPosition memory p=_root().legacyPositions(position);
        require(p.ledger==address(LEDGER)&&p.quantity>0,InvalidLifecycle());
        require(address(LEDGER).codehash==0xb78663cb1c0393fad23b2b8e24c439e934426dcbde700bd797f69a9fbdba2ef0&&address(FACTORY).codehash==0x96e107e4bb2aeb1ffc0ebab83b0e06506e6fb8ae4d64cb3d8292494b58cc5db0&&address(RESCUE).codehash==0xac5fe1dc7bff127f009a8db8a03e99e632c5753d54e8f93b1164bdcb92ea1de9&&ADAPTER.codehash==0xbb46f2f6da0049ffc28cce244062f26cc9b0a7396abebbc6fc79182e94cb9e00,LegacyBindingsChanged());
        (address collection,uint256 tokenId,uint256 total,,bool redeemed)=LEDGER.seriesInfo(p.series);s.vault=RESCUE.custodian(p.series);
        IWindowVault v=IWindowVault(s.vault);BscHashrateSource source=BscHashrateSource(_root().inspector());
        require(!redeemed&&total>0&&total<=20&&!RESCUE.rescued(p.series)&&RESCUE.externalOwner(p.series)==address(0)&&s.vault==p.vault&&FACTORY.created(s.vault),LegacyBindingsChanged());
        require(LEDGER.bem()==BEM&&LEDGER.mining()==ADAPTER&&LEDGER.factory()==address(FACTORY)&&LEDGER.rescueController()==address(RESCUE)&&FACTORY.ledger()==address(LEDGER)&&FACTORY.controller()==address(RESCUE)&&FACTORY.mining()==ADAPTER&&FACTORY.bem()==BEM&&RESCUE.factory()==address(FACTORY),LegacyBindingsChanged());
        require(v.ledger()==address(LEDGER)&&v.factory()==address(FACTORY)&&v.controller()==address(RESCUE)&&v.mining()==ADAPTER&&v.bem()==BEM,LegacyBindingsChanged());
        IWindowAdapter a=IWindowAdapter(ADAPTER);require(a.source()==address(source.MINING())&&a.lens()==address(source.LENS())&&a.tapeOut()==source.TAPEOUT()&&a.behemoth()==source.BEHEMOTH(),LegacyBindingsChanged());
        s.asset=keccak256(abi.encode(block.chainid,address(LEDGER),p.series,collection,tokenId,total,s.vault));
        require(v.collection()==collection&&v.tokenId()==tokenId&&v.series()==p.series&&s.asset==p.asset,LegacyBindingsChanged());
        s.sourcePaid=_revoked(collection,tokenId,s.vault);
        s.sourcePending=source.pending(collection,tokenId); // retain the opaque sentinel, never invent zero
        s.wholePower=p.wholePower;
        s.quantity=LEDGER.balanceOf(address(this),p.series);s.totalShares=total;
        s.vaultCash=IERC20(IProductionIncomeCore(address(this)).rewardToken()).balanceOf(s.vault);
        s.ledgerDust=LEDGER.unallocated(p.series);s.ledgerAllocated=LEDGER.totalDistributed(p.series);
        s.ledgerGross=s.ledgerAllocated+s.ledgerDust+s.vaultCash;
        s.paidToPool=LEDGER.paid(p.series,address(this));s.owedToPool=LEDGER.debt(p.series,address(this));
        s.eligible=true; // ONLY a proved revoked-state retirement reader, never ordinary admission.
    }
    function beginLoss(Store storage s,PoolCustodyModule.Store storage custody,NativeIncomeModule.Store storage nativeData,LegacyIncomeModule.Store storage legacyData,uint256 inventory,bytes32 expectedContext) public {
        require(s.pending.context==bytes32(0)&&context(custody,inventory)==expectedContext,InvalidLifecycle());
        IProductionIncomeCore core=IProductionIncomeCore(address(this));uint256 index=core.moduleCheckpoint();
        PoolCustodyModule.Miner storage m=custody.miners[inventory];uint256 amount=m.power;
        if(m.collection==address(LEDGER)){
            uint256 id=custody.legacyPosition[inventory];ProductionLegacyIncome.LegacyState memory state=_legacyState(id);
            // Existing vault cash/ledger allocations must be settled under the unchanged old
            // rules first. A failed read or unknown old amount never becomes a zero balance.
            LegacyIncomeModule.retireVerifiedLoss(legacyData,id,index,state);
        } else {
            uint256 id=custody.nativePosition[inventory];ProductionNativeIncome.NativePosition memory p=_root().nativePositions(id);
            uint256 debt=_revoked(m.collection,m.tokenId,address(this));
            require(p.active&&p.collection==m.collection&&p.tokenId==m.tokenId&&p.weight*1e18==amount&&debt==p.recognizedDebt,SourceIncomeUnresolved());
            NativeIncomeModule.retireVerifiedLoss(nativeData,id,index,debt);
        }
        s.pending=Proof(expectedContext,amount,index,core.totalSupply());_root().lifecycleStartLoss(amount,expectedContext);delete s.pending;
        custody.totalBacking-=amount;m.active=false;m.writtenOff=true;
        // Keep inventory identity occupied after write-off. No new depositor may mint H
        // against a still-revoked asset, reuse the old lifetime, or take old debt receipts.
        emit BackingLossProved(inventory,expectedContext,amount,index,m.collection==address(LEDGER));
    }
    function checkInventory(PoolCustodyModule.Store storage custody,uint256 inventory,uint256 index) public view {
        PoolCustodyModule.Miner storage m=custody.miners[inventory];if(!m.active)return;
        require(!m.writtenOff&&!m.quarantined,InvalidLifecycle());
        if(m.collection==address(LEDGER)){
            ProductionLegacyIncome.LegacyPosition memory p=_root().legacyPositions(custody.legacyPosition[inventory]);
            // ABI matches the fixed production reader. Its source/old-vault graph is pinned.
            (bool ok,bytes memory data)=_root().legacyReader().staticcall(abi.encodeWithSignature("read(address,uint256,uint256)",address(this),m.tokenId,index));
            require(ok,InvalidLifecycle());ProductionLegacyIncome.LegacyState memory state=abi.decode(data,(ProductionLegacyIncome.LegacyState));
            require(p.active&&state.eligible&&state.asset==p.asset&&state.vault==p.vault&&state.quantity==p.quantity&&state.totalShares==p.totalShares&&state.wholePower==p.wholePower&&Math.mulDiv(p.wholePower*1e18,p.quantity,p.totalShares)==m.power&&state.sourcePaid>=p.sourcePaid&&state.ledgerGross>=p.ledgerGross&&state.ledgerAllocated>=p.ledgerAllocated&&state.paidToPool>=p.accountedPaid&&state.paidToPool+state.owedToPool>=p.accountedAllocated,InvalidLifecycle());
        }else{
            ProductionNativeIncome.NativePosition memory p=_root().nativePositions(custody.nativePosition[inventory]);
            ProductionNativeIncome.NativeState memory state=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
            uint256 accrued=Math.mulDiv(p.weight,index,1e27);
            require(p.active&&state.owner==address(this)&&state.eligible&&state.weight==p.weight&&state.weight*1e18==m.power&&state.debt>=p.recognizedDebt&&state.debt<=accrued&&state.pending==accrued-state.debt,InvalidLifecycle());
        }
    }
    function recoverLegacy(PoolCustodyModule.Store storage custody,LegacyIncomeModule.Store storage data,uint256 inventory) public returns(uint256 amount) {
        PoolCustodyModule.Miner storage m=custody.miners[inventory];require(!m.active&&m.writtenOff&&m.collection==address(LEDGER),InvalidLifecycle());
        ProductionLegacyIncome.LegacyState memory beforeState=_legacyState(custody.legacyPosition[inventory]);
        uint256 beforeCash=IERC20(IProductionIncomeCore(address(this)).rewardToken()).balanceOf(address(this));
        if(beforeState.owedToPool>0)LEDGER.retryPayment(m.tokenId,address(this));
        ProductionLegacyIncome.LegacyState memory afterState=_legacyState(custody.legacyPosition[inventory]);
        require(IERC20(IProductionIncomeCore(address(this)).rewardToken()).balanceOf(address(this))-beforeCash==afterState.paidToPool-beforeState.paidToPool,SourceIncomeUnresolved());
        return LegacyIncomeModule.recoverRetiredCash(data,custody.legacyPosition[inventory],afterState);
    }
}
