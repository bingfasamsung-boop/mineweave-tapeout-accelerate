// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "miner-collateral/MinerCollateralLending.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

interface ICollateralSource {
    function TAPEOUT() external view returns (address);
    function BEHEMOTH() external view returns (address);
    function MINING() external view returns (address);
    function LENS() external view returns (address);
    function inspect(address collection, uint256 id) external view returns (uint256, bool, bool);
    function pending(address collection, uint256 id) external view returns (uint256);
}
interface ICollateralLedger {
    function bem() external view returns (address);
    function mining() external view returns (address);
    function factory() external view returns (address);
    function rescueController() external view returns (address);
    function paused() external view returns (bool);
    function seriesInfo(uint256) external view returns (address, uint256, uint256, address, bool);
    function unallocated(uint256) external view returns (uint256);
}
interface ICollateralFactory {
    function created(address) external view returns (bool);
    function ledger() external view returns (address);
    function controller() external view returns (address);
    function mining() external view returns (address);
    function bem() external view returns (address);
}
interface ICollateralRescue {
    function custodian(uint256) external view returns (address);
    function rescued(uint256) external view returns (bool);
    function externalOwner(uint256) external view returns (address);
    function factory() external view returns (address);
}
interface ICollateralCustodian {
    function ledger() external view returns (address);
    function controller() external view returns (address);
    function factory() external view returns (address);
    function mining() external view returns (address);
    function bem() external view returns (address);
    function collection() external view returns (address);
    function tokenId() external view returns (uint256);
    function series() external view returns (uint256);
}
interface ICollateralOldAdapter {
    function source() external view returns (address);
    function lens() external view returns (address);
    function tapeOut() external view returns (address);
    function behemoth() external view returns (address);
}

