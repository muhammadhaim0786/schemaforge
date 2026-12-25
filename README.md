# SchemaForge

One sample lies. SchemaForge merges many JSON samples into one contract:
a JSON Schema, TypeScript interfaces and a Zod schema, plus a built-in
validator and a plain-English list of what your samples cannot prove.
It runs entirely in your browser tab. Nothing is uploaded, there is no
account, and there is no build step.

## Why this exists

Hand-writing a schema or interface from an API response is tedious and
error-prone, so people generate one from a single sample. That is where
the trouble starts, and December 2026 writeups keep hitting the same
traps:

- A schema generated from one order rejected the next two orders with
  4 errors: `null` where a string was expected, and optional fields
  flagged by `additionalProperties: false`. Regenerating from all three
  samples fixed it (iXam, Dec 2026).
- Power Automate flows built with "Generate from sample" break weeks
  later at 2 AM on the same three traps: non-nullable primitives,
  aggressive `required` arrays, and empty arrays or whole numbers that
  later arrive as fractions (Dev.to, 17 Dec 2026).
- Generated TypeScript types describe one sample, not your API: a field
  that is `string` in sample one and `null` in sample two compiles fine
  and crashes at runtime (Dev.to, Dec 2026; JSON2Struct guide, Nov to
  Dec 2026).
- The fix every one of those posts lands on is the same: feed the
  generator several samples, including the awkward ones, and validate
  at the boundary. SchemaForge is built around exactly that workflow.

## Features

- **Multi-sample merging**: paste a single JSON document, JSON Lines
  (one record per line), an array of records, or drop a .json/.jsonl
  file. Fields present in every sample become `required`; fields that
  sometimes vanish become optional; fields that are sometimes `null`
  become nullable unions.
- **Three outputs from one inference**: JSON Schema (draft 2020-12 or
  draft-07), TypeScript interfaces (named nested types, optional `?`,
  literal unions for enums), and a Zod schema with `z.infer` type.
- **Evidence-based enums**: a string field becomes an enum only when
  values actually repeat within a small set, and a warning tells you
  the enum was inferred so you can widen it.
- **Format detection**: email, date-time, date, time, uuid, ipv4 and
  uri, only when every observed value matches.
- **Honest warnings panel**: single-sample input, null-only fields,
  empty-array-only fields, mixed types, integer-only fields that may
  widen to number, unsafe big integers, and every optional field with
  its presence count (for example "Present in 2 of 3 objects").
- **Round-trip validator**: paste a fresh payload (or JSON Lines) and
  get path-level errors such as `$.items[0].qty expected integer, got
  string` before the payload reaches your code.
- **Options**: root type name, required mode (observed, none, all),
  strict contracts with `additionalProperties: false`, enum size cap,
  format and enum toggles, and optional observed min/max constraints.
- **Private by construction**: static files only, input kept in
  localStorage on your machine, copy and download buttons for output.

## How to run

Open `index.html` in any modern browser, or serve the folder:

```sh
npx serve .
# or
python3 -m http.server
```

Click "Load demo orders" to see three order samples merge into one
contract, then "Load a broken payload" and validate to see the
path-level errors.

## How inference works

Every sample is folded into one merged shape tree. Object fields track
how many parent objects contained them, arrays merge all items, string
fields track formats and value counts, numbers track integer versus
fraction (fractions widen `integer` to `number`), and `null` becomes a
union member instead of erasing the real type. The three generators and
the validator all read that same tree, so the outputs cannot disagree
with each other.

## Tests

```sh
node smoke-test.js            # 41 core checks
node tools/dom-smoke-test.js  # 16 UI checks against a DOM stub
```

## Limits, stated plainly

- Inference only knows what the samples show. A field present in every
  sample is treated as required even if the API sometimes omits it.
  Include an awkward sample where it is missing.
- The validator covers the schema subset SchemaForge generates (types,
  enums, formats, required, additionalProperties, items, anyOf,
  min/max). It is not a full JSON Schema implementation; use Ajv or
  your platform validator for hand-written schemas.
- Zod output uses the classic string checks (`.email()`, `.uuid()`,
  `.datetime()` and friends). On Zod v4 these still work but are
  deprecated in favour of the `z.iso` / top-level formats.
- Input is strict JSON. Comments and trailing commas are rejected with
  the line number so you can fix them fast.

## License

MIT. See [LICENSE](LICENSE).
