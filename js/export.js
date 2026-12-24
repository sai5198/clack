/* Clack export builders: TXT, Word (.doc) and print markup for PDF. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./logic.js'), require('./script.js'));
  else root.ClackExport = factory(root.ClackLogic, root.ClackScript);
})(typeof self !== 'undefined' ? self : this, function (L, S) {
  'use strict';
  const esc = L.escapeHtml;

  const DOC_SCRIPT_STYLE = {
    action: 'margin:0;',
    scene: 'margin:0;font-weight:bold;text-transform:uppercase;',
    character: 'margin:0 0 0 2.2in;text-transform:uppercase;',
    dialogue: 'margin:0 1.2in 0 1in;',
    parenthetical: 'margin:0 1.8in 0 1.6in;',
    transition: 'margin:0;text-align:right;'
  };

  function buildTxt(d) {
    const title = (d.title || '').trim();
    const body = L.draftBody(d);
    const parts = [];
    if (title) { parts.push(title); parts.push(''); }
    parts.push(body);
    return parts.join('\n').replace(/\r?\n/g, '\r\n').replace(/\s+$/, '') + '\r\n';
  }

  function docScriptBody(d) {
    const lines = String(d.content || '').replace(/\r\n?/g, '\n').split('\n');
    let sceneNum = 0;
    return lines.map(function (raw) {
      const type = S.classifyScriptLine(raw);
      if (type === 'blank') return '<p style="margin:0;line-height:12pt">&nbsp;</p>';
      const text = raw.trim();
      let num = '';
      if (type === 'scene') { sceneNum += 1; num = sceneNum + '. '; }
      const shown = (type === 'character' || type === 'scene') ? text.toUpperCase() : text;
      return '<p style="' + DOC_SCRIPT_STYLE[type] + '">' + num + esc(shown) + '</p>';
    }).join('');
  }

  function buildDocHtml(d) {
    const title = (d.title || '').trim();
    let body = '';
    if (d.mode === 'script') {
      body = docScriptBody(d);
    } else if (d.mode === 'story' && Array.isArray(d.chapters) && d.chapters.length) {
      body = d.chapters.map(function (c, i) {
        const brk = i > 0 ? '<br clear="all" style="page-break-before:always">' : '';
        return brk + '<h2 style="font-size:14pt;margin:22pt 0 10pt">' + esc(c.title || ('Chapter ' + (i + 1))) + '</h2>' +
          '<div style="white-space:pre-wrap">' + esc(c.content || '') + '</div>';
      }).join('');
    } else {
      body = '<div style="white-space:pre-wrap">' + esc(d.content || '') + '</div>';
    }
    const head = title ? '<h1 style="font-size:20pt;text-align:center;margin:0 0 22pt">' + esc(title) + '</h1>' : '';
    return '<!DOCTYPE html>\n' +
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">\n' +
      '<head><meta charset="utf-8"><meta name="generator" content="Clack"><title>' + esc(title || 'Clack draft') + '</title>\n' +
      '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->\n' +
      '<style>\n' +
      '@page { size: 8.5in 11in; margin: 1in; }\n' +
      'body { font-family: "Courier New", Courier, monospace; font-size: 12pt; line-height: 1.5; color: #000; }\n' +
      'p { margin: 0; }\n' +
      '</style></head>\n<body>\n' + head + body + '\n</body></html>\n';
  }

  function buildPrintHtml(d) {
    const title = (d.title || '').trim();
    if (d.mode === 'script') {
      const pages = S.paginateScreenplay(d.content || '');
      const head = title ? '' : '';
      return '<div class="print-doc print-script">' + head + S.screenplayPagesHtml(pages) + '</div>';
    }
    let body;
    if (d.mode === 'story' && Array.isArray(d.chapters) && d.chapters.length) {
      body = d.chapters.map(function (c, i) {
        const t = c.title || ('Chapter ' + (i + 1));
        return '<h2 class="print-chapter">' + esc(t) + '</h2><div class="print-body">' + esc(c.content || '') + '</div>';
      }).join('');
    } else {
      body = '<div class="print-body">' + esc(d.content || '') + '</div>';
    }
    const head = title ? '<h1 class="print-title">' + esc(title) + '</h1>' : '';
    return '<div class="print-doc">' + head + body + '</div>';
  }

  return { buildTxt: buildTxt, buildDocHtml: buildDocHtml, buildPrintHtml: buildPrintHtml };
});
