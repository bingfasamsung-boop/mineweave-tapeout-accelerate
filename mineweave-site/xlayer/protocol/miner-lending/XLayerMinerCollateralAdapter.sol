// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IMinerCollateralAdapter} from "./XLayerMinerLending.sol";
import {IFabMining} from "FabMiningSource.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface ISource {
    function eligible(address,uint256) external view returns(bool);
    function pending(address,uint256) external view returns(uint256);
    function originKey(address,uint256) external view returns(bytes32);
}
interface IFabBinding {
    function COLLECTION() external view returns(address);
    function REWARD() external view returns(address);
    function MINING() external view returns(address);
    function LENS() external view returns(address);
}
interface IFabProcessorPower {
    function processorMultiplier(address collection) external view returns(uint256);
}
interface IRigBinding {
    function voucher() external view returns(address);
    function admissionSigner() external view returns(address);
    function termsSupported() external view returns(bool);
}
interface IRigPower {
    function rigs(uint256) external view returns(address,uint64,uint256,uint256);
}
interface IXSeries {
    function bem() external view returns(address);
    function mining() external view returns(address);
    function factory() external view returns(address);
    function rescueController() external view returns(address);
    function paused() external view returns(bool);
    function seriesInfo(uint256) external view returns(address,uint256,uint256,address,bool);
    function unallocated(uint256) external view returns(uint256);
    function seriesOrigin(uint256) external view returns(bytes32);
    function activeOrigin(bytes32) external view returns(uint256);
}
interface IXFactory {
    function ledger() external view returns(address);
    function controller() external view returns(address);
    function bem() external view returns(address);
    function mining() external view returns(address);
    function created(address) external view returns(bool);
}
interface IXRescue {
    function factory() external view returns(address);
    function custodian(uint256) external view returns(address);
    function rescued(uint256) external view returns(bool);
    function externalOwner(uint256) external view returns(address);
}
interface IXVault {
    function ledger() external view returns(address);
    function controller() external view returns(address);
    function factory() external view returns(address);
    function collection() external view returns(address);
    function tokenId() external view returns(uint256);
    function series() external view returns(uint256);
    function received() external view returns(bool);
}

