/* Script (screenplay) helpers: line types, Tab cycling, pagination and print markup. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./logic.js'));
  else root.ClackScript = factory(root.ClackLogic);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  const INDENT = { action: 0, character: 22, dialogue: 10, parenthetical: 16, transition: 0 };
  const SCENE_RE = /^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\.?|EXT\.?|I\/E)(\s|$)/i;
  const CYCLE = ['action', 'character', 'dialogue', 'parenthetical', 'transition'];

  /* Screenplay pages are 55 lines of 12pt Courier. Widths are in characters (12pt Courier = 7.2pt per char). */
  const METRICS = {
    pageLines: 55,
    chars: { action: 60, scene: 60, transition: 60, character: 35, dialogue: 35, parenthetical: 26 }
  };

  function classifyScriptLine(raw) {
    const line = String(raw == null ? '' : raw).replace(/\s+$/, '');
    const t = line.trim();
    if (!t) return 'blank';
    const indent = line.length - line.replace(/^\s+/, '').length;
    if (SCENE_RE.test(t)) return 'scene';
    if (indent >= 18) return 'character';
    if (indent >= 14) return 'parenthetical';
    if (indent >= 8) return 'dialogue';
    if (t === t.toUpperCase() && /TO:$/.test(t)) return 'transition';
    if (t === t.toUpperCase() && /^(FADE (IN|OUT)\.?|FADE TO BLACK\.?|CUT TO BLACK\.?)$/.test(t)) return 'transition';
    return 'action';
  }

  function nextScriptType(type, reverse) {
    if (type === 'scene' || type === 'blank') return reverse ? 'action' : 'character';
    const i = CYCLE.indexOf(type);
    if (i < 0) return 'action';
    return CYCLE[(i + (reverse ? -1 : 1) + CYCLE.length) % CYCLE.length];
  }

  /* Rewrite one line as the given element type. Indentation does the work; no hidden markup. */
  function setScriptLineType(raw, type) {
    const t = String(raw == null ? '' : raw).trim();
    const pad = ' '.repeat(INDENT[type] || 0);
    if (!t) return pad;
    let text = t.replace(/^\(+/, '').replace(/\)+$/, '').trim();
    if (type === 'character' || type === 'transition') text = text.toUpperCase();
    if (type === 'parenthetical') text = '(' + text + ')';
    if (type === 'transition' && text && !/TO:$/.test(text) && !/^FADE (IN|OUT)\.?$/.test(text) && !/BLACK\.?$/.test(text)) text += ' TO:';
    /* Going back from a transition to action drops the trailing "TO:". */
    if (type === 'action') text = text.replace(/\s+TO:$/, '');
    return pad + text;
  }

  function wrapText(text, width) {
    const words = String(text == null ? '' : text).split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (let i = 0; i < words.length; i++) {
      let w = words[i];
      if (!cur) cur = w;
      else if ((cur + ' ' + w).length <= width) cur += ' ' + w;
      else { lines.push(cur); cur = w; }
      while (cur.length > width) { lines.push(cur.slice(0, width)); cur = cur.slice(width); }
    }
    if (cur || !lines.length) lines.push(cur);
    return lines;
  }

  function paginateScreenplay(text) {
    const rawLines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    const flow = [];
    let sceneNum = 0;
    for (let i = 0; i < rawLines.length; i++) {
      const raw = rawLines[i];
      const type = classifyScriptLine(raw);
      if (type === 'blank') { flow.push({ type: 'blank', text: '', sceneNumber: null }); continue; }
      const content = raw.trim();
      let num = null;
      if (type === 'scene') { sceneNum += 1; num = sceneNum; }
      const wrapped = wrapText(content, METRICS.chars[type]);
      for (let j = 0; j < wrapped.length; j++) {
        flow.push({ type: type, text: wrapped[j], sceneNumber: j === 0 ? num : null });
      }
    }
    while (flow.length && flow[0].type === 'blank') flow.shift();
    while (flow.length && flow[flow.length - 1].type === 'blank') flow.pop();

    const perPage = METRICS.pageLines;
    const pages = [[]];
    for (let k = 0; k < flow.length; k++) {
      const line = flow[k];
      let cur = pages[pages.length - 1];
      const isKeep = line.type === 'scene' || line.type === 'character';
      /* A scene heading or character cue must not sit alone at the bottom of a page. */
      if (isKeep && cur.length >= perPage - 1) { pages.push([]); cur = pages[pages.length - 1]; }
      if (cur.length >= perPage) { pages.push([]); cur = pages[pages.length - 1]; }
      cur.push(line);
    }
    return pages;
  }

  function screenplayPagesHtml(pages) {
    const esc = L.escapeHtml;
    return pages.map(function (lines, pi) {
      const rows = lines.map(function (l) {
        if (l.type === 'blank') return '<div class="sp-line sp-blank">&nbsp;</div>';
        const gutter = l.sceneNumber != null ? '<span class="sp-num">' + l.sceneNumber + '</span>' : '';
        return '<div class="sp-line sp-' + l.type + '">' + gutter + '<span class="sp-text">' + esc(l.text) + '</span></div>';
      }).join('');
      const num = pi === 0 ? '' : '<div class="sp-pagenum">' + (pi + 1) + '.</div>';
      return '<section class="sp-page">' + num + rows + '</section>';
    }).join('');
  }

  return {
    INDENT: INDENT, METRICS: METRICS,
    classifyScriptLine: classifyScriptLine,
    nextScriptType: nextScriptType,
    setScriptLineType: setScriptLineType,
    wrapText: wrapText,
    paginateScreenplay: paginateScreenplay,
    screenplayPagesHtml: screenplayPagesHtml
  };
});
