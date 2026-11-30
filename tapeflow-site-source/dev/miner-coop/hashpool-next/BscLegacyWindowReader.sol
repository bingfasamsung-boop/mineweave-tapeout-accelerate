// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/LegacyWindowIncome.sol";
import "hashpool-next/BscOfficialClock.sol";
import "hashpool/BscHashrateSource.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";

interface IWindowLedger is IERC1155 {
    function bem() external view returns (address);
    function mining() external view returns (address);
    function factory() external view returns (address);
    function rescueController() external view returns (address);
    function paused() external view returns (bool);
    function seriesInfo(uint256) external view returns (address, uint256, uint256, address, bool);
    function totalDistributed(uint256) external view returns (uint256);
    function unallocated(uint256) external view returns (uint256);
    function paid(uint256, address) external view returns (uint256);
    function debt(uint256, address) external view returns (uint256);
    function expected(uint256, address) external view returns (uint256);
    function claim(uint256) external returns (uint256);
    function retryPayment(uint256, address) external;
    function market() external view returns (address);
}
interface IWindowFactory {
    function created(address) external view returns (bool);
    function ledger() external view returns (address);
    function controller() external view returns (address);
    function mining() external view returns (address);
    function bem() external view returns (address);
}
interface IWindowRescue {
    function custodian(uint256) external view returns (address);
    function rescued(uint256) external view returns (bool);
    function externalOwner(uint256) external view returns (address);
    function factory() external view returns (address);
}
interface IWindowVault {
    function ledger() external view returns (address);
    function controller() external view returns (address);
    function factory() external view returns (address);
    function mining() external view returns (address);
    function bem() external view returns (address);
    function collection() external view returns (address);
    function tokenId() external view returns (uint256);
    function series() external view returns (uint256);
}
interface IWindowAdapter {
    function source() external view returns (address);
    function lens() external view returns (address);
    function tapeOut() external view returns (address);
    function behemoth() external view returns (address);
}

/// @notice Read-only, fixed EXISTING BSC MinerSharesV2 binding. No keys, mutation or custody.
/// Runtime pins are measured from BSC 129065057; release must recheck current dependencies.
contract BscLegacyWindowReader {
    address public constant BEM = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    IWindowLedger public constant LEDGER = IWindowLedger(0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f);
    IWindowFactory public constant FACTORY = IWindowFactory(0x152089649CbA749b8f03FA1799117a1ac2082aE4);
    IWindowRescue public constant RESCUE = IWindowRescue(0x42a853Beb75296f492E8a8185daF64712635dF0c);
    IWindowAdapter public constant ADAPTER = IWindowAdapter(0x8E3751E9A5631b2Af0b7d77AAEB0533AAFd21E91);
    BscHashrateSource public immutable inspector;
    constructor() { inspector = new BscHashrateSource(); _bindings(); }
    function _bindings() private view {
        require(block.chainid == 56 || block.chainid == 31337, "BSC_OR_LOCAL_FORK_ONLY");
        require(address(LEDGER).codehash == 0xb78663cb1c0393fad23b2b8e24c439e934426dcbde700bd797f69a9fbdba2ef0 && address(FACTORY).codehash == 0x96e107e4bb2aeb1ffc0ebab83b0e06506e6fb8ae4d64cb3d8292494b58cc5db0 && address(RESCUE).codehash == 0xac5fe1dc7bff127f009a8db8a03e99e632c5753d54e8f93b1164bdcb92ea1de9 && address(ADAPTER).codehash == 0xbb46f2f6da0049ffc28cce244062f26cc9b0a7396abebbc6fc79182e94cb9e00, "LEGACY_RUNTIME_CHANGED");
        require(LEDGER.bem() == BEM && LEDGER.mining() == address(ADAPTER) && LEDGER.factory() == address(FACTORY) && LEDGER.rescueController() == address(RESCUE), "LEGACY_LEDGER_BINDINGS");
        require(FACTORY.ledger() == address(LEDGER) && FACTORY.controller() == address(RESCUE) && FACTORY.mining() == address(ADAPTER) && FACTORY.bem() == BEM && RESCUE.factory() == address(FACTORY), "LEGACY_FACTORY_BINDINGS");
        require(ADAPTER.source() == address(inspector.MINING()) && ADAPTER.lens() == address(inspector.LENS()) && ADAPTER.tapeOut() == inspector.TAPEOUT() && ADAPTER.behemoth() == inspector.BEHEMOTH(), "LEGACY_ADAPTER_BINDINGS");
    }
    function read(address pool, uint256 series, uint256 officialIndex) external view returns (LegacyWindowIncome.LegacyState memory s) {
        _bindings();
        IOfficialGlobalClock clock = IOfficialGlobalClock(address(inspector.MINING()));
        require(officialIndex == clock.accVerif() && clock.lastUpdate() == block.timestamp && !clock.paused(), "LEGACY_OFFICIAL_INDEX_NOT_CURRENT");
        (address collection, uint256 tokenId, uint256 total,, bool redeemed) = LEDGER.seriesInfo(series);
        require(total > 0 && total <= 20 && !redeemed, "LEGACY_SERIES_INACTIVE");
        s.vault = RESCUE.custodian(series); IWindowVault v = IWindowVault(s.vault);
        require(s.vault.code.length > 0 && FACTORY.created(s.vault) && v.factory() == address(FACTORY) && v.ledger() == address(LEDGER) && v.controller() == address(RESCUE) && v.mining() == address(ADAPTER) && v.bem() == BEM && v.collection() == collection && v.tokenId() == tokenId && v.series() == series, "LEGACY_VAULT_BINDINGS");
        (s.wholePower, s.eligible,) = inspector.inspect(collection, tokenId);
        IPoolMining mining = inspector.MINING(); IPoolMining.Miner memory miner = mining.getMiner(mining.minerKey(collection, tokenId));
        s.sourcePaid = miner.debt; s.sourcePending = inspector.pending(collection, tokenId);
        uint256 accrued = Math.mulDiv(s.wholePower, officialIndex, 1e27);
        require(miner.unverWeight == 0 && s.sourcePaid <= accrued && s.sourcePending == accrued - s.sourcePaid, "LEGACY_NATIVE_SOURCE_MODEL");
        s.eligible = s.eligible && !LEDGER.paused() && !RESCUE.rescued(series) && RESCUE.externalOwner(series) == address(0) && IERC721(collection).ownerOf(tokenId) == s.vault;
        s.asset = keccak256(abi.encode(block.chainid, address(LEDGER), series, collection, tokenId, total, s.vault));
        s.quantity = LEDGER.balanceOf(pool, series); s.totalShares = total;
        s.vaultCash = IERC20(BEM).balanceOf(s.vault);
        s.ledgerDust = LEDGER.unallocated(series);
        s.ledgerAllocated = LEDGER.totalDistributed(series);
        s.ledgerGross = s.ledgerAllocated + s.ledgerDust + s.vaultCash;
        s.paidToPool = LEDGER.paid(series, pool); s.owedToPool = LEDGER.debt(series, pool);
    }
}
