// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscPooledHComposition.sol";

/// @notice LOCAL fork integration. Real custody/readers, SYNTHETIC loss and emergency proofs.
/// NEVER a production pool, final two-controller implementation or mainnet deployment target.
contract BscPooledHCompositionLocalHarness is BscPooledHComposition {
    address public immutable tester;
    bytes32 private acceptedTestLoss;
    bool private testEmergencyReady;
    mapping(bytes32=>bool) private testPrimaryUnavailable;
    constructor(address clock_,address inspector_,address reader_) BscPooledHComposition(clock_,inspector_,reader_) {
        require(block.chainid==31337,"LOCAL_TEST_CHAIN_ONLY");tester=msg.sender;
    }
    modifier onlyTester() { require(msg.sender==tester,"TESTER_ONLY");_; }
    function configureTestPause(bool value) external onlyTester { controllerPaused=value; }
    function _assertBackingLoss(uint256,bytes32 context,uint256,uint256) internal view override { require(context==acceptedTestLoss&&context!=bytes32(0),"SYNTHETIC_LOSS_PROOF_ONLY"); }
    function startTestLoss(uint256 inventory,bytes32 context) external onlyTester nonReentrant {
        require(!lossActive()&&context!=bytes32(0),"TEST_LOSS_TERMS");
        PoolCustodyModule.Miner storage m=custody.miners[inventory];
        require(m.active&&!m.quarantined&&!m.writtenOff&&m.collection!=address(legacy),"TEST_NATIVE_LOSS_ONLY");
        // Settle and end while this test asset is still healthy. This is NOT a proof that a revoked
        // or unreadable real asset can use this path; production needs an independent lifecycle proof.
        _endNative(custody.nativePosition[inventory]);
        acceptedTestLoss=context;_startVerifiedLoss(m.power,context);delete acceptedTestLoss;
        custody.totalBacking-=m.power;m.active=false;m.writtenOff=true;
    }
    function _emergencyIntegrationReady() internal view override returns(bool) { return testEmergencyReady; }
    function _primaryAttributionUnavailable(bytes32 receipt) internal view override returns(bool) { return testPrimaryUnavailable[receipt]; }
    function configureTestEmergency(bytes32 receipt,bool ready,bool unavailable) external onlyTester {
        testEmergencyReady=ready;testPrimaryUnavailable[receipt]=unavailable;
    }
    function captureRegisterEmergencyTest(bytes32 receipt,uint256 amount,bytes32 sourceIdentity,uint256 earliest,uint256 latest,bytes32 evidence) external onlyTester nonReentrant {
        uint256 beforeCash=rewardToken.balanceOf(address(this));
        SafeERC20.safeTransferFrom(rewardToken,msg.sender,address(this),amount);
        require(rewardToken.balanceOf(address(this))-beforeCash==amount,"EXACT_TEST_CASH");
        IProductionIncomeCore(address(this)).moduleRecordCash(receipt,amount);
        _registerUnresolvedIncome(receipt,address(rewardToken),sourceIdentity,keccak256(abi.encode("SYNTHETIC_NOT_SOURCE_PROOF",receipt)),earliest,latest,evidence);
    }
    function resolveEmergencyPrimaryTest(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts,bytes32 evidence) external onlyTester nonReentrant { _resolveIncomeByChainProof(receipt,ids,amounts,evidence); }
}
