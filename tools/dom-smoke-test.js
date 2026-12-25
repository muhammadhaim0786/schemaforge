/* DOM smoke test: runs app.js against a minimal DOM stub in Node and
   drives demo load, tab switching, validation and failure paths.
   Run: node tools/dom-smoke-test.js */
'use strict';
var fs = require('fs');
var path = require('path');
var C = require('../core.js');

var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}

function makeEl(id) {
  var classes = {};
  var el = {
    id: id, style: {}, textContent: '', innerHTML: '', value: '', className: '',
    checked: false, files: [], _handlers: {},
    classList: {
      add: function (c) { classes[c] = true; },
      remove: function (c) { delete classes[c]; },
      contains: function (c) { return !!classes[c]; },
      toggle: function (c, force) {
        if (force === undefined) { if (classes[c]) delete classes[c]; else classes[c] = true; }
        else if (force) classes[c] = true; else delete classes[c];
      }
    },
    addEventListener: function (ev, fn) { (el._handlers[ev] = el._handlers[ev] || []).push(fn); },
    click: function () { (el._handlers.click || []).forEach(function (fn) { fn({ preventDefault: function () {} }); }); },
    fire: function (ev) { (el._handlers[ev] || []).forEach(function (fn) { fn({ preventDefault: function () {} }); }); }
  };
  return el;
}
var elements = {};
function getEl(id) { if (!elements[id]) elements[id] = makeEl(id); return elements[id]; }

/* defaults mirroring index.html */
getEl('rootName').value = 'Root';
getEl('draftSelect').value = '2020-12';
getEl('requiredSelect').value = 'observed';
getEl('additionalSelect').value = 'allow';
getEl('enumMax').value = '8';
getEl('enumsChk').checked = true;
getEl('formatsChk').checked = true;

var storage = {};
global.window = { SchemaForgeCore: C };
global.document = {
  getElementById: getEl,
  createElement: function () { return makeEl(''); }
};
global.localStorage = {
  getItem: function (k) { return k in storage ? storage[k] : null; },
  setItem: function (k, v) { storage[k] = String(v); }
};
Object.defineProperty(global, 'navigator', { value: {}, configurable: true });
global.Blob = function (parts) { this.size = (parts[0] || '').length; };
global.URL = { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} };

eval(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'));

/* failure path first: garbage input */
getEl('sampleInput').value = 'not json';
getEl('sampleInput').fire('input');
check('failure: garbage explains itself',
  getEl('statusLine').textContent.indexOf('not valid JSON') !== -1, getEl('statusLine').textContent);
check('failure: status marked error', getEl('statusLine').className === 'status error');

/* validate with no schema */
getEl('validateBtn').click();
check('failure: validate before generate is explained',
  getEl('validatorResults').innerHTML.indexOf('Generate a schema first') !== -1);

/* demo flow */
getEl('demoBtn').click();
check('demo: status confirms 3 samples',
  getEl('statusLine').textContent.indexOf('3 JSON Lines samples') !== -1, getEl('statusLine').textContent);
check('demo: schema rendered with enum',
  getEl('outputPre').textContent.indexOf('"paid"') !== -1 &&
  getEl('outputPre').textContent.indexOf('2020-12') !== -1);
check('demo: stats line exact',
  getEl('statsLine').textContent.indexOf('3 sample(s), 16 fields, 3 optional, 2 nullable') !== -1,
  getEl('statsLine').textContent);
check('demo: warnings rendered', getEl('warningsList').innerHTML.indexOf('$.coupon') !== -1);
check('demo: input persisted', !!storage['schemaforge:input']);

/* tabs */
getEl('tabTs').click();
check('tab: typescript shown', getEl('outputPre').textContent.indexOf('export interface Order') !== -1);
check('tab: active class moved', getEl('tabTs').classList.contains('active') &&
  !getEl('tabSchema').classList.contains('active'));
getEl('tabZod').click();
check('tab: zod shown', getEl('outputPre').textContent.indexOf('OrderSchema') !== -1);
getEl('tabSchema').click();

/* option change regenerates */
getEl('additionalSelect').value = 'forbid';
getEl('additionalSelect').fire('change');
check('option: strict contract regenerates',
  getEl('outputPre').textContent.indexOf('"additionalProperties": false') !== -1);
getEl('additionalSelect').value = 'allow';
getEl('additionalSelect').fire('change');

/* validator: broken payload then a good one */
getEl('validatorDemoBtn').click();
getEl('validateBtn').click();
check('validator: broken payload FAILs with 6 problems',
  getEl('validatorResults').innerHTML.indexOf('FAIL') !== -1 &&
  getEl('validatorResults').innerHTML.indexOf('6 problem(s)') !== -1,
  getEl('validatorResults').innerHTML);
getEl('validatorInput').value = C.DEMO_TEXT.split('\n')[0];
getEl('validateBtn').click();
check('validator: good payload PASSes',
  getEl('validatorResults').innerHTML.indexOf('PASS') !== -1, getEl('validatorResults').innerHTML);

/* format + clear */
getEl('formatBtn').click();
check('format: JSONL stays one record per line',
  getEl('sampleInput').value.split('\n').length === 3);
getEl('clearBtn').click();
check('clear: output reset', getEl('outputPre').textContent.indexOf('Paste samples') !== -1);

console.log('\n' + passed + '/' + (passed + failed) + ' PASS');
process.exit(failed ? 1 : 0);
