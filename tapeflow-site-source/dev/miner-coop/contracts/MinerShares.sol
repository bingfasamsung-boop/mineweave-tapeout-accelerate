// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Supply.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "MinerCustody.sol";
import "MinerCertificateMetadata.sol";

contract MinerShares is ERC1155Supply, ReentrancyGuard {
    error OriginAlreadyLocked();
    error CustodyRebindInvalid();
    error HarvestOrAmountUnavailable();
    using SafeERC20 for IERC20;
    uint256 public constant MAX_SHARES = 20;
    uint256 public constant MAX_BATCH = 4;
    uint256 public constant HARVEST_GAS_LIMIT = 1000000;
    uint256 public constant DISTRIBUTION_GAS_BASE = 1400000;
    uint256 public constant PAYMENT_GAS_BUDGET = 160000;
    address public immutable platform;
    IERC20 public immutable bem;
    IMiningSource public immutable mining;
    VaultFactory public immutable factory;
    MinerRescueController public immutable rescueController;
    MinerCertificateMetadata public immutable certificateMetadata;
    address public campaign;
    bool public paused;
    bool private distributing;
    uint256 public nextSeries = 1;
    struct Series { address collection; uint256 tokenId; uint256 total; address originator; bool redeemed; }
    mapping(uint256 => Series) public seriesInfo;
    mapping(bytes32 => uint256) public activeSeries;
    mapping(bytes32 => uint256) public activeOrigin;
    mapping(uint256 => bytes32) public seriesOrigin;
    mapping(uint256 => address[]) private owners;
    mapping(uint256 => uint256) public unallocated;
    mapping(uint256 => mapping(address => uint256)) public debt;
    mapping(uint256 => mapping(address => uint256)) public paid;
    mapping(uint256 => address) public redemptionOwner;
    mapping(uint256 => uint256) public emergencyBemCredited;
    mapping(uint256 => uint256) public totalDistributed;
    mapping(uint256 => mapping(address => uint256)) public primaryRemaining;
    uint256 public bemLiability;
    event SeriesCreated(uint256 indexed series, address collection, uint256 tokenId, uint256 shares, address vault);
    event Distribution(uint256 indexed series, address indexed caller, uint256 harvested, uint256 allocated, uint256 dust);
    event Payment(uint256 indexed series, address indexed to, uint256 amount, bool delivered);
    event BatchResult(uint256 indexed series, bool success, bytes reason);
    event Redeemed(uint256 indexed series, address indexed owner);
    event EmergencyBemCredited(uint256 indexed series,address indexed recoverySafe,uint256 amount);
    constructor(address platform_, address bem_, address mining_, address factory_, address rescue_) ERC1155("tapeflow-local://miner/{id}") {
        require(platform_!=address(0)&&IERC20Metadata(bem_).decimals()==8&&mining_.code.length>0&&factory_.code.length>0&&rescue_.code.length>0,"INVALID_SYSTEM_CONFIG");
        platform = platform_; bem = IERC20(bem_); mining = IMiningSource(mining_); factory = VaultFactory(factory_); rescueController = MinerRescueController(rescue_);
        certificateMetadata=new MinerCertificateMetadata();
    }
    function uri(uint256 id) public view override returns(string memory) { Series storage s=seriesInfo[id]; require(s.total>0,"UNKNOWN_SERIES"); return certificateMetadata.render(id,s.collection,s.tokenId,s.total); }
    function configureCampaign(address value) external { require(msg.sender == platform && campaign == address(0) && value != address(0), "CONFIG_ONCE"); campaign = value; }
    function setPaused(bool value) external { require(msg.sender == platform, "PLATFORM_ONLY"); paused = value; }
    function holders(uint256 id) external view returns (address[] memory) { return owners[id]; }
    function lockMiner(address collection, uint256 tokenId, uint256 total) external nonReentrant returns (uint256 id) {
        require(!paused && total > 0 && total <= MAX_SHARES && mining.eligible(collection, tokenId), "INELIGIBLE_OR_SHARES");
        require(activeSeries[keccak256(abi.encode(collection, tokenId))] == 0, "DUPLICATE_MINER");
        id = nextSeries;
        address vault = factory.create(collection, tokenId, id);
        IERC721(collection).safeTransferFrom(msg.sender, vault, tokenId);
        address[] memory beneficiaries = new address[](1); beneficiaries[0] = msg.sender;
        uint256[] memory quantities = new uint256[](1); quantities[0] = total;
        _activate(id, vault, total, beneficiaries, quantities, msg.sender);
        primaryRemaining[id][msg.sender] = total;
    }
    function activateCampaign(address vault, uint256 total, address[] calldata beneficiaries, uint256[] calldata quantities, address originator) external nonReentrant returns (uint256 id) {
        require(msg.sender == campaign, "CAMPAIGN_ONLY");
        id = nextSeries; _activate(id, vault, total, beneficiaries, quantities, originator);
    }
    function _activate(uint256 id, address vault, uint256 total, address[] memory beneficiaries, uint256[] memory quantities, address originator) internal {
        require(!paused && total > 0 && total <= MAX_SHARES && beneficiaries.length == quantities.length && beneficiaries.length <= total, "BAD_SERIES");
        MinerVault v = MinerVault(vault);
        require(factory.created(vault) && v.series() == id && v.ledger() == address(this) && mining.eligible(address(v.collection()), v.tokenId()), "BAD_VAULT");
        bytes32 key = keccak256(abi.encode(address(v.collection()), v.tokenId()));
        require(activeSeries[key] == 0 && v.collection().ownerOf(v.tokenId()) == vault, "NOT_UNIQUE_OR_NOT_LOCKED");
        bytes32 origin=_originKey(address(v.collection()),v.tokenId());if(activeOrigin[origin]!=0)revert OriginAlreadyLocked();activeOrigin[origin]=id;seriesOrigin[id]=origin;
        seriesInfo[id] = Series(address(v.collection()), v.tokenId(), total, originator, false);
        activeSeries[key] = id; nextSeries++;
        rescueController.register(id, vault);
        uint256 sum;
        for (uint256 i; i < beneficiaries.length; ++i) { require(beneficiaries[i] != address(0) && quantities[i] > 0, "BAD_OWNER"); sum += quantities[i]; _mint(beneficiaries[i], id, quantities[i], ""); }
        require(sum == total, "SUPPLY_MISMATCH"); emit SeriesCreated(id, address(v.collection()), v.tokenId(), total, vault);
    }
    function expected(uint256 id, address who) public view returns (uint256) {
        Series memory s = seriesInfo[id];
        if (s.total == 0 || s.redeemed || balanceOf(who, id) == 0) return 0;
        uint256 gross = unallocated[id];
        gross += bem.balanceOf(rescueController.custodian(id));
        if(rescueController.externalOwner(id)==address(0)) try mining.pending(s.collection, s.tokenId) returns(uint256 p) { gross += p; } catch {}
        return gross * balanceOf(who, id) / s.total;
    }
    function claim(uint256 id) external nonReentrant returns(uint256 allocated) { return _claim(id, msg.sender, 0); }
    function claimFor(uint256 id, address caller, uint256 personalMinimum) external nonReentrant returns(uint256 allocated) {
        require(msg.sender == address(this), "SELF_ONLY"); return _claim(id, caller, personalMinimum);
    }
    function claimBatch(uint256[] calldata ids, uint256 personalMinimum) external {
        require(ids.length > 0 && ids.length <= MAX_BATCH, "BATCH_LIMIT");
        uint256 requiredGas=300000;
        for(uint256 i;i<ids.length;++i) requiredGas+=DISTRIBUTION_GAS_BASE+owners[ids[i]].length*PAYMENT_GAS_BUDGET+100000;
        require(gasleft()>=requiredGas,"BATCH_GAS_REQUIRED");
        for (uint256 i; i < ids.length; ++i) {
            bool duplicate;
            for(uint256 j; j < i; ++j) if(ids[j] == ids[i]) duplicate = true;
            if(duplicate) { emit BatchResult(ids[i], false, bytes("DUPLICATE")); continue; }
            uint256 budget=DISTRIBUTION_GAS_BASE+owners[ids[i]].length*PAYMENT_GAS_BUDGET+100000;
            try this.claimFor{gas:budget}(ids[i], msg.sender, personalMinimum) { emit BatchResult(ids[i], true, ""); }
            catch(bytes memory reason) { emit BatchResult(ids[i], false, reason); }
        }
    }
    function _claim(uint256 id, address caller, uint256 minimum) internal returns(uint256 allocated) {
        Series memory s = seriesInfo[id];
        require(!paused && !rescueController.rescued(id) && !s.redeemed && balanceOf(caller, id) > 0, "NOT_ACTIVE_HOLDER");
        require(expected(id, caller) > 0 && expected(id, caller) >= minimum, "BELOW_BEM_THRESHOLD");
        require(gasleft()>=DISTRIBUTION_GAS_BASE+owners[id].length*PAYMENT_GAS_BUDGET,"DISTRIBUTION_GAS_REQUIRED");
        distributing = true;
        // Snapshot before any external call; transfers are locked during collection and payout.
        address[] memory recipients = owners[id];
        uint256[] memory units = new uint256[](recipients.length);
        for(uint256 i; i < recipients.length; ++i) units[i] = balanceOf(recipients[i], id);
        uint256 beforeBalance = bem.balanceOf(address(this));
        try MinerVault(rescueController.custodian(id)).harvest{gas:HARVEST_GAS_LIMIT}() {} catch {if(unallocated[id]==0)revert HarvestOrAmountUnavailable();}
        uint256 received = bem.balanceOf(address(this)) - beforeBalance;
        bemLiability += received; unallocated[id] += received;
        uint256 gross = unallocated[id];
        uint256 actualPersonal=gross*balanceOf(caller,id)/s.total;
        if(actualPersonal==0||actualPersonal<minimum)revert HarvestOrAmountUnavailable(); // even minimum 0 requires actual positive BEM
        for(uint256 i; i < recipients.length; ++i) {
            uint256 amount = gross * units[i] / s.total;
            if(amount == 0) continue;
            allocated += amount; debt[id][recipients[i]] += amount;
        }
        require(allocated > 0, "NO_DISTRIBUTABLE_BEM");
        unallocated[id] -= allocated; totalDistributed[id] += allocated;
        for(uint256 i; i < recipients.length; ++i) _pay(id, recipients[i]);
        distributing = false;
        emit Distribution(id, caller, received, allocated, unallocated[id]);
    }
    function deliver(address to, uint256 amount) external {
        require(msg.sender == address(this), "SELF_ONLY");
        uint256 beforeBalance = bem.balanceOf(to); uint256 beforeOwn = bem.balanceOf(address(this));
        bem.safeTransfer(to, amount);
        require(bem.balanceOf(to) - beforeBalance == amount && beforeOwn - bem.balanceOf(address(this)) == amount, "NON_STANDARD_BEM");
    }
    function _pay(uint256 id, address to) internal {
        uint256 amount = debt[id][to]; if(amount == 0) return;
        debt[id][to] = 0;
        try this.deliver{gas:120000}(to, amount) { bemLiability -= amount; paid[id][to] += amount; emit Payment(id, to, amount, true); }
        catch { debt[id][to] = amount; emit Payment(id, to, amount, false); }
    }
    function retryPayment(uint256 id, address beneficiary) external nonReentrant { require(debt[id][beneficiary] > 0, "NO_DEBT"); distributing = true; _pay(id, beneficiary); distributing = false; }
    /// @notice Old-vault BEM is explicitly recovered, separately from the NFT rescue. No unbounded history loop.
    function recoverOldVaultBem(uint256 id, address vault) external nonReentrant {
        require(factory.created(vault) && MinerVault(vault).ledger() == address(this) && MinerVault(vault).series() == id && (seriesInfo[id].redeemed || vault != rescueController.custodian(id)), "NOT_OLD_VAULT");
        uint256 beforeBalance = bem.balanceOf(address(this));
        MinerVault(vault).sweepRecordedBem();
        uint256 received = bem.balanceOf(address(this)) - beforeBalance; bemLiability += received;
        if(seriesInfo[id].redeemed) { debt[id][redemptionOwner[id]] += received; _pay(id,redemptionOwner[id]); }
        else unallocated[id] += received;
    }
    /// @notice Only a recorded, approved evacuation receiver may return its actual BEM. No fake credit.
    function creditEmergencyBem(uint256 id,uint256 amount) external nonReentrant {
        require(rescueController.isRecoveryOwner(id,msg.sender)&&amount>0,"RECOVERY_SAFE_ONLY");
        uint256 beforeBalance=bem.balanceOf(address(this));
        bem.safeTransferFrom(msg.sender,address(this),amount);
        require(bem.balanceOf(address(this))-beforeBalance==amount,"EXACT_BEM_CREDIT_REQUIRED");
        bemLiability+=amount; emergencyBemCredited[id]+=amount;
        if(seriesInfo[id].redeemed){debt[id][redemptionOwner[id]]+=amount;distributing=true;_pay(id,redemptionOwner[id]);distributing=false;}
        else unallocated[id]+=amount;
        emit EmergencyBemCredited(id,msg.sender,amount);
    }
    function redeem(uint256 id) external nonReentrant { _redeem(id,msg.sender); }
    function _originKey(address collection,uint256 tokenId) internal view returns(bytes32){try IOriginSource(address(mining)).originKey(collection,tokenId) returns(bytes32 key){require(key!=bytes32(0),"EMPTY_ORIGIN");return key;}catch{return keccak256(abi.encode(block.chainid,collection,tokenId));}}
    function rebindCustody(uint256 id,address vault) external nonReentrant {
        if(msg.sender!=address(rescueController)||!rescueController.rescued(id)||seriesInfo[id].redeemed||!factory.created(vault))revert CustodyRebindInvalid();
        MinerVault v=MinerVault(vault);address collection=address(v.collection());uint256 tokenId=v.tokenId();Series storage s=seriesInfo[id];
        bytes32 key=keccak256(abi.encode(collection,tokenId));
        if(v.series()!=id||v.ledger()!=address(this)||v.collection().ownerOf(tokenId)!=vault||!mining.eligible(collection,tokenId)||_originKey(collection,tokenId)!=seriesOrigin[id]||(activeSeries[key]!=0&&activeSeries[key]!=id))revert CustodyRebindInvalid();
        activeSeries[keccak256(abi.encode(s.collection,s.tokenId))]=0;activeSeries[key]=id;s.collection=collection;s.tokenId=tokenId;
    }
    function redeemTo(uint256 id,address recipient) external nonReentrant { require(recipient!=address(0),"RECIPIENT_REQUIRED"); _redeem(id,recipient); }
    function _redeem(uint256 id,address recipient) internal {
        Series storage s = seriesInfo[id];
        require(!s.redeemed && s.total > 0 && balanceOf(msg.sender, id) == s.total && !rescueController.rescued(id), "ALL_SHARES_REQUIRED");
        distributing = true;
        uint256 beforeBalance = bem.balanceOf(address(this));
        address vault = rescueController.custodian(id);
        // Upstream failure does not prevent full-share redemption.
        try MinerVault(vault).harvest{gas:HARVEST_GAS_LIMIT}() {} catch {}
        try MinerVault(vault).sweepRecordedBem() {} catch {}
        uint256 received = bem.balanceOf(address(this)) - beforeBalance;
        bemLiability += received;
        debt[id][msg.sender] += unallocated[id] + received; unallocated[id] = 0;
        s.redeemed = true; redemptionOwner[id] = msg.sender; activeSeries[keccak256(abi.encode(s.collection, s.tokenId))] = 0;
        activeOrigin[seriesOrigin[id]]=0;
        distributing = false; _burn(msg.sender, id, s.total); distributing = true;
        MinerVault(vault).release(recipient); _pay(id, msg.sender); distributing = false;
        emit Redeemed(id, msg.sender);
    }
    function _update(address from, address to, uint256[] memory ids, uint256[] memory values) internal override {
        require(!distributing, "DISTRIBUTION_LOCK");
        if(from != address(0) && to != address(0)) {
            require(!paused, "BUSINESS_PAUSED");
            for(uint256 i; i < ids.length; ++i) require(!rescueController.rescued(ids[i]), "RESCUE_QUARANTINE");
        }
        super._update(from, to, ids, values);
        for(uint256 i; i < ids.length; ++i) {
            uint256 id = ids[i];
            if(from != address(0) && from != to) {
                uint256 primary = primaryRemaining[id][from];
                primaryRemaining[id][from] = primary > values[i] ? primary - values[i] : 0;
                if(balanceOf(from,id) == 0) { address[] storage list = owners[id]; for(uint256 j; j < list.length; ++j) if(list[j] == from) { list[j] = list[list.length-1]; list.pop(); break; } }
            }
            if(to != address(0) && balanceOf(to,id) > 0) {
                bool exists; for(uint256 j; j < owners[id].length; ++j) if(owners[id][j] == to) exists = true;
                if(!exists) owners[id].push(to);
                require(owners[id].length <= MAX_SHARES, "HOLDER_LIMIT");
            }
        }
    }
}