/// @notice Fixed BSC assets; no price feed, arbitrary series, token registration or admin.
/// Proxy implementation monitoring is additionally required OFF chain. Proxy shell
/// codehash alone cannot prove that the external mining implementation is unchanged.
contract BscMinerCollateralAdapter is IMinerCollateralAdapter {
    address public constant bem = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    address public constant ledger = 0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f;
    address public constant FACTORY = 0x152089649CbA749b8f03FA1799117a1ac2082aE4;
    address public constant RESCUE = 0x42a853Beb75296f492E8a8185daF64712635dF0c;
    address public constant OLD_ADAPTER = 0x8E3751E9A5631b2Af0b7d77AAEB0533AAFd21E91;
    address public constant TAPEOUT = 0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C;
    address public constant BEHEMOTH = 0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C;
    address public immutable source;
    bytes32 public immutable sourceHash;
    constructor(address source_) {
        require(block.chainid == 56 || block.chainid == 31337, "BSC_OR_ISOLATED_FORK_ONLY");
        require(source_.code.length > 0, "SOURCE_CODE"); source = source_; sourceHash = source_.codehash; _bindings();
    }
    function _bindings() private view {
        require(source.codehash == sourceHash && ICollateralSource(source).TAPEOUT() == TAPEOUT && ICollateralSource(source).BEHEMOTH() == BEHEMOTH, "SOURCE_BINDINGS");
        require(ICollateralSource(source).MINING() == 0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46 && ICollateralSource(source).LENS() == 0x2243Eaf4Dd308AeA7E243C06d7b95265a90b0134, "OFFICIAL_SOURCE");
        require(ledger.codehash == 0xb78663cb1c0393fad23b2b8e24c439e934426dcbde700bd797f69a9fbdba2ef0 && FACTORY.codehash == 0x96e107e4bb2aeb1ffc0ebab83b0e06506e6fb8ae4d64cb3d8292494b58cc5db0 && RESCUE.codehash == 0xac5fe1dc7bff127f009a8db8a03e99e632c5753d54e8f93b1164bdcb92ea1de9 && OLD_ADAPTER.codehash == 0xbb46f2f6da0049ffc28cce244062f26cc9b0a7396abebbc6fc79182e94cb9e00, "LEGACY_CODE_BINDINGS");
        ICollateralLedger l = ICollateralLedger(ledger); ICollateralFactory f = ICollateralFactory(FACTORY);
        require(l.bem() == bem && l.mining() == OLD_ADAPTER && l.factory() == FACTORY && l.rescueController() == RESCUE && f.ledger() == ledger && f.controller() == RESCUE && f.mining() == OLD_ADAPTER && f.bem() == bem && ICollateralRescue(RESCUE).factory() == FACTORY, "LEGACY_BINDINGS");
        ICollateralOldAdapter a = ICollateralOldAdapter(OLD_ADAPTER);
        require(a.source() == ICollateralSource(source).MINING() && a.lens() == ICollateralSource(source).LENS() && a.tapeOut() == TAPEOUT && a.behemoth() == BEHEMOTH, "OLD_SOURCE_BINDINGS");
    }
    function _asset(uint8 kind, address collection, uint256 id, uint256 quantity) private view returns (address nativeCollection, uint256 nativeId, uint256 total, address custodian) {
        require(quantity > 0 && kind <= 1, "TYPE_AND_QUANTITY");
        if (kind == 0) {
            require(quantity == 1 && (collection == TAPEOUT || collection == BEHEMOTH), "OFFICIAL_NATIVE_ONLY");
            return (collection, id, 1, address(0));
        }
        require(collection == ledger, "EXISTING_LEDGER_ONLY");
        bool redeemed; (nativeCollection, nativeId, total,, redeemed) = ICollateralLedger(ledger).seriesInfo(id);
        require(total > 0 && total <= 20 && quantity <= total && !redeemed, "ACTIVE_SERIES_ONLY");
        ICollateralRescue r = ICollateralRescue(RESCUE); custodian = r.custodian(id);
        require(!r.rescued(id) && r.externalOwner(id) == address(0), "RESCUE_QUARANTINE");
        ICollateralCustodian v = ICollateralCustodian(custodian);
        require(ICollateralFactory(FACTORY).created(custodian) && v.ledger() == ledger && v.controller() == RESCUE && v.factory() == FACTORY && v.mining() == OLD_ADAPTER && v.bem() == bem && v.collection() == nativeCollection && v.tokenId() == nativeId && v.series() == id, "EXACT_CUSTODIAN");
        require(IERC721(nativeCollection).ownerOf(nativeId) == custodian, "NATIVE_CUSTODY_REQUIRED");
    }
    function inspect(uint8 kind, address collection, uint256 id, uint256 quantity) external view returns (bytes32) {
        _bindings(); (address nativeCollection, uint256 nativeId, uint256 total, address custodian) = _asset(kind, collection, id, quantity);
        (uint256 power, bool eligible,) = ICollateralSource(source).inspect(nativeCollection, nativeId);
        require(eligible && power > 0 && (kind == 0 || !ICollateralLedger(ledger).paused()), "ORDINARY_VERIFIED_ONLY");
        return keccak256(abi.encode(block.chainid, kind, collection, id, quantity, nativeCollection, nativeId, total, custodian, power));
    }
    function income(uint8 kind, address collection, uint256 id, address holder, uint256 quantity) external view returns (uint256) {
        _bindings(); (address nativeCollection, uint256 nativeId, uint256 total, address custodian) = _asset(kind, collection, id, quantity);
        uint256 pending = ICollateralSource(source).pending(nativeCollection, nativeId);
        if (kind == 0) { require(IERC721(collection).ownerOf(id) == holder, "CURRENT_NATIVE_HOLDER"); return pending; }
        require(IERC1155(ledger).balanceOf(holder, id) == quantity, "EXACT_SHARE_HOLDER");
        uint256 gross = pending + IERC20(bem).balanceOf(custodian) + ICollateralLedger(ledger).unallocated(id);
        return Math.mulDiv(gross, quantity, total);
    }
}
