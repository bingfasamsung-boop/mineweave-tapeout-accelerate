'use strict';
const path = require('node:path');
const {createRequire} = require('node:module');
const root = path.resolve(__dirname, '..');
const projectRequire = createRequire(path.resolve(root, '../../../package.json'));
let compiler;
const solc = new Proxy({}, {get(_target, name) {
  compiler ||= projectRequire('solc');
  const value = compiler[name]; return typeof value === 'function' ? value.bind(compiler) : value;
}});
module.exports = {root,path,projectRequire,ethers:projectRequire('ethers'),solc};
