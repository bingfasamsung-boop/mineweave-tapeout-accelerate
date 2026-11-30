'use strict';
// Dependency-free form/event fixture. Browser layout is checked separately.
class TestEvent {
  constructor(type, options = {}) {this.type = type; this.bubbles = !!options.bubbles; this.cancelable = !!options.cancelable; this.defaultPrevented = false; this.stopped = false; this.target = null;}
  preventDefault() {if (this.cancelable) this.defaultPrevented = true;}
  stopImmediatePropagation() {this.stopped = true;}
}
class Element {
  constructor(tag, document) {this.tagName = tag.toUpperCase(); this.ownerDocument = document; this.children = []; this.parentElement = null; this.listeners = []; this.attributes = {}; this.dataset = {}; this.className = ''; this.value = ''; this.hidden = false; this.disabled = false; this.textContent = ''; this.validationMessage = '';}
  get isConnected() {return this.ownerDocument.connected && (this === this.ownerDocument.body || !!this.parentElement?.isConnected);}
  addEventListener(type, callback, capture = false) {this.listeners.push({type, callback, capture: capture === true || capture?.capture === true});}
  removeEventListener(type, callback, capture = false) {const flag = capture === true || capture?.capture === true; this.listeners = this.listeners.filter(x => x.type !== type || x.callback !== callback || x.capture !== flag);}
  dispatchEvent(event) {
    event.target ||= this;
    const path = []; for (let node = this; node; node = node.parentElement) path.push(node);
    const fire = (node, capture) => {for (const listener of [...node.listeners]) {if (event.stopped) break; if (listener.type === event.type && listener.capture === capture) listener.callback(event);}};
    for (const node of [...path].reverse()) {if (event.stopped) break; fire(node, true);}
    for (const node of event.bubbles ? path : [this]) {if (event.stopped) break; fire(node, false);}
    return !event.defaultPrevented;
  }
  append(...nodes) {for (const node of nodes) {node.remove(); node.parentElement = this; this.children.push(node);}}
  after(node) {const parent = this.parentElement; if (!parent) throw Error('FIXTURE_PARENT_REQUIRED'); node.remove(); node.parentElement = parent; parent.children.splice(parent.children.indexOf(this) + 1, 0, node);}
  remove() {if (this.parentElement) {const siblings = this.parentElement.children; siblings.splice(siblings.indexOf(this), 1); this.parentElement = null;}}
  setAttribute(name, value) {this.attributes[name] = String(value);}
  setCustomValidity(message) {this.validationMessage = message;}
  click() {this.dispatchEvent(new TestEvent('click', {bubbles: true, cancelable: true}));}
  matches(selector) {
    const tag = selector.match(/^[a-z]+/i)?.[0]; if (tag && this.tagName !== tag.toUpperCase()) return false;
    const className = selector.match(/\.([a-z0-9_-]+)/i)?.[1]; if (className && !this.className.split(/\s+/).includes(className)) return false;
    const attribute = selector.match(/\[([a-z0-9_-]+)(?:="([^"]*)")?\]/i);
    if (attribute) {const key = attribute[1]; const value = key.startsWith('data-') ? this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : this.attributes[key]; if (value === undefined || attribute[2] !== undefined && value !== attribute[2]) return false;}
    return true;
  }
  closest(selector) {for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null;}
  querySelector(selector) {for (const node of this.children) {if (node.matches(selector)) return node; const found = node.querySelector(selector); if (found) return found;} return null;}
}
function createForm() {
  const document = {connected: true, defaultView: {Event: TestEvent}, createElement(tag) {return new Element(tag, this);}};
  document.body = document.createElement('body');
  const dialog = document.createElement('dialog'); dialog.open = true; document.body.append(dialog);
  const form = document.createElement('form'); form.elements = {}; dialog.append(form);
  for (const [name, tag, value] of [['collateral', 'select', 'BEM'], ['quantity', 'input', '1'], ['principal', 'input', '20'], ['asset', 'select', 'USDT'], ['repayment', 'input', '20.5'], ['durationDays', 'input', '30']]) {
    const label = document.createElement('label'), input = document.createElement(tag); input.value = value; input.name = name; label.append(input); form.append(label); form.elements[name] = input;
  }
  return {form, window: {Event: TestEvent, close() {document.connected = false; dialog.open = false;}}};
}
module.exports = {createForm};
