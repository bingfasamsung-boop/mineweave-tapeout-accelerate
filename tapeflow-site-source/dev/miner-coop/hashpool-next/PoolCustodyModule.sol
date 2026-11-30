// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionNativeIncome.sol";
import "hashpool-next/ProductionLegacyIncome.sol";
import "hashpool-next/BscLegacyWindowReader.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

interface IPoolCustodyBridge {
    function custodyReadNative(address collection, uint256 tokenId) external view returns (ProductionNativeIncome.NativeState memory);
    function custodyTrackNative(address collection, uint256 tokenId) external returns (uint256, uint256);
    function custodyEndNative(uint256 position) external;
    function custodyEndLegacy(uint256 position) external;
    function custodyTrackLegacy(uint256 series) external returns (uint256, uint256);
    function custodyCollectLegacy(uint256 series) external;
    function custodyMint(address user, uint256 amount) external;
    function custodyBurn(address user, uint256 amount) external;
}

/// @notice Fixed linked code; NFTs, old shares, BEM and all storage stay at the calling pool.
/// All source targets are canonical BSC bindings. No arbitrary call, administrator or upgrade hook.
library PoolCustodyModule {
    address internal constant BEM = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    IWindowLedger internal constant LEDGER = IWindowLedger(0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f);
    IPoolMining internal constant MINING = IPoolMining(0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46);
    struct Miner { address collection; uint256 tokenId; uint256 power; address depositor; bool active; bool writtenOff; bool quarantined; uint256 expectedPower; }
    struct Expected { address collection; address from; uint256 tokenId; uint256 quantity; uint8 kind; }
    struct Store {
        uint256 next;
        uint256 totalBacking;
        mapping(uint256 => Miner) miners;
        mapping(uint256 => uint256) nativePosition;
        mapping(uint256 => uint256) legacyPosition;
        mapping(bytes32 => uint256) nativeInventory;
        mapping(uint256 => uint256) legacyInventory;
        Expected receiving;
    }
    event MinerDeposited(uint256 indexed inventory, address indexed depositor, address collection, uint256 tokenId, uint256 issuedH, uint256 position);
    event SharesDeposited(uint256 indexed inventory, address indexed depositor, uint256 indexed series, uint256 quantity, uint256 issuedH, uint256 position);
    event InventoryRedeemed(uint256 indexed inventory, address indexed holder, address indexed recipient, uint256 quantity, uint256 burnedH);
    error CustodyTerms();
    error CustodyNotDelivered();
    error CustodySourceChanged();
    error UnexpectedCustody();

    function readNative(address inspectorAddress, address collection, uint256 tokenId) external view returns (ProductionNativeIncome.NativeState memory state) {
        BscHashrateSource inspector=BscHashrateSource(inspectorAddress);
        (state.weight,state.eligible,) = inspector.inspect(collection,tokenId);
        IPoolMining.Miner memory source = MINING.getMiner(MINING.minerKey(collection,tokenId));
        state.debt=source.debt;state.eligible=state.eligible&&source.unverWeight==0;
        state.pending=inspector.pending(collection,tokenId);state.owner=IERC721(collection).ownerOf(tokenId);
    }
    function collectLegacy(uint256 series) external {
        if(LEDGER.debt(series,address(this))>0)LEDGER.retryPayment(series,address(this));
        if(LEDGER.expected(series,address(this))>0)LEDGER.claim(series);
    }

    function receive721(Store storage s, address operator, address from, uint256 tokenId) external returns (bytes4) {
        Expected memory e = s.receiving;
        require(e.kind == 1 && msg.sender == e.collection && operator == address(this) && from == e.from && tokenId == e.tokenId, UnexpectedCustody());
        delete s.receiving; return IERC721Receiver.onERC721Received.selector;
    }
    function receive1155(Store storage s, address operator, address from, uint256 tokenId, uint256 quantity) external returns (bytes4) {
        Expected memory e = s.receiving;
        require(e.kind == 2 && msg.sender == address(LEDGER) && operator == address(this) && from == e.from && tokenId == e.tokenId && quantity == e.quantity, UnexpectedCustody());
        delete s.receiving; return IERC1155Receiver.onERC1155Received.selector;
    }
    function depositNative(Store storage s, address collection, uint256 tokenId, uint256 minimumH) external returns (uint256 inventory, uint256 issuedH) {
        IPoolCustodyBridge root = IPoolCustodyBridge(address(this));
        IProductionIncomeCore(address(this)).moduleCheckpoint();
        ProductionNativeIncome.NativeState memory state = root.custodyReadNative(collection, tokenId);
        bytes32 asset = keccak256(abi.encode(collection, tokenId));
        require(state.eligible && state.owner == msg.sender && s.nativeInventory[asset] == 0, CustodyTerms());
        if (state.pending > 0) {
            uint256 beforeCash = IERC20(BEM).balanceOf(msg.sender);
            MINING.claim(MINING.minerKey(collection, tokenId));
            ProductionNativeIncome.NativeState memory afterState = root.custodyReadNative(collection, tokenId);
            require(afterState.eligible && afterState.owner == msg.sender && afterState.weight == state.weight && afterState.pending == 0 && afterState.debt - state.debt == state.pending && IERC20(BEM).balanceOf(msg.sender) - beforeCash == state.pending, CustodySourceChanged());
        }
        s.receiving = Expected(collection, msg.sender, tokenId, 1, 1);
        IERC721(collection).safeTransferFrom(msg.sender, address(this), tokenId);
        require(s.receiving.kind == 0 && IERC721(collection).ownerOf(tokenId) == address(this), CustodyNotDelivered());
        uint256 position; (position, issuedH) = root.custodyTrackNative(collection, tokenId);
        require(issuedH > 0 && issuedH >= minimumH, CustodyTerms());
        root.custodyMint(msg.sender, issuedH);
        inventory = ++s.next;
        s.miners[inventory] = Miner(collection, tokenId, issuedH, msg.sender, true, false, false, issuedH);
        s.nativePosition[inventory] = position; s.nativeInventory[asset] = inventory; s.totalBacking += issuedH;
        emit MinerDeposited(inventory, msg.sender, collection, tokenId, issuedH, position);
    }
    function redeemNative(Store storage s, uint256 inventory, address recipient, uint256 maximumH) external returns (uint256 burnedH) {
        Miner storage m = s.miners[inventory];
        require(m.active && !m.writtenOff && !m.quarantined && m.collection != address(LEDGER) && recipient != address(0) && recipient != address(this), CustodyTerms());
        burnedH = m.power; require(burnedH <= maximumH, CustodyTerms());
        IPoolCustodyBridge root = IPoolCustodyBridge(address(this));
        root.custodyEndNative(s.nativePosition[inventory]); root.custodyBurn(msg.sender, burnedH);
        m.active = false; s.totalBacking -= burnedH;
        delete s.nativeInventory[keccak256(abi.encode(m.collection, m.tokenId))];
        IERC721(m.collection).safeTransferFrom(address(this), recipient, m.tokenId);
        require(IERC721(m.collection).ownerOf(m.tokenId) == recipient, CustodyNotDelivered());
        emit InventoryRedeemed(inventory, msg.sender, recipient, 1, burnedH);
    }
    function depositShares(Store storage s, uint256 series, uint256 quantity, uint256 minimumH) external returns (uint256 inventory, uint256 issuedH) {
        require(quantity > 0 && LEDGER.balanceOf(msg.sender, series) >= quantity, CustodyTerms());
        IProductionIncomeCore core = IProductionIncomeCore(address(this)); IPoolCustodyBridge root = IPoolCustodyBridge(address(this));
        core.moduleCheckpoint(); inventory = s.legacyInventory[series]; uint256 oldPower;
        if (inventory != 0) {
            Miner storage old = s.miners[inventory]; require(old.active && !old.quarantined && !old.writtenOff, CustodyTerms());
            oldPower = old.power; root.custodyEndLegacy(s.legacyPosition[inventory]);
        }
        uint256 beforeCash = IERC20(BEM).balanceOf(address(this));
        uint256 beforePaid = LEDGER.paid(series, address(this)); uint256 beforeQuantity = LEDGER.balanceOf(address(this), series);
        // Reject unsolicited quantities, rather than giving their backing to the next depositor.
        require((inventory != 0) == (beforeQuantity > 0), CustodySourceChanged());
        s.receiving = Expected(address(LEDGER), msg.sender, series, quantity, 2);
        LEDGER.safeTransferFrom(msg.sender, address(this), series, quantity, "");
        require(s.receiving.kind == 0 && LEDGER.balanceOf(address(this), series) == beforeQuantity + quantity, CustodyNotDelivered());
        if (inventory == 0) {
            root.custodyCollectLegacy(series);
            uint256 prior = LEDGER.paid(series, address(this)) - beforePaid;
            require(IERC20(BEM).balanceOf(address(this)) - beforeCash == prior, CustodySourceChanged());
            if (prior > 0) {
                bytes32 receipt = keccak256(abi.encode(address(this), "legacy-pre-entry", series, msg.sender, beforePaid, beforePaid + prior));
                core.moduleRecordCash(receipt, prior); core.moduleCreditPrior(receipt, msg.sender, prior);
            }
        } else require(LEDGER.paid(series, address(this)) == beforePaid, CustodySourceChanged());
        uint256 position; uint256 combined; (position, combined) = root.custodyTrackLegacy(series);
        require(combined > oldPower, CustodyTerms()); issuedH = combined - oldPower;
        require(issuedH >= minimumH, CustodyTerms()); root.custodyMint(msg.sender, issuedH);
        if (inventory == 0) { inventory = ++s.next; s.legacyInventory[series] = inventory; }
        s.miners[inventory] = Miner(address(LEDGER), series, combined, msg.sender, true, false, false, combined);
        s.legacyPosition[inventory] = position; s.totalBacking += issuedH;
        emit SharesDeposited(inventory, msg.sender, series, quantity, issuedH, position);
    }
    function redeemShares(Store storage s, uint256 inventory, uint256 quantity, address recipient, uint256 maximumH) external returns (uint256 burnedH) {
        Miner storage m = s.miners[inventory];
        require(m.active && !m.quarantined && !m.writtenOff && m.collection == address(LEDGER) && recipient != address(0) && recipient != address(this), CustodyTerms());
        uint256 oldQuantity = LEDGER.balanceOf(address(this), m.tokenId);
        require(quantity > 0 && quantity <= oldQuantity, CustodyTerms());
        (, , uint256 total,, bool redeemed) = LEDGER.seriesInfo(m.tokenId); require(total > 0 && !redeemed, CustodyTerms());
        IPoolCustodyBridge root = IPoolCustodyBridge(address(this)); root.custodyEndLegacy(s.legacyPosition[inventory]);
        // Read the immutable whole power from the ended position, not from a caller's quote.
        uint256 wholePower = ICustodyLegacyPosition(address(this)).legacyPositions(s.legacyPosition[inventory]).wholePower;
        uint256 remainingPower = Math.mulDiv(wholePower * 1e18, oldQuantity - quantity, total);
        burnedH = m.power - remainingPower; require(burnedH > 0 && burnedH <= maximumH, CustodyTerms());
        root.custodyBurn(msg.sender, burnedH); uint256 beforePaid = LEDGER.paid(m.tokenId, address(this));
        LEDGER.safeTransferFrom(address(this), recipient, m.tokenId, quantity, "");
        require(LEDGER.paid(m.tokenId, address(this)) == beforePaid && LEDGER.balanceOf(address(this), m.tokenId) == oldQuantity - quantity, CustodySourceChanged());
        s.totalBacking -= burnedH; m.power = remainingPower; m.expectedPower = remainingPower;
        if (quantity == oldQuantity) { m.active = false; delete s.legacyInventory[m.tokenId]; }
        else { (uint256 position, uint256 check) = root.custodyTrackLegacy(m.tokenId); require(check == remainingPower, CustodySourceChanged()); s.legacyPosition[inventory] = position; }
        emit InventoryRedeemed(inventory, msg.sender, recipient, quantity, burnedH);
    }
}
interface ICustodyLegacyPosition { function legacyPositions(uint256 id) external view returns (ProductionLegacyIncome.LegacyPosition memory); }
