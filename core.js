/* SchemaForge core: pure logic, no DOM. Works in browser and Node.
   Infers a merged shape from one or many JSON samples, then emits
   JSON Schema, TypeScript interfaces and a Zod schema, plus a small
   validator for the schema subset it generates. */
(function (root) {
  'use strict';

  /* ---------- sample parsing ---------- */

  function parseSamples(text, opts) {
    opts = opts || {};
    var raw = String(text == null ? '' : text).replace(/^﻿/, '');
    if (!raw.trim()) return { ok: false, error: 'Paste at least one JSON sample first.' };
    var mode = opts.mode || 'auto';

    function asSamples(value, how) {
      if (opts.arrayAsSamples && Array.isArray(value)) {
        if (!value.length) return { ok: false, error: 'That array is empty, so there are no samples to learn from.' };
        return { ok: true, samples: value, mode: how + ' (array split into ' + value.length + ' samples)' };
      }
      return { ok: true, samples: [value], mode: how };
    }

    if (mode === 'jsonl') return parseJsonl(raw);
    if (mode !== 'single') {
      /* auto: a whole-document parse wins; JSON Lines is the fallback */
      try { return asSamples(JSON.parse(raw), 'single JSON document'); }
      catch (e) { /* fall through to JSONL */ }
      var jl = parseJsonl(raw);
      if (jl.ok) return jl;
      return { ok: false, error: 'That is not valid JSON or JSON Lines. ' + jl.error };
    }
    try { return asSamples(JSON.parse(raw), 'single JSON document'); }
    catch (e) { return { ok: false, error: 'Invalid JSON: ' + e.message }; }
  }

  function parseJsonl(raw) {
    var lines = raw.split(/\r?\n/);
    var samples = [];
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t) continue;
      try { samples.push(JSON.parse(t)); }
      catch (e) { return { ok: false, error: 'Line ' + (i + 1) + ' is not valid JSON: ' + e.message }; }
    }
    if (!samples.length) return { ok: false, error: 'No JSON Lines found.' };
    if (samples.length === 1) return { ok: true, samples: samples, mode: 'single JSON document' };
    return { ok: true, samples: samples, mode: samples.length + ' JSON Lines samples' };
  }

  /* ---------- format detection ---------- */

  var FORMAT_PATTERNS = [
    ['uuid', /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/],
    ['date-time', /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/],
    ['date', /^\d{4}-\d{2}-\d{2}$/],
    ['time', /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/],
    ['email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/],
    ['ipv4', /^(\d{1,3}\.){3}\d{1,3}$/],
    ['uri', /^https?:\/\/[^\s]+$/]
  ];

  function detectFormat(s) {
    for (var i = 0; i < FORMAT_PATTERNS.length; i++) {
      if (FORMAT_PATTERNS[i][1].test(s)) {
        if (FORMAT_PATTERNS[i][0] === 'ipv4') {
          var ok = s.split('.').every(function (p) { return Number(p) <= 255; });
          if (!ok) continue;
        }
        if (FORMAT_PATTERNS[i][0] === 'date' || FORMAT_PATTERNS[i][0] === 'date-time') {
          var d = new Date(s.replace(' ', 'T'));
          if (isNaN(d.getTime())) continue;
        }
        return FORMAT_PATTERNS[i][0];
      }
    }
    return null;
  }

  /* ---------- shape inference (merge every sample) ---------- */

  function newNode() {
    return {
      count: 0,
      types: {},                 /* type name -> observations */
      stringFormats: {},         /* format or 'none' -> observations */
      stringValues: {},          /* value -> observations (capped) */
      stringValueOverflow: false,
      stringMin: null, stringMax: null,
      numMin: null, numMax: null, intCount: 0, floatCount: 0, unsafeInt: false,
      objInstances: 0, props: {}, propCounts: {},
      arrInstances: 0, items: null, emptyArrays: 0, arrMin: null, arrMax: null
    };
  }

  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v; /* object, string, number, boolean */
  }

  function observe(node, value) {
    node.count++;
    var t = typeOf(value);
    if (t === 'number') t = Number.isInteger(value) ? 'integer' : 'number';
    node.types[t] = (node.types[t] || 0) + 1;

    if (typeof value === 'string') {
      var f = detectFormat(value) || 'none';
      node.stringFormats[f] = (node.stringFormats[f] || 0) + 1;
      if (Object.keys(node.stringValues).length < 64 || value in node.stringValues) {
        node.stringValues[value] = (node.stringValues[value] || 0) + 1;
      } else node.stringValueOverflow = true;
      node.stringMin = node.stringMin === null ? value.length : Math.min(node.stringMin, value.length);
      node.stringMax = node.stringMax === null ? value.length : Math.max(node.stringMax, value.length);
    } else if (typeof value === 'number') {
      if (Number.isInteger(value)) {
        node.intCount++;
        if (!Number.isSafeInteger(value)) node.unsafeInt = true;
      } else node.floatCount++;
      node.numMin = node.numMin === null ? value : Math.min(node.numMin, value);
      node.numMax = node.numMax === null ? value : Math.max(node.numMax, value);
    } else if (Array.isArray(value)) {
      node.arrInstances++;
      if (!value.length) node.emptyArrays++;
      node.arrMin = node.arrMin === null ? value.length : Math.min(node.arrMin, value.length);
      node.arrMax = node.arrMax === null ? value.length : Math.max(node.arrMax, value.length);
      if (!node.items) node.items = newNode();
      value.forEach(function (item) { observe(node.items, item); });
    } else if (value && typeof value === 'object') {
      node.objInstances++;
      Object.keys(value).forEach(function (k) {
        if (!node.props[k]) { node.props[k] = newNode(); node.propCounts[k] = 0; }
        node.propCounts[k]++;
        observe(node.props[k], value[k]);
      });
    }
    return node;
  }

  function infer(samples) {
    var rootNode = newNode();
    samples.forEach(function (s) { observe(rootNode, s); });
    return rootNode;
  }

  /* ---------- shared option handling ---------- */

  function normalizeOpts(opts) {
    opts = opts || {};
    return {
      rootName: /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(opts.rootName || '') ? opts.rootName : 'Root',
      draft: opts.draft === 'draft-07' ? 'draft-07' : '2020-12',
      requiredMode: ['observed', 'none', 'all'].indexOf(opts.requiredMode) !== -1 ? opts.requiredMode : 'observed',
      additionalProperties: opts.additionalProperties === 'forbid' ? 'forbid' : 'allow',
      detectFormats: opts.detectFormats !== false,
      detectEnums: opts.detectEnums !== false,
      enumMaxDistinct: Math.max(2, Math.min(32, opts.enumMaxDistinct || 8)),
      includeConstraints: !!opts.includeConstraints
    };
  }

  function isRequired(node, key, opts) {
    if (opts.requiredMode === 'none') return false;
    if (opts.requiredMode === 'all') return true;
    return node.propCounts[key] === node.objInstances;
  }

  function enumValues(node, opts) {
    if (!opts.detectEnums || node.stringValueOverflow) return null;
    var values = Object.keys(node.stringValues);
    var total = values.reduce(function (a, v) { return a + node.stringValues[v]; }, 0);
    /* Only call it an enum when values repeat: distinct values seen once
       each are just data, not a fixed set. */
    if (values.length >= 2 && values.length <= opts.enumMaxDistinct && total > values.length) {
      return values.sort();
    }
    return null;
  }

  function stringFormat(node, opts) {
    if (!opts.detectFormats) return null;
    var keys = Object.keys(node.stringFormats);
    if (keys.length === 1 && keys[0] !== 'none') return keys[0];
    return null;
  }

  /* ---------- JSON Schema emission ---------- */

  function schemaFor(node, opts) {
    var types = Object.keys(node.types);
    var nonNull = types.filter(function (t) { return t !== 'null'; });
    var hasNull = types.indexOf('null') !== -1;

    if (!nonNull.length) return { type: 'null' };

    /* integer + float observations widen to number */
    if (nonNull.indexOf('integer') !== -1 && nonNull.indexOf('number') !== -1) {
      nonNull = nonNull.filter(function (t) { return t !== 'integer'; });
    }

    function branch(t) {
      var s = { type: t };
      if (t === 'string') {
        var en = enumValues(node, opts);
        if (en) s.enum = en;
        else {
          var fmt = stringFormat(node, opts);
          if (fmt) s.format = fmt;
        }
        if (opts.includeConstraints && node.stringMin !== null) {
          s.minLength = node.stringMin; s.maxLength = node.stringMax;
        }
      } else if (t === 'integer' || t === 'number') {
        if (opts.includeConstraints && node.numMin !== null) {
          s.minimum = node.numMin; s.maximum = node.numMax;
        }
      } else if (t === 'array') {
        if (node.items && node.items.count > 0) s.items = schemaFor(node.items, opts);
        if (opts.includeConstraints && node.arrMin !== null) {
          s.minItems = node.arrMin; s.maxItems = node.arrMax;
        }
      } else if (t === 'object') {
        s.properties = {};
        var required = [];
        Object.keys(node.props).sort().forEach(function (k) {
          s.properties[k] = schemaFor(node.props[k], opts);
          if (isRequired(node, k, opts)) required.push(k);
        });
        if (required.length) s.required = required.sort();
        if (opts.additionalProperties === 'forbid') s.additionalProperties = false;
      }
      return s;
    }

    if (nonNull.length === 1) {
      var only = branch(nonNull[0]);
      if (hasNull) {
        if (nonNull[0] === 'object' || nonNull[0] === 'array') {
          return { anyOf: [only, { type: 'null' }] };
        }
        only.type = [nonNull[0], 'null'];
      }
      return only;
    }

    var branches = nonNull.sort().map(branch);
    if (hasNull) branches.push({ type: 'null' });
    return { anyOf: branches };
  }

  function toJsonSchema(node, opts) {
    opts = normalizeOpts(opts);
    var schema = schemaFor(node, opts);
    var out = {
      $schema: opts.draft === 'draft-07'
        ? 'http://json-schema.org/draft-07/schema#'
        : 'https://json-schema.org/draft/2020-12/schema',
      title: opts.rootName
    };
    Object.keys(schema).forEach(function (k) { out[k] = schema[k]; });
    return out;
  }

  /* ---------- TypeScript emission ---------- */

  function pascal(name) {
    var parts = String(name).split(/[^A-Za-z0-9]+/).filter(Boolean);
    var out = parts.map(function (p) { return p.charAt(0).toUpperCase() + p.slice(1); }).join('');
    if (!out || /^[0-9]/.test(out)) out = 'Field' + out;
    return out;
  }

  function singular(name) {
    var n = String(name);
    if (/ies$/i.test(n)) return n.slice(0, -3) + 'y';
    if (/(s|x|z|ch|sh)es$/i.test(n)) return n.slice(0, -2);
    if (/s$/i.test(n) && !/ss$/i.test(n)) return n.slice(0, -1);
    return n;
  }

  function tsType(node, opts, ctx, hint) {
    var types = Object.keys(node.types);
    var nonNull = types.filter(function (t) { return t !== 'null'; });
    var hasNull = types.indexOf('null') !== -1;
    if (!nonNull.length) return 'null';
    if (nonNull.indexOf('integer') !== -1 && nonNull.indexOf('number') !== -1) {
      nonNull = nonNull.filter(function (t) { return t !== 'integer'; });
    }
    var parts = nonNull.sort().map(function (t) {
      if (t === 'string') {
        var en = enumValues(node, opts);
        return en ? en.map(function (v) { return JSON.stringify(v); }).join(' | ') : 'string';
      }
      if (t === 'integer' || t === 'number') return 'number';
      if (t === 'boolean') return 'boolean';
      if (t === 'array') {
        if (!node.items || node.items.count === 0) return 'unknown[]';
        var inner = tsType(node.items, opts, ctx, singular(hint || 'item'));
        return (inner.indexOf(' | ') !== -1 ? '(' + inner + ')' : inner) + '[]';
      }
      if (t === 'object') return tsInterface(node, opts, ctx, hint || 'Object');
      return 'unknown';
    });
    if (hasNull) parts.push('null');
    return parts.join(' | ');
  }

  function tsInterface(node, opts, ctx, hint) {
    var keys = Object.keys(node.props).sort();
    var signature = keys.map(function (k) {
      return k + (isRequired(node, k, opts) ? '' : '?') + ':' +
        Object.keys(node.props[k].types).sort().join(',');
    }).join(';');
    if (ctx.bySignature[signature]) return ctx.bySignature[signature];
    var base = pascal(hint);
    var name = base, n = 2;
    while (ctx.byName[name] && ctx.byName[name] !== signature) { name = base + n; n++; }
    ctx.byName[name] = signature;
    ctx.bySignature[signature] = name;
    var lines = keys.map(function (k) {
      var prop = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
      return '  ' + prop + (isRequired(node, k, opts) ? '' : '?') + ': ' +
        tsType(node.props[k], opts, ctx, k) + ';';
    });
    ctx.decls.push({ name: name, text: 'export interface ' + name + ' {\n' + lines.join('\n') + '\n}' });
    return name;
  }

  function toTypeScript(node, opts) {
    opts = normalizeOpts(opts);
    var ctx = { byName: {}, bySignature: {}, decls: [] };
    var types = Object.keys(node.types).filter(function (t) { return t !== 'null'; });
    if (types.length === 1 && types[0] === 'object' && !node.types['null']) {
      tsInterface(node, opts, ctx, opts.rootName);
    } else {
      var rootType = tsType(node, opts, ctx, opts.rootName);
      ctx.decls.push({ name: opts.rootName, text: 'export type ' + opts.rootName + ' = ' + rootType + ';' });
    }
    /* nested interfaces first, root last */
    var rootDecl = ctx.decls.filter(function (d) { return d.name === opts.rootName; });
    var rest = ctx.decls.filter(function (d) { return d.name !== opts.rootName; });
    return rest.concat(rootDecl).map(function (d) { return d.text; }).join('\n\n') + '\n';
  }

  /* ---------- Zod emission ---------- */

  function zodType(node, opts, indent) {
    var types = Object.keys(node.types);
    var nonNull = types.filter(function (t) { return t !== 'null'; });
    var hasNull = types.indexOf('null') !== -1;
    if (!nonNull.length) return 'z.null()';
    if (nonNull.indexOf('integer') !== -1 && nonNull.indexOf('number') !== -1) {
      nonNull = nonNull.filter(function (t) { return t !== 'integer'; });
    }
    function branch(t) {
      if (t === 'string') {
        var en = enumValues(node, opts);
        if (en) return 'z.enum([' + en.map(function (v) { return JSON.stringify(v); }).join(', ') + '])';
        var fmt = stringFormat(node, opts);
        var zodFmt = { email: '.email()', uuid: '.uuid()', uri: '.url()',
          'date-time': '.datetime()', date: '.date()', time: '.time()' }[fmt];
        return 'z.string()' + (zodFmt || '');
      }
      if (t === 'integer') return 'z.number().int()';
      if (t === 'number') return 'z.number()';
      if (t === 'boolean') return 'z.boolean()';
      if (t === 'array') {
        if (!node.items || node.items.count === 0) return 'z.array(z.unknown())';
        return 'z.array(' + zodType(node.items, opts, indent) + ')';
      }
      if (t === 'object') {
        var pad = new Array(indent + 2).join('  ');
        var closePad = new Array(indent + 1).join('  ');
        var keys = Object.keys(node.props).sort();
        if (!keys.length) return 'z.object({})';
        var lines = keys.map(function (k) {
          var prop = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
          var inner = zodType(node.props[k], opts, indent + 1);
          if (!isRequired(node, k, opts)) inner += '.optional()';
          return pad + prop + ': ' + inner;
        });
        var obj = 'z.object({\n' + lines.join(',\n') + '\n' + closePad + '})';
        if (opts.additionalProperties === 'forbid') obj += '.strict()';
        return obj;
      }
      return 'z.unknown()';
    }
    var parts = nonNull.sort().map(branch);
    var out = parts.length === 1 ? parts[0] : 'z.union([' + parts.join(', ') + '])';
    if (hasNull) out += '.nullable()';
    return out;
  }

  function toZod(node, opts) {
    opts = normalizeOpts(opts);
    return 'import { z } from "zod";\n\n' +
      'export const ' + opts.rootName + 'Schema = ' + zodType(node, opts, 0) + ';\n\n' +
      'export type ' + opts.rootName + ' = z.infer<typeof ' + opts.rootName + 'Schema>;\n';
  }

  /* ---------- warnings: what the samples cannot prove ---------- */

  function collectWarnings(node, opts, sampleCount) {
    opts = normalizeOpts(opts);
    var warnings = [];
    if (sampleCount === 1) {
      warnings.push({ path: '$', level: 'warn',
        message: 'Built from a single sample. Optional fields, nulls and empty arrays that never appeared cannot be inferred. Paste more samples (JSON Lines or an array) for a contract that survives real data.' });
    }
    (function walk(n, path) {
      var types = Object.keys(n.types);
      var nonNull = types.filter(function (t) { return t !== 'null'; });
      if (!nonNull.length && types.length) {
        warnings.push({ path: path, level: 'warn',
          message: 'Always null in the samples, so the real type is unknown. It is typed as null until a sample shows a value.' });
      }
      if (nonNull.length > 1 && !(nonNull.length === 2 && n.types.integer && n.types.number)) {
        warnings.push({ path: path, level: 'warn',
          message: 'Mixed types observed (' + nonNull.sort().join(', ') + '). The schema allows all of them; check whether the API really varies or one sample is wrong.' });
      }
      if (n.types.integer && !n.types.number && n.intCount > 0) {
        warnings.push({ path: path, level: 'info',
          message: 'Only whole numbers observed, so this is integer. If the API can return ' + 'a fraction here, widen it to number before it rejects real data.' });
      }
      if (n.unsafeInt) {
        warnings.push({ path: path, level: 'warn',
          message: 'Contains an integer beyond the safe JavaScript range (2^53). Precision may already be lost; large IDs are safer as strings.' });
      }
      if (n.arrInstances > 0 && (!n.items || n.items.count === 0)) {
        warnings.push({ path: path, level: 'warn',
          message: 'Array was empty in every sample, so the item type is unknown and anything passes. Add a sample with at least one item.' });
      }
      var en = enumValues(n, opts);
      if (en) {
        warnings.push({ path: path, level: 'info',
          message: 'Enum inferred from the samples (' + en.join(', ') +
            '). If the API can return other values, turn enum detection off or widen this field.' });
      }
      if (n.stringValueOverflow) {
        warnings.push({ path: path, level: 'info',
          message: 'Too many distinct string values to consider an enum; typed as plain string.' });
      }
      Object.keys(n.props).sort().forEach(function (k) {
        var childPath = path + (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? '.' + k : '[' + JSON.stringify(k) + ']');
        if (opts.requiredMode === 'observed' && n.propCounts[k] < n.objInstances) {
          warnings.push({ path: childPath, level: 'info',
            message: 'Present in ' + n.propCounts[k] + ' of ' + n.objInstances +
              ' objects, so it is optional. Consumers must handle it being absent.' });
        }
        walk(n.props[k], childPath);
      });
      if (n.items && n.items.count > 0) walk(n.items, path + '[]');
    })(node, '$');
    return warnings;
  }

  /* ---------- stats ---------- */

  function stats(node, sampleCount) {
    var fields = 0, optional = 0, nullable = 0, maxDepth = 0;
    (function walk(n, depth) {
      maxDepth = Math.max(maxDepth, depth);
      if (n.types['null'] && Object.keys(n.types).length > 1) nullable++;
      Object.keys(n.props).forEach(function (k) {
        fields++;
        if (n.propCounts[k] < n.objInstances) optional++;
        walk(n.props[k], depth + 1);
      });
      if (n.items && n.items.count > 0) walk(n.items, depth + 1);
    })(node, 0);
    return { samples: sampleCount, fields: fields, optional: optional,
      nullable: nullable, maxDepth: maxDepth };
  }

  /* ---------- validator (subset SchemaForge generates) ---------- */

  function jsonTypeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
    return typeof v;
  }

  function typeMatches(expected, v) {
    var actual = jsonTypeOf(v);
    if (expected === 'number') return actual === 'number' || actual === 'integer';
    return expected === actual;
  }

  function validate(value, schema, path, errors) {
    path = path || '$';
    errors = errors || [];
    if (!schema || typeof schema !== 'object') return errors;

    if (Array.isArray(schema.anyOf)) {
      var anyOk = schema.anyOf.some(function (sub) {
        return validate(value, sub, path, []).length === 0;
      });
      if (!anyOk) errors.push({ path: path, message: 'does not match any allowed shape (' +
        schema.anyOf.map(function (s) { return s.type || 'object'; }).join(' or ') + ')' });
      return errors;
    }
    if (schema.enum) {
      if (schema.enum.indexOf(value) === -1) {
        errors.push({ path: path, message: 'must be one of ' +
          schema.enum.map(function (v) { return JSON.stringify(v); }).join(', ') +
          ', got ' + JSON.stringify(value) });
      }
      return errors;
    }
    if (schema.type) {
      var expected = Array.isArray(schema.type) ? schema.type : [schema.type];
      if (!expected.some(function (t) { return typeMatches(t, value); })) {
        errors.push({ path: path, message: 'expected ' + expected.join(' or ') +
          ', got ' + jsonTypeOf(value) });
        return errors;
      }
    }
    if (typeof value === 'string') {
      if (schema.format && detectFormat(value) !== schema.format) {
        errors.push({ path: path, message: 'is not a valid ' + schema.format + ': ' + JSON.stringify(value) });
      }
      if (schema.minLength != null && value.length < schema.minLength) {
        errors.push({ path: path, message: 'is shorter than minLength ' + schema.minLength });
      }
      if (schema.maxLength != null && value.length > schema.maxLength) {
        errors.push({ path: path, message: 'is longer than maxLength ' + schema.maxLength });
      }
    }
    if (typeof value === 'number') {
      if (schema.minimum != null && value < schema.minimum) {
        errors.push({ path: path, message: 'is below minimum ' + schema.minimum });
      }
      if (schema.maximum != null && value > schema.maximum) {
        errors.push({ path: path, message: 'is above maximum ' + schema.maximum });
      }
    }
    if (Array.isArray(value)) {
      if (schema.minItems != null && value.length < schema.minItems) {
        errors.push({ path: path, message: 'has fewer than minItems ' + schema.minItems });
      }
      if (schema.maxItems != null && value.length > schema.maxItems) {
        errors.push({ path: path, message: 'has more than maxItems ' + schema.maxItems });
      }
      if (schema.items) {
        value.forEach(function (item, i) { validate(item, schema.items, path + '[' + i + ']', errors); });
      }
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      (schema.required || []).forEach(function (k) {
        if (!(k in value)) errors.push({ path: path, message: 'is missing required property "' + k + '"' });
      });
      Object.keys(value).forEach(function (k) {
        var childPath = path + (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? '.' + k : '[' + JSON.stringify(k) + ']');
        if (schema.properties && schema.properties[k]) {
          validate(value[k], schema.properties[k], childPath, errors);
        } else if (schema.additionalProperties === false) {
          errors.push({ path: childPath, message: 'is not allowed (additionalProperties: false)' });
        }
      });
    }
    return errors;
  }

  /* ---------- demo ---------- */

  var DEMO_TEXT = [
    '{"id": 1042, "status": "paid", "total": 129.5, "coupon": "WELCOME10", "note": "Leave at gate", "placed_at": "2026-12-20T09:14:00Z", "customer": {"name": "Ayesha Khan", "email": "ayesha@example.com", "phone": "+92-300-1234567"}, "items": [{"sku": "KB-01", "qty": 1, "price": 89.5}, {"sku": "MS-02", "qty": 2, "price": 20}], "tags": ["priority"]}',
    '{"id": 1043, "status": "pending", "total": 40, "coupon": null, "note": null, "placed_at": "2026-12-20T10:02:31Z", "customer": {"name": "Bilal Ahmed", "email": "bilal@example.com"}, "items": [{"sku": "CB-09", "qty": 1, "price": 40, "giftWrap": true}], "tags": []}',
    '{"id": 1044, "status": "paid", "total": 89.99, "note": null, "placed_at": "2026-12-21T08:45:10Z", "customer": {"name": "Chen Wei", "email": "chen@example.com", "phone": "+86-138-0000-0000"}, "items": [{"sku": "KB-01", "qty": 1, "price": 89.99}], "tags": ["gift", "priority"]}'
  ].join('\n');

  var DEMO_BAD = '{\n  "id": "1045",\n  "status": "shipped",\n  "total": 55,\n  "placed_at": "tomorrow",\n  "customer": {"name": "Dana", "email": "not-an-email"},\n  "items": [{"sku": "KB-01", "qty": "two", "price": 55}],\n  "tags": []\n}';

  function generate(text, opts) {
    opts = opts || {};
    var parsed = parseSamples(text, opts);
    if (!parsed.ok) return parsed;
    var node = infer(parsed.samples);
    var o = normalizeOpts(opts);
    return {
      ok: true,
      mode: parsed.mode,
      sampleCount: parsed.samples.length,
      samples: parsed.samples,
      node: node,
      schema: toJsonSchema(node, o),
      typescript: toTypeScript(node, o),
      zod: toZod(node, o),
      warnings: collectWarnings(node, o, parsed.samples.length),
      stats: stats(node, parsed.samples.length)
    };
  }

  var api = {
    parseSamples: parseSamples, detectFormat: detectFormat, infer: infer,
    toJsonSchema: toJsonSchema, toTypeScript: toTypeScript, toZod: toZod,
    collectWarnings: collectWarnings, stats: stats, validate: validate,
    generate: generate, normalizeOpts: normalizeOpts,
    DEMO_TEXT: DEMO_TEXT, DEMO_BAD: DEMO_BAD
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SchemaForgeCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
