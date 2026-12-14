// Google search suggestions: loads the real content-script files and CSS into
// jsdom with markup shaped like Google's search box and suggestion dropdown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const FILES = ['src/shared/normalize.js', 'src/shared/rules.js', 'src/shared/overlay.js', 'src/shared/scanner.js', 'src/platforms/google.js'].map(read);
const CSS = read('src/content/content.css') + read('src/content/prehide-google.css');

const NOW = Date.now();
const DOOMSDAY = { id: 'a', name: 'Avengers: Doomsday', keywords: ['Avengers Doomsday', 'Doctor Doom'], enabled: true };
const flush = () => new Promise((r) => setTimeout(r, 40));

const suggestion = (id, text, extra = '') =>
  `<li id="${id}" role="presentation"><div role="option" aria-label="${text}"><div class="wM6W7d"><span>${text}</span></div>${extra}</div></li>`;

function setup({ query = '', suggestions = [], listInsideForm = true } = {}) {
  const list = `<ul role="listbox" id="Alh6id">${suggestions.join('')}</ul>`;
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${CSS}</style></head><body>` +
      `<form action="/search" role="search"><textarea name="q" aria-controls="Alh6id">${query}</textarea>` +
      `${listInsideForm ? `<div class="aajZCb">${list}</div>` : ''}</form>` +
      `${listInsideForm ? '' : `<div class="popup">${list}</div>`}` +
      `<div id="results"><h3>Avengers Doomsday ending explained</h3></div>` +
      `</body></html>`,
    { runScripts: 'outside-only', pretendToBeVisual: true },
  );
  const w = dom.window;
  for (const code of FILES) w.eval(code);
  const SG = w.SpoilerGuard;
  const adapter = SG.platforms.google;
  const scanner = SG.createScanner(adapter, w.document);
  const html = w.document.documentElement;
  const apply = (rules) => {
    const compiled = SG.compileRules(rules, NOW);
    scanner.setRules(compiled);
    adapter.onRules(compiled);
    html.classList.toggle('sg-armed', compiled.length > 0);
  };
  const $ = (sel) => w.document.querySelector(sel);
  const shown = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = w.getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    }
    return true;
  };
  const type = (text) => {
    const box = $('textarea[name="q"]');
    box.value = text;
    box.dispatchEvent(new w.Event('input', { bubbles: true }));
  };
  return { w, SG, apply, $, shown, type, html };
}

test('typing a matching query hides the whole suggestion list', () => {
  const g = setup({ suggestions: [suggestion('s1', 'avengers doomsday cast'), suggestion('s2', 'avengers doomsday release date')] });
  g.apply([DOOMSDAY]);
  g.type('Avengers: Doomsday');
  assert.ok(g.html.classList.contains('sg-suggest-blocked'));
  assert.equal(g.shown(g.$('[role="listbox"]')), false);
});

test('the list is hidden as soon as the query matches, before suggestions arrive', async () => {
  const g = setup();
  g.apply([DOOMSDAY]);
  g.type('avengers doomsday');
  // Google renders suggestions after the keystroke.
  g.$('[role="listbox"]').insertAdjacentHTML('beforeend', suggestion('late', 'avengers doomsday ending'));
  assert.equal(g.shown(g.$('#late')), false, 'never visible, not even before the scanner runs');
  await flush();
  assert.equal(g.shown(g.$('#late')), false);
});

test('a non-matching query keeps the list but removes matching suggestions', async () => {
  const g = setup();
  g.apply([DOOMSDAY]);
  g.type('avengers');
  g.$('[role="listbox"]').insertAdjacentHTML('beforeend',
    suggestion('a1', 'avengers doomsday trailer') +
    suggestion('a2', 'avengers endgame') +
    suggestion('a3', 'avengers secret wars') +
    suggestion('a4', 'doctor doom actor'));
  assert.equal(g.shown(g.$('#a2')), false, 'pre-hidden until checked');
  await flush();
  assert.ok(!g.html.classList.contains('sg-suggest-blocked'));
  assert.equal(g.shown(g.$('[role="listbox"]')), true);
  assert.equal(g.shown(g.$('#a1')), false);
  assert.equal(g.shown(g.$('#a4')), false);
  assert.equal(g.shown(g.$('#a2')), true);
  assert.equal(g.shown(g.$('#a3')), true);
  assert.ok(g.$('#a1').classList.contains('sg-removed'));
  assert.equal(g.$('#a1').querySelectorAll('.sg-overlay-host').length, 0, 'removed, never covered');
});

test('keeping typing past a match keeps the list hidden; deleting back brings it back', () => {
  const g = setup({ suggestions: [suggestion('s1', 'avengers endgame')] });
  g.apply([DOOMSDAY]);
  g.type('avengers doomsday');
  g.type('avengers doomsday who dies');
  assert.ok(g.html.classList.contains('sg-suggest-blocked'));
  g.type('avengers');
  assert.ok(!g.html.classList.contains('sg-suggest-blocked'));
  assert.equal(g.shown(g.$('#s1')), true);
});

test('each keyword of the rule counts, with any capitals and punctuation', () => {
  const g = setup();
  g.apply([DOOMSDAY]);
  for (const q of ['DOCTOR DOOM', 'doctor-doom origin', '#AvengersDoomsday']) {
    g.type(q);
    assert.ok(g.html.classList.contains('sg-suggest-blocked'), q);
  }
  g.type('doomsday prepping');
  assert.ok(!g.html.classList.contains('sg-suggest-blocked'));
});

test('a results page with a matching query already in the box hides suggestions on focus', () => {
  const g = setup({ query: 'avengers doomsday', suggestions: [suggestion('s1', 'avengers doomsday reviews')] });
  g.apply([DOOMSDAY]);
  assert.ok(g.html.classList.contains('sg-suggest-blocked'), 'checked when rules load');
  g.html.classList.remove('sg-suggest-blocked');
  g.$('textarea').dispatchEvent(new g.w.FocusEvent('focusin', { bubbles: true }));
  assert.ok(g.html.classList.contains('sg-suggest-blocked'));
});

test('turning the rule off (or pausing) brings suggestions back', async () => {
  const g = setup({ suggestions: [suggestion('s1', 'avengers doomsday trailer')] });
  g.apply([DOOMSDAY]);
  g.type('avengers doomsday');
  await flush();
  g.apply([{ ...DOOMSDAY, enabled: false }]);
  assert.ok(!g.html.classList.contains('sg-suggest-blocked'));
  assert.equal(g.shown(g.$('#s1')), true);
  assert.ok(!g.$('#s1').classList.contains('sg-removed'));
});

test('a rule that has not started yet does not hide anything', () => {
  const g = setup({ suggestions: [suggestion('s1', 'avengers doomsday trailer')] });
  g.apply([{ ...DOOMSDAY, startsAt: NOW + 3600 * 1000 }]);
  g.type('avengers doomsday');
  assert.ok(!g.html.classList.contains('sg-suggest-blocked'));
  assert.equal(g.shown(g.$('#s1')), true);
});

test('a suggestion list rendered outside the form is found through aria-controls', async () => {
  const g = setup({ listInsideForm: false });
  g.apply([DOOMSDAY]);
  g.type('avengers doomsday');
  assert.ok(g.$('#Alh6id').classList.contains('sg-suggest-list'));
  assert.equal(g.shown(g.$('#Alh6id')), false);
  g.type('avengers');
  g.$('#Alh6id').insertAdjacentHTML('beforeend', suggestion('o1', 'avengers doomsday leak') + suggestion('o2', 'avengers endgame'));
  await flush();
  assert.equal(g.shown(g.$('#o1')), false);
  assert.equal(g.shown(g.$('#o2')), true);
});

test('entity suggestions with an image are matched on their label too', async () => {
  const g = setup();
  g.apply([DOOMSDAY]);
  g.type('aveng');
  g.$('[role="listbox"]').insertAdjacentHTML('beforeend',
    `<li id="e1" role="presentation"><div role="option"><img alt="Avengers: Doomsday"><span>Avengers</span><span>2026 film</span></div></li>`);
  await flush();
  assert.equal(g.shown(g.$('#e1')), false);
});

test('only the suggestion list is touched, not results or other page text (yet)', async () => {
  const g = setup();
  g.apply([DOOMSDAY]);
  g.type('avengers doomsday');
  await flush();
  assert.equal(g.shown(g.$('#results h3')), true);
  assert.equal(g.shown(g.$('textarea')), true, 'the search box itself stays');
});

test('YouTube and Instagram are unaffected by the Google adapter', () => {
  const g = setup();
  assert.equal(g.SG.platforms.google.matchesHost('www.youtube.com'), false);
  assert.equal(g.SG.platforms.google.matchesHost('www.google.com'), true);
  assert.equal(g.SG.platforms.google.matchesHost('mail.google.com'), false);
});