/// Each instance is bound to a single reviewed X Layer ledger, source and reward family.
contract XLayerMinerCollateralAdapter is IMinerCollateralAdapter {
    address constant FAB_RIG = 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6;
    address constant BEM_RIG = 0x9cfc959cd42B2e1d39a0d850c528210E818AE520;
    address constant FAB = 0x72F349B1Eee7833B26f8C81a8410775A4e231ed2;
    address constant BEM = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    address public immutable collection;
    address public immutable ledger;
    address public immutable source;
    address public immutable bem;
    IXFactory public immutable factory;
    IXRescue public immutable rescue;
    bytes32 public immutable sourceHash;
    bytes32 public immutable ledgerHash;

    error Binding();
    error NoMinerRight();
    error BadCustody();

    constructor(address nft, address shares, bytes32 reviewedLedgerHash, bytes32 reviewedSourceHash, address attestor) {
        if(block.chainid!=196 || (nft!=FAB_RIG && nft!=BEM_RIG) || nft.code.length==0 ||
            shares.code.length==0 || shares.codehash!=reviewedLedgerHash) revert Binding();
        collection=nft; ledger=shares; ledgerHash=reviewedLedgerHash; sourceHash=reviewedSourceHash;
        IXSeries l=IXSeries(shares);
        source=l.mining(); bem=nft==FAB_RIG ? FAB : BEM;
        if(source.code.length==0 || source.codehash!=reviewedSourceHash || l.bem()!=bem) revert Binding();
        factory=IXFactory(l.factory()); rescue=IXRescue(l.rescueController());
        if(factory.ledger()!=shares || factory.controller()!=address(rescue) || factory.bem()!=bem ||
            factory.mining()!=source || rescue.factory()!=address(factory)) revert Binding();
        if(nft==FAB_RIG) {
            IFabBinding f=IFabBinding(source);
            if(attestor!=address(0) || f.COLLECTION()!=nft || f.REWARD()!=bem ||
                f.MINING()!=0x4F6A2312D80753BdAFd35DDB1Bf4BB14C43F8265 ||
                f.LENS()!=0xE566F9F6F20C19e2AfbD0BB9028A2517d55Bf5F5) revert Binding();
        } else {
            IRigBinding r=IRigBinding(source);
            if(attestor==address(0) || r.admissionSigner()!=attestor || r.voucher()!=nft || r.termsSupported()) revert Binding();
        }
    }

    function _underlying(uint8 kind,address token,uint256 id,uint256 amount) private view
        returns(uint256 nativeId,uint256 total,address vault) {
        if(source.codehash!=sourceHash || ledger.codehash!=ledgerHash) revert Binding();
        if(kind==0 && token==collection && amount==1) return (id,1,address(0));
        if(kind!=1 || token!=ledger || amount==0) revert NoMinerRight();
        IXSeries l=IXSeries(ledger);
        (address nft,uint256 underlyingId,uint256 count,,bool redeemed)=l.seriesInfo(id);
        if(nft!=collection || count==0 || count>20 || amount>count || redeemed ||
            rescue.rescued(id) || rescue.externalOwner(id)!=address(0)) revert NoMinerRight();
        vault=rescue.custodian(id);
        IXVault v=IXVault(vault);
        if(!factory.created(vault) || v.ledger()!=ledger || v.controller()!=address(rescue) ||
            v.factory()!=address(factory) || v.collection()!=collection || v.tokenId()!=underlyingId ||
            v.series()!=id || !v.received() || IERC721(nft).ownerOf(underlyingId)!=vault) revert BadCustody();
        return (underlyingId,count,vault);
    }

    function inspect(uint8 kind,address token,uint256 id,uint256 amount) external view returns(bytes32) {
        (uint256 nativeId,uint256 count,address vault)=_underlying(kind,token,id,amount);
        // For RigVoucher this calls the adapter's short-lived BSC admission and X Layer payee checks.
        if(!ISource(source).eligible(collection,nativeId)) revert NoMinerRight();
        bytes32 origin=ISource(source).originKey(collection,nativeId);
        if(origin==bytes32(0)) revert NoMinerRight();
        if(kind==1 && (IXSeries(ledger).paused() || IXSeries(ledger).seriesOrigin(id)!=origin ||
            IXSeries(ledger).activeOrigin(origin)!=id)) revert NoMinerRight();
        uint256 power;
        if(collection==FAB_RIG) {
            IFabMining m=IFabMining(IFabBinding(source).MINING());
            IFabMining.Miner memory miner=m.getMiner(m.minerKey(collection,nativeId));
            // The holder's boost can reset at transfer. Bind only verified base power that follows this NFT.
            power=uint256(miner.bstar)*miner.mult;
            if(miner.mult!=IFabProcessorPower(address(m)).processorMultiplier(collection)
                || uint256(miner.verifWeight)<power*100) revert NoMinerRight();
        } else (,,,power)=IRigPower(collection).rigs(nativeId);
        if(power==0) revert NoMinerRight();
        return keccak256(abi.encode(block.chainid,address(this),kind,token,id,amount,origin,nativeId,count,vault,power));
    }

    function income(uint8 kind,address token,uint256 id,address holder,uint256 amount) external view returns(uint256) {
        (uint256 nativeId,uint256 count,address vault)=_underlying(kind,token,id,amount);
        // Unposted BSC rewards never enter a destination-side balance. Returning collateral
        // does not require a new attestation after the loan was funded.
        uint256 pending=ISource(source).pending(collection,nativeId);
        if(kind==0) {
            if(IERC721(collection).ownerOf(id)!=holder) revert BadCustody();
            return pending;
        }
        if(IERC1155(ledger).balanceOf(holder,id)!=amount) revert BadCustody();
        return Math.mulDiv(pending+IERC20(bem).balanceOf(vault)+IXSeries(ledger).unallocated(id),amount,count);
    }
}
