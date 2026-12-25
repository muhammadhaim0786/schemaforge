/* SchemaForge core smoke test. Run: node smoke-test.js */
'use strict';
var C = require('./core.js');
var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* demo: designed counts and merges */
var r = C.generate(C.DEMO_TEXT, { rootName: 'Order' });
check('demo parses as 3 JSONL samples', r.ok && r.sampleCount === 3, r.error);
check('demo stats exact', eq(r.stats, { samples: 3, fields: 16, optional: 3, nullable: 2, maxDepth: 3 }),
  JSON.stringify(r.stats));
check('required = present in every sample',
  eq(r.schema.required, ['customer', 'id', 'items', 'note', 'placed_at', 'status', 'tags', 'total']),
  JSON.stringify(r.schema.required));
check('coupon optional and nullable', eq(r.schema.properties.coupon.type, ['string', 'null']));
check('note required but nullable', eq(r.schema.properties.note.type, ['string', 'null']) &&
  r.schema.required.indexOf('note') !== -1);
check('total widens integer+float to number', r.schema.properties.total.type === 'number');
check('id stays integer', r.schema.properties.id.type === 'integer');
check('status enum from repeated values', eq(r.schema.properties.status.enum, ['paid', 'pending']));
check('email format detected', r.schema.properties.customer.properties.email.format === 'email');
check('date-time format detected', r.schema.properties.placed_at.format === 'date-time');
check('nested optional giftWrap', r.schema.properties.items.items.required.indexOf('giftWrap') === -1);
check('every demo sample validates clean',
  r.samples.every(function (s) { return C.validate(s, r.schema).length === 0; }));
check('typescript has optional + union + enum literal',
  r.typescript.indexOf('coupon?: string | null;') !== -1 &&
  r.typescript.indexOf('status: "paid" | "pending";') !== -1 &&
  r.typescript.indexOf('items: Item[];') !== -1, r.typescript);
check('zod has nullable optional and enum',
  r.zod.indexOf('coupon: z.string().nullable().optional()') !== -1 &&
  r.zod.indexOf('z.enum(["paid", "pending"])') !== -1, r.zod);
check('warnings name the optional fields',
  r.warnings.some(function (w) { return w.path === '$.coupon'; }) &&
  r.warnings.some(function (w) { return w.path === '$.items[].giftWrap'; }));

/* validator failure case: broken payload, exact problem count */
var bad = JSON.parse(C.DEMO_BAD);
var errs = C.validate(bad, r.schema);
check('broken payload yields exactly 6 errors', errs.length === 6, JSON.stringify(errs));
check('errors carry paths', errs.some(function (e) { return e.path === '$.items[0].qty'; }) &&
  errs.some(function (e) { return e.path === '$.customer.email'; }));

/* single sample traps */
var single = C.generate('{"a": 1, "b": [], "c": null}', {});
check('single sample warns it cannot prove optionality',
  single.warnings.some(function (w) { return w.path === '$'; }));
check('empty array items unknown + warned',
  !single.schema.properties.b.items &&
  single.warnings.some(function (w) { return w.path === '$.b'; }));
check('null-only field typed null + warned',
  single.schema.properties.c.type === 'null' &&
  single.warnings.some(function (w) { return w.path === '$.c'; }));
check('typescript unknown[] for empty array', single.typescript.indexOf('b: unknown[];') !== -1);

/* mixed types and anyOf */
var mixed = C.generate('{"v": 1}\n{"v": "x"}\n{"v": null}', {});
check('mixed types become anyOf with null branch',
  Array.isArray(mixed.schema.properties.v.anyOf) && mixed.schema.properties.v.anyOf.length === 3,
  JSON.stringify(mixed.schema.properties.v));
check('mixed warning raised', mixed.warnings.some(function (w) { return w.path === '$.v'; }));
check('validator accepts each mixed shape',
  [1, 'x', null].every(function (v) { return C.validate({ v: v }, mixed.schema).length === 0; }));
check('validator rejects unseen shape',
  C.validate({ v: true }, mixed.schema).length === 1);

/* options */
var strict = C.generate(C.DEMO_TEXT, { additionalProperties: 'forbid', requiredMode: 'none', draft: 'draft-07' });
check('draft-07 url', strict.schema.$schema === 'http://json-schema.org/draft-07/schema#');
check('required none drops required', !strict.schema.required);
check('forbid sets additionalProperties false', strict.schema.additionalProperties === false);
check('strict schema rejects extra field',
  C.validate(Object.assign({}, strict.samples[0], { surprise: 1 }), strict.schema)
    .some(function (e) { return e.path === '$.surprise'; }));
var noEnum = C.generate(C.DEMO_TEXT, { detectEnums: false, detectFormats: false });
check('enum/format toggles off', !noEnum.schema.properties.status.enum &&
  !noEnum.schema.properties.customer.properties.email.format);
var constrained = C.generate('{"n": 5}\n{"n": 9}', { includeConstraints: true });
check('constraints carry observed range',
  constrained.schema.properties.n.minimum === 5 && constrained.schema.properties.n.maximum === 9);

/* array-as-samples mode */
var arr = C.generate('[{"a":1,"b":2},{"a":3}]', { arrayAsSamples: true });
check('array split into samples, b optional',
  arr.ok && arr.sampleCount === 2 && eq(arr.schema.required, ['a']));
var arrSingle = C.generate('[{"a":1}]', {});
check('array stays a single array schema by default', arrSingle.schema.type === 'array');

/* root primitives and naming */
var prim = C.generate('"hello"', { rootName: 'Greeting' });
check('primitive root schema', prim.schema.type === 'string' && prim.schema.title === 'Greeting');
check('primitive root typescript alias', prim.typescript.indexOf('export type Greeting = string;') !== -1);
var weird = C.generate('{"user-name": "x", "2fa": true}', {});
check('weird keys quoted in typescript', weird.typescript.indexOf('"user-name": string;') !== -1 &&
  weird.typescript.indexOf('"2fa": boolean;') !== -1, weird.typescript);

/* failure cases */
check('empty input fails clearly', !C.generate('', {}).ok);
check('garbage fails clearly', !C.generate('not json at all', {}).ok);
check('broken JSONL names the line',
  /Line 2/.test(C.generate('{"a":1}\n{"a":}', {}).error || ''));
check('empty array as samples fails', !C.generate('[]', { arrayAsSamples: true }).ok);
check('invalid root name falls back', C.generate('{"a":1}', { rootName: '9bad name' }).schema.title === 'Root');

console.log('\n' + passed + '/' + (passed + failed) + ' PASS');
process.exit(failed ? 1 : 0);
