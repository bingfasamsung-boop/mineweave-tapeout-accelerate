'use strict';
const assert = require('node:assert/strict');

// Only combine the contiguous classic defer scripts and ordinary stylesheets.
// The two synchronous first-paint scripts and the separately cached vendor keep
// their original parser/execution positions. All modules remain available individually.
module.exports = function startupAssets(html, read, write) {
  const scripts = [...html.matchAll(/<script src="\/miners\/([\w.-]+\.js)\?release=[^"]+" defer><\/script>/g)];
  const styles = [...html.matchAll(/<link rel="stylesheet" href="\/miners\/([\w.-]+\.css)\?release=[^"]+">/g)];
  const vendor = scripts.findIndex(match => match[1] === 'ethers.js');
  const application = scripts.findIndex(match => match[1] === 'mainnet-app.js');
  assert(vendor > 0 && application > vendor+1 && application < scripts.length-1 && styles.length > 1);
  const groups = {};

  function combine(document, tags, filename, isScript) {
    const group = tags.map(t => t[1]);
    const source = group.map(name => {
      const body = read(name);
      assert(!body.includes('document.currentScript'),name);
      if (!isScript) assert(!/^\s*@(charset|import|namespace)\b/im.test(body),name);
      return isScript ? '(function(){\n' + body + '\n}).call(globalThis);\n' : body + '\n';
    }).join('\n');
    write(filename,source);
    groups[filename] = group;
    const start = tags[0][0], end = tags.at(-1)[0];
    const left = document.indexOf(start), right = document.indexOf(end,left) + end.length;
    const span = document.slice(left,right);
    assert.equal(span.replace(/>\s+</g,'><'),tags.map(t => t[0]).join(''));
    const tag = isScript ? '<script src="/miners/'+filename+'?release=pending" defer></script>' :
      '<link rel="stylesheet" href="/miners/'+filename+'?release=pending">';
    return document.slice(0,left)+tag+document.slice(right);
  }
  html=combine(html,scripts.slice(0,vendor),'startup-features.js',true);
  // mainnet-app defines global classic-script bindings used by wallet-guide
  // and the other UI extensions. Preserve its original script exactly.
  html=combine(html,scripts.slice(vendor+1,application),'startup-runtime.js',true);
  html=combine(html,scripts.slice(application+1),'startup-enhancements.js',true);
  html=combine(html,styles,'startup.css',false);
  return {html,groups};
};
