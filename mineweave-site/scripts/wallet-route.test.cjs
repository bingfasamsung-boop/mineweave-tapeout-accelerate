'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const wallet = require('../dist/miners/wallet-guide.js');

test('wallet links keep the active customer page on the canonical BSC site', () => {
  for (const route of ['market', 'campaigns', 'my', 'p2p', 'hashpool', 'earnings', 'trades']) {
    const {url, metamask} = wallet.model('https://www.mineweave.store/miners/?chain=56&utm_source=test#' + route, 'Android');
    assert.equal(url, 'https://mineweave.store/?chain=56#' + route);
    assert.equal(metamask, 'https://metamask.app.link/dapp/' + url.slice('https://'.length));
  }
  assert.equal(wallet.model('https://mineweave.store/#admin').url, 'https://mineweave.store/?chain=56#market');
});
