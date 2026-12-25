/* SchemaForge UI wiring. All logic lives in core.js. */
(function () {
  'use strict';
  var C = window.SchemaForgeCore;
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var currentTab = 'schema';
  var last = null;

  function readOpts() {
    return {
      rootName: el('rootName').value.trim() || 'Root',
      draft: el('draftSelect').value,
      requiredMode: el('requiredSelect').value,
      additionalProperties: el('additionalSelect').value,
      enumMaxDistinct: parseInt(el('enumMax').value, 10) || 8,
      detectEnums: el('enumsChk').checked,
      detectFormats: el('formatsChk').checked,
      includeConstraints: el('constraintsChk').checked,
      arrayAsSamples: el('arraySamplesChk').checked
    };
  }

  function outputText() {
    if (!last || !last.ok) return '';
    if (currentTab === 'ts') return last.typescript;
    if (currentTab === 'zod') return last.zod;
    return JSON.stringify(last.schema, null, 2) + '\n';
  }

  function renderTabs() {
    el('tabSchema').classList.toggle('active', currentTab === 'schema');
    el('tabTs').classList.toggle('active', currentTab === 'ts');
    el('tabZod').classList.toggle('active', currentTab === 'zod');
  }

  function generate() {
    var text = el('sampleInput').value;
    var status = el('statusLine');
    try { localStorage.setItem('schemaforge:input', text); } catch (e) { /* private mode */ }
    if (!text.trim()) {
      last = null;
      status.textContent = '';
      status.className = 'status';
      el('statsLine').textContent = '';
      el('outputPre').textContent = 'Paste samples above, or load the demo.';
      el('warningsList').innerHTML = '<li class="muted">Warnings appear here after generation.</li>';
      return;
    }
    last = C.generate(text, readOpts());
    if (!last.ok) {
      status.textContent = last.error;
      status.className = 'status error';
      el('statsLine').textContent = '';
      el('outputPre').textContent = 'Fix the input above and the contract regenerates automatically.';
      el('warningsList').innerHTML = '<li class="muted">No schema yet.</li>';
      return;
    }
    status.textContent = 'Generated from ' + last.mode + '. Every sample validates against this schema.';
    status.className = 'status ok';
    var s = last.stats;
    el('statsLine').textContent = s.samples + ' sample(s), ' + s.fields + ' fields, ' +
      s.optional + ' optional, ' + s.nullable + ' nullable, max depth ' + s.maxDepth + '.';
    el('outputPre').textContent = outputText();
    if (last.warnings.length) {
      el('warningsList').innerHTML = last.warnings.map(function (w) {
        return '<li class="' + w.level + '"><span class="path">' + esc(w.path) + '</span> ' +
          esc(w.message) + '</li>';
      }).join('');
    } else {
      el('warningsList').innerHTML = '<li class="muted">No warnings. The samples agree on every field.</li>';
    }
  }

  function setTab(tab) {
    currentTab = tab;
    renderTabs();
    if (last && last.ok) el('outputPre').textContent = outputText();
  }

  el('tabSchema').addEventListener('click', function () { setTab('schema'); });
  el('tabTs').addEventListener('click', function () { setTab('ts'); });
  el('tabZod').addEventListener('click', function () { setTab('zod'); });

  ['sampleInput'].forEach(function (id) { el(id).addEventListener('input', generate); });
  ['rootName', 'draftSelect', 'requiredSelect', 'additionalSelect', 'enumMax',
   'enumsChk', 'formatsChk', 'constraintsChk', 'arraySamplesChk'].forEach(function (id) {
    el(id).addEventListener('input', generate);
    el(id).addEventListener('change', generate);
  });

  el('demoBtn').addEventListener('click', function () {
    el('sampleInput').value = C.DEMO_TEXT;
    el('rootName').value = 'Order';
    generate();
  });
  el('clearBtn').addEventListener('click', function () {
    el('sampleInput').value = '';
    el('validatorInput').value = '';
    el('validatorResults').innerHTML = 'No validation run yet.';
    el('validatorResults').className = 'results muted';
    generate();
  });
  el('formatBtn').addEventListener('click', function () {
    var parsed = C.parseSamples(el('sampleInput').value, readOpts());
    if (!parsed.ok) {
      el('statusLine').textContent = parsed.error;
      el('statusLine').className = 'status error';
      return;
    }
    el('sampleInput').value = parsed.samples.length === 1
      ? JSON.stringify(parsed.samples[0], null, 2)
      : parsed.samples.map(function (s) { return JSON.stringify(s); }).join('\n');
    generate();
  });

  function readFile(file) {
    if (!file || typeof FileReader === 'undefined') return;
    var reader = new FileReader();
    reader.onload = function () {
      el('sampleInput').value = String(reader.result || '');
      generate();
    };
    reader.readAsText(file);
  }
  el('fileInput').addEventListener('change', function () {
    readFile(el('fileInput').files && el('fileInput').files[0]);
  });
  el('sampleInput').addEventListener('dragover', function (e) { e.preventDefault(); });
  el('sampleInput').addEventListener('drop', function (e) {
    e.preventDefault();
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) readFile(files[0]);
  });

  el('copyBtn').addEventListener('click', function () {
    var text = outputText();
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        el('statusLine').textContent = 'Copied to clipboard.';
        el('statusLine').className = 'status ok';
      });
    } else {
      el('statusLine').textContent = 'Clipboard unavailable here. Select the output and copy manually.';
      el('statusLine').className = 'status error';
    }
  });
  el('downloadBtn').addEventListener('click', function () {
    var text = outputText();
    if (!text) return;
    var names = { schema: 'schema.json', ts: 'types.ts', zod: 'schema.ts' };
    var blob = new Blob([text], { type: 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = names[currentTab];
    a.click();
    URL.revokeObjectURL(a.href);
  });

  el('validatorDemoBtn').addEventListener('click', function () {
    el('validatorInput').value = C.DEMO_BAD;
  });
  el('validateBtn').addEventListener('click', function () {
    var box = el('validatorResults');
    if (!last || !last.ok) {
      box.innerHTML = '<span class="fail">Generate a schema first</span> (paste samples or load the demo), then validate.';
      box.className = 'results';
      return;
    }
    var parsed = C.parseSamples(el('validatorInput').value, {});
    if (!parsed.ok) {
      box.innerHTML = '<span class="fail">' + esc(parsed.error) + '</span>';
      box.className = 'results';
      return;
    }
    var all = [];
    parsed.samples.forEach(function (sample, i) {
      C.validate(sample, last.schema).forEach(function (err) {
        all.push({ sample: i + 1, path: err.path, message: err.message });
      });
    });
    box.className = 'results';
    if (!all.length) {
      box.innerHTML = '<span class="pass">PASS</span> ' + parsed.samples.length +
        ' payload(s) match the generated contract.';
    } else {
      box.innerHTML = '<span class="fail">FAIL</span> ' + all.length + ' problem(s):<ul>' +
        all.map(function (err) {
          return '<li>' + (parsed.samples.length > 1 ? 'Sample ' + err.sample + ' ' : '') +
            '<span class="path">' + esc(err.path) + '</span> ' + esc(err.message) + '</li>';
        }).join('') + '</ul>';
    }
  });

  /* restore previous session */
  try {
    var saved = localStorage.getItem('schemaforge:input');
    if (saved) el('sampleInput').value = saved;
  } catch (e) { /* private mode */ }
  renderTabs();
  generate();
})();
