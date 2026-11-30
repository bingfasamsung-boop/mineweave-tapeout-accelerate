'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

// Keep the reviewed base pool and ledger bridge in the parent workspace. The FAB
// child binds one freshly-created bridge and verifies backing again after custody moves.
function hashrateSources(root) {
  const source = file => fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');
  const edit = (text, from, to) => { assert.equal(text.split(from).length,2,from);return text.replace(from,to); };
  let pool = edit(source('hashpool/HashratePool.sol'),
    'function configureShareBridge(address value) external {','function configureShareBridge(address value) public virtual {');
  pool = edit(pool, 'ERC20("TapeFlow Hashrate","H")', 'ERC20("MineWeave FAB Hashrate","H")');
  pool = edit(pool, 'require(collection!=address(shareBridge),"USE_SHARE_DEPOSIT");',
    'require(address(shareBridge)!=address(0)&&collection!=address(shareBridge),"USE_CONFIGURED_SHARE_BRIDGE");');
  const nativeReceived = 'require(!expectingNFT&&IERC721(collection).ownerOf(tokenId)==address(this),"NFT_NOT_RECEIVED");';
  pool = edit(pool,nativeReceived,nativeReceived+'\n        { (uint256 settled,bool valid,) = _inspect(collection, tokenId); require(valid && settled == p, "CUSTODY_POWER_CHANGED"); }');
  const sharesReceived = 'require(IERC721(bridge).ownerOf(tokenId)==address(this)&&minerSlot[_key(bridge,tokenId)]==0,"SHARE_COLLATERAL_NOT_RECEIVED");';
  pool = edit(pool,sharesReceived,sharesReceived+'\n        { (uint256 settled,bool valid,) = _inspect(bridge, tokenId); require(valid && settled == power, "CUSTODY_POWER_CHANGED"); }');
  return {
    'hashpool/HashratePool.sol': {content:pool},
    'hashpool/LegacyShareBridge.sol': {content:edit(source('hashpool/LegacyShareBridge.sol'), 'TapeFlow pooled legacy collateral', 'MineWeave FAB share collateral')},
    'hashrate/FabHashrate.sol': {content:fs.readFileSync(path.join(__dirname,'FabHashrate.sol'),'utf8')}
  };
}
module.exports = {hashrateSources};
