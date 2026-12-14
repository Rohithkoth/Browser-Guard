// DOM tests: load the real content-script files into jsdom and check what the
// scanner does to YouTube- and Instagram-shaped markup.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const FILES = [
  'src/shared/normalize.js',
  'src/shared/rules.js',
  'src/shared/overlay.js',
  'src/shared/scanner.js',
  'src/shared/details.js',
  'src/platforms/youtube.js',
  'src/platforms/instagram.js',
].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));

const NOW = Date.now();
const DOOMSDAY = { id: 'a', name: 'Avengers: Doomsday', keywords: ['Avengers Doomsday', 'Doctor Doom'], enabled: true, expiresAt: null };
const GTA = { id: 'b', name: 'GTA VI', keywords: ['GTA 6', 'GTA VI'], enabled: true, expiresAt: null };

// Changes are checked on the next animation frame (~16ms in jsdom).
const flush = () => new Promise((resolve) => setTimeout(resolve, 40));

function setup(body, platform = 'youtube') {
  const dom = new JSDOM(`<!doctype html><html><body>${body}</body></html>`, { runScripts: 'outside-only', pretendToBeVisual: true });
  for (const code of FILES) dom.window.eval(code);
  const w = dom.window;
  const SG = w.SpoilerGuard;
  const scanner = SG.createScanner(SG.platforms[platform], w.document);
  const apply = (rules) => scanner.setRules(SG.compileRules(rules, NOW));
  const $ = (sel) => w.document.querySelector(sel);
  const hostOf = (card) => [...card.children].find((c) => c.classList.contains('sg-overlay-host')) || null;
  return { w, SG, scanner, apply, $, hostOf };
}

const ytCard = (id, title) =>
  `<ytd-rich-item-renderer id="${id}"><a id="thumbnail" href="/watch?v=${id}"><img src="t.jpg"></a>` +
  `<yt-formatted-string id="video-title">${title}</yt-formatted-string></ytd-rich-item-renderer>`;

test('matching card is concealed, unrelated card is untouched', () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers: Doomsday ENDING explained') + ytCard('safe', 'Cooking pasta'));
  apply([DOOMSDAY]);
  assert.ok($('#spoiler').classList.contains('sg-concealed'));
  assert.ok(hostOf($('#spoiler')));
  assert.ok(!$('#safe').classList.contains('sg-concealed'));
  assert.equal(hostOf($('#safe')), null);
  assert.ok($('#spoiler').hasAttribute('data-sg-checked'));
  assert.ok($('#safe').hasAttribute('data-sg-checked'));
});

test('overlay names the rule but never the keyword that matched', () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Doctor Doom reveal'));
  apply([DOOMSDAY]);
  const label = hostOf($('#spoiler')).getAttribute('aria-label');
  assert.equal(label, 'Blocked by Spoiler Guard: Avengers: Doomsday');
  assert.doesNotMatch(label.toLowerCase(), /doctor doom/);
});

test('item matching several rules lists each rule once', () => {
  const { apply, $, hostOf } = setup(ytCard('both', 'Doctor Doom in GTA 6'));
  apply([DOOMSDAY, GTA]);
  assert.equal(hostOf($('#both')).getAttribute('aria-label'), 'Blocked by Spoiler Guard: Avengers: Doomsday, GTA VI');
  apply([DOOMSDAY, GTA]);
  assert.equal($('#both').querySelectorAll('.sg-overlay-host').length, 1);
});

test('cards added after load are concealed (infinite scroll)', async () => {
  const { w, apply, $ } = setup('<div id="feed"></div>');
  apply([DOOMSDAY]);
  const wrapper = w.document.createElement('div');
  wrapper.innerHTML = ytCard('late', 'Avengers Doomsday leaked set photos') + ytCard('late-safe', 'Lo-fi beats');
  $('#feed').append(wrapper);
  await flush();
  assert.ok($('#late').classList.contains('sg-concealed'));
  assert.ok(!$('#late-safe').classList.contains('sg-concealed'));
  assert.ok($('#late-safe').hasAttribute('data-sg-checked'));
});

test('a reused card is re-checked when its title changes', async () => {
  const { apply, $ } = setup(ytCard('reused', 'Cooking pasta'));
  apply([DOOMSDAY]);
  assert.ok(!$('#reused').classList.contains('sg-concealed'));

  $('#video-title').textContent = 'Avengers Doomsday post-credits scene';
  await flush();
  assert.ok($('#reused').classList.contains('sg-concealed'));

  $('#video-title').firstChild.data = 'Gardening tips';
  await flush();
  assert.ok(!$('#reused').classList.contains('sg-concealed'));
});

test('titles stored only in attributes are matched', () => {
  const { apply, $ } = setup(
    '<yt-lockup-view-model id="attr"><a href="/watch?v=1" aria-label="Avengers Doomsday trailer reaction"><img src="x.jpg"></a></yt-lockup-view-model>',
  );
  apply([DOOMSDAY]);
  assert.ok($('#attr').classList.contains('sg-concealed'));
});

test('turning a rule off restores the content; removing all rules stops observing', async () => {
  const { w, apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday') + ytCard('gta', 'GTA 6 map leak'));
  apply([DOOMSDAY, GTA]);
  apply([{ ...DOOMSDAY, enabled: false }, GTA]);
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
  assert.equal(hostOf($('#spoiler')), null);
  assert.ok($('#gta').classList.contains('sg-concealed'));

  apply([]);
  assert.equal(w.document.querySelectorAll('.sg-concealed, .sg-overlay-host').length, 0);

  // With nothing active, new cards are left alone.
  w.document.body.insertAdjacentHTML('beforeend', ytCard('after', 'Avengers Doomsday'));
  await flush();
  assert.ok(!$('#after').classList.contains('sg-concealed'));
});

test('an expired rule unblocks content the same way as turning it off', () => {
  const { SG, scanner, $ } = setup(ytCard('spoiler', 'Avengers Doomsday'));
  const expiring = { ...DOOMSDAY, expiresAt: NOW + 1000 };
  scanner.setRules(SG.compileRules([expiring], NOW));
  assert.ok($('#spoiler').classList.contains('sg-concealed'));
  scanner.setRules(SG.compileRules([expiring], NOW + 1000));
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
});

test('nested cards get a single overlay on the outer card', () => {
  const { apply, $ } = setup(
    '<ytd-rich-item-renderer id="outer"><yt-lockup-view-model id="inner"><h3>Avengers Doomsday</h3></yt-lockup-view-model></ytd-rich-item-renderer>',
  );
  apply([DOOMSDAY]);
  assert.ok($('#outer').classList.contains('sg-concealed'));
  assert.ok(!$('#inner').classList.contains('sg-concealed'));
  assert.equal($('#outer').querySelectorAll('.sg-overlay-host').length, 1);
});

test('clicks and hovers on the overlay never reach the hidden item', () => {
  const { w, apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday'));
  apply([DOOMSDAY]);
  let reached = 0;
  $('#spoiler').addEventListener('click', () => reached++);
  $('#spoiler').addEventListener('mouseover', () => reached++);
  const host = hostOf($('#spoiler'));
  const click = new w.MouseEvent('click', { bubbles: true, cancelable: true });
  host.dispatchEvent(click);
  host.dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true }));
  assert.equal(reached, 0);
  assert.ok(click.defaultPrevented);
});

test('Instagram: feed post caption and hashtags, grid tile alt text', () => {
  const { apply, $ } = setup(
    '<article id="post"><img alt="Photo by someone"><span>can not believe that ending #AvengersDoomsday</span></article>' +
    '<article id="post-safe"><img alt="Photo of a sunset"><span>beach day</span></article>' +
    '<a id="tile" href="/p/ABC123/"><img alt="May be an image of Doctor Doom and text"></a>' +
    '<a id="tile-safe" href="/p/XYZ789/"><img alt="May be an image of a dog"></a>',
    'instagram',
  );
  apply([DOOMSDAY]);
  assert.ok($('#post').classList.contains('sg-concealed'));
  assert.ok(!$('#post-safe').classList.contains('sg-concealed'));
  assert.ok($('#tile').classList.contains('sg-concealed'));
  assert.ok(!$('#tile-safe').classList.contains('sg-concealed'));
});

test('Instagram: a post link inside a feed article is covered by the article only', () => {
  const { apply, $ } = setup(
    '<article id="post"><a id="inner-link" href="/p/ABC/"><img alt="x"></a><span>Doctor Doom!!</span></article>',
    'instagram',
  );
  apply([DOOMSDAY]);
  assert.ok($('#post').classList.contains('sg-concealed'));
  assert.ok(!$('#inner-link').classList.contains('sg-concealed'));
});

test('rule names are inserted as text, never as HTML', () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday'));
  const evil = { ...DOOMSDAY, name: '<img src=x onerror=alert(1)>' };
  apply([evil]);
  assert.equal($('#spoiler').querySelectorAll('img[onerror]').length, 0);
  assert.match(hostOf($('#spoiler')).getAttribute('aria-label'), /<img src=x/);
});

// Regression: inner cards were never marked checked, so the pre-hide CSS kept
// every nested card (YouTube home/channel grids, Instagram feed images) invisible.
test('nested cards are marked checked, so pre-hide never keeps them hidden', async () => {
  const nested = (id, title) =>
    `<ytd-rich-item-renderer id="${id}"><yt-lockup-view-model id="${id}-inner"><h3>${title}</h3></yt-lockup-view-model></ytd-rich-item-renderer>`;
  const { w, apply, $ } = setup('<div id="grid">' + nested('safe', 'Cooking pasta') + nested('spoiler', 'Avengers Doomsday') + '</div>');
  apply([DOOMSDAY]);
  for (const id of ['safe', 'safe-inner', 'spoiler', 'spoiler-inner']) {
    assert.ok($('#' + id).hasAttribute('data-sg-checked'), `${id} should be checked`);
  }

  $('#grid').insertAdjacentHTML('beforeend', nested('late', 'Lo-fi beats'));
  await flush();
  assert.ok($('#late').hasAttribute('data-sg-checked'));
  assert.ok($('#late-inner').hasAttribute('data-sg-checked'));
  assert.equal(w.document.querySelectorAll('.sg-concealed').length, 1);
});

test('Instagram: the post link inside a feed article is marked checked', () => {
  const { apply, $ } = setup(
    '<article id="post"><a id="inner-link" href="/p/ABC/"><img alt="a dog"></a><span>beach day</span></article>',
    'instagram',
  );
  apply([DOOMSDAY]);
  assert.ok($('#post').hasAttribute('data-sg-checked'));
  assert.ok($('#inner-link').hasAttribute('data-sg-checked'));
});

// Helpers for the cover's internals (the shadow root is closed, so tests use
// the handles the overlay keeps on its host element).
const cover = (h) => h._sg;
const buttonText = (h) => cover(h).button.textContent;

test('reveal is two steps: title first (with confirm), then the video', async () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday ending') + ytCard('other', 'Doctor Doom'));
  apply([DOOMSDAY]);
  const host = hostOf($('#spoiler'));
  assert.equal(buttonText(host), 'Show title');
  assert.equal(cover(host).titleEl.hidden, true);

  cover(host).button.click();
  assert.equal(buttonText(host), 'Click again to show title');
  assert.equal(cover(host).titleEl.hidden, true, 'first click only arms it');

  cover(host).button.click();
  assert.equal(cover(host).titleEl.hidden, false);
  assert.equal(cover(host).titleEl.textContent, 'Avengers Doomsday ending');
  assert.ok($('#spoiler').classList.contains('sg-concealed'), 'thumbnail still covered after the title');
  assert.equal(buttonText(host), 'Show video');

  cover(host).button.click();
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
  assert.equal(hostOf($('#spoiler')), null);
  assert.ok($('#other').classList.contains('sg-concealed'), 'other items stay covered');

  // Stays revealed when the card's text changes in place (e.g. a view count
  // updating) or rules are re-applied.
  $('#spoiler').append(' 1.3M views');
  await flush();
  apply([DOOMSDAY]);
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
});

test('the title confirm times out back to "Show title"', async () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday ending'));
  apply([DOOMSDAY]);
  const host = hostOf($('#spoiler'));
  const realTimeout = host.ownerDocument.defaultView.setTimeout;
  cover(host).button.click();
  assert.equal(buttonText(host), 'Click again to show title');
  await new Promise((r) => realTimeout(r, 3100));
  assert.equal(buttonText(host), 'Show title');
  assert.equal(cover(host).titleEl.hidden, true);
});

test('cards with no title found use a single "Show anyway" step', () => {
  const { apply, $, hostOf } = setup(
    '<yt-lockup-view-model id="bare"><a href="/watch?v=1" aria-label="Avengers Doomsday clip"><img src="x.jpg"></a></yt-lockup-view-model>',
  );
  apply([DOOMSDAY]);
  const host = hostOf($('#bare'));
  assert.equal(buttonText(host), 'Show anyway');
  cover(host).button.click();
  cover(host).button.click();
  assert.ok(!$('#bare').classList.contains('sg-concealed'));
});

test('"Show anyway" is forgotten when the card is reused for different content', async () => {
  const { apply, $, hostOf } = setup(ytCard('reused', 'Avengers Doomsday trailer'));
  apply([DOOMSDAY]);
  const host = hostOf($('#reused'));
  cover(host).button.click();
  cover(host).button.click();
  cover(host).button.click();
  assert.ok(!$('#reused').classList.contains('sg-concealed'));

  // YouTube swaps in a different video: new link and new title.
  $('#thumbnail').setAttribute('href', '/watch?v=different');
  $('#video-title').textContent = 'Avengers Doomsday ending explained';
  await flush();
  assert.ok($('#reused').classList.contains('sg-concealed'));
  assert.equal(buttonText(hostOf($('#reused'))), 'Show title');
});

test('a revealed title is not carried over when the card switches to another video', async () => {
  const { apply, $, hostOf } = setup(ytCard('reused', 'Avengers Doomsday trailer'));
  apply([DOOMSDAY]);
  const first = hostOf($('#reused'));
  cover(first).button.click();
  cover(first).button.click();
  assert.equal(cover(first).titleEl.hidden, false);

  $('#thumbnail').setAttribute('href', '/watch?v=different');
  $('#video-title').textContent = 'Doctor Doom final battle';
  await flush();
  const second = hostOf($('#reused'));
  assert.equal(cover(second).titleEl.hidden, true);
  assert.equal(buttonText(second), 'Show title');
});

// Current YouTube layout (lockup view model) with channel and upload time.
const lockup = (id, title, channel, meta) =>
  `<ytd-rich-item-renderer id="${id}"><yt-lockup-view-model>` +
  `<a class="thumb" href="/watch?v=${id}"><img src="t.jpg"></a>` +
  `<a href="/@${channel.replace(/\s/g, '')}"><img class="avatar" src="a.jpg"></a>` +
  `<h3 class="yt-lockup-metadata-view-model__title"><a href="/watch?v=${id}" title="${title}"><span>${title}</span></a></h3>` +
  `<div class="yt-content-metadata-view-model">` +
  `<div class="yt-content-metadata-view-model__metadata-row"><span class="yt-content-metadata-view-model__metadata-text"><a href="/@x">${channel}</a></span></div>` +
  `<div class="yt-content-metadata-view-model__metadata-row"><span class="yt-content-metadata-view-model__metadata-text">${meta}</span></div>` +
  `</div></yt-lockup-view-model></ytd-rich-item-renderer>`;

// Older layout, still used on some pages.
const classic = (id, title, channel, views, age) =>
  `<ytd-video-renderer id="${id}"><a id="thumbnail" href="/watch?v=${id}"><img src="t.jpg"></a>` +
  `<a id="video-title" title="${title}">${title}</a>` +
  `<ytd-channel-name><div id="text">${channel}</div></ytd-channel-name>` +
  `<div id="metadata-line"><span>${views}</span><span>${age}</span></div></ytd-video-renderer>`;

test('cover shows channel and upload time (current YouTube layout)', () => {
  const { apply, $, hostOf } = setup(lockup('v1', 'Avengers Doomsday ending', 'Movie Talk', '1.2M views • 3 days ago'));
  apply([DOOMSDAY]);
  const c = cover(hostOf($('#v1')));
  assert.equal(c.meta.textContent, 'Movie Talk · 3 days ago');
  assert.equal(c.meta.hidden, false);
  assert.equal(c.details.title, 'Avengers Doomsday ending');
});

test('cover shows channel and upload time (older YouTube layout)', () => {
  const { apply, $, hostOf } = setup(classic('v2', 'Doctor Doom explained', 'Comic Corner', '40K views', 'Streamed 2 weeks ago'));
  apply([DOOMSDAY]);
  const c = cover(hostOf($('#v2')));
  assert.equal(c.meta.textContent, 'Comic Corner · Streamed 2 weeks ago');
  assert.equal(c.details.title, 'Doctor Doom explained');
});

test('a channel name containing a blocked keyword is left off the cover', () => {
  const { apply, $, hostOf } = setup(lockup('v3', 'Ending explained', 'Doctor Doom Fan Club', '9K views • 1 day ago'));
  apply([DOOMSDAY]);
  const c = cover(hostOf($('#v3')));
  assert.equal(c.meta.textContent, '1 day ago');
  assert.doesNotMatch(c.meta.textContent.toLowerCase(), /doom/);
});

test('cover without any details found shows no empty detail line', () => {
  const { apply, $, hostOf } = setup(
    '<yt-lockup-view-model id="bare"><a href="/watch?v=1" aria-label="Avengers Doomsday clip"><img src="x.jpg"></a></yt-lockup-view-model>',
  );
  apply([DOOMSDAY]);
  assert.equal(cover(hostOf($('#bare'))).meta.hidden, true);
});

test('Instagram cover shows the author and post time; title is the caption', () => {
  const { apply, $, hostOf } = setup(
    '<article id="post"><header><a href="/someuser/"><img alt="someuser profile picture"></a><a href="/someuser/">someuser</a>' +
    '<time datetime="2026-10-18">2d</time></header><img alt="Photo"><h1>That ending!! #AvengersDoomsday</h1></article>',
    'instagram',
  );
  apply([DOOMSDAY]);
  const c = cover(hostOf($('#post')));
  assert.equal(c.meta.textContent, 'someuser · 2d');
  assert.equal(c.details.title, 'That ending!! #AvengersDoomsday');
});

test('"Show anyway" clicks never reach the hidden item', () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday'));
  apply([DOOMSDAY]);
  let reached = 0;
  $('#spoiler').addEventListener('click', () => reached++);
  hostOf($('#spoiler'))._sg.button.click();
  assert.equal(reached, 0);
});

test('scheduled rule leaves trailers visible, then covers them once it starts', () => {
  const { SG, scanner, $ } = setup(ytCard('trailer', 'Avengers Doomsday official trailer'));
  const release = NOW + 60 * 60 * 1000;
  const scheduled = { ...DOOMSDAY, startsAt: release };
  scanner.setRules(SG.compileRules([scheduled], NOW));
  assert.ok(!$('#trailer').classList.contains('sg-concealed'));
  scanner.setRules(SG.compileRules([scheduled], release));
  assert.ok($('#trailer').classList.contains('sg-concealed'));
});

// Regression: textContent glued adjacent elements ("12:34" + "Doctor Doom" ->
// "12:34Doctor Doom"), hiding keywords at the start of a block. YouTube's
// newer layout has no whitespace between elements, so this happened for real.
test('keywords right after another element are still matched', () => {
  const { apply, $ } = setup(
    '<yt-lockup-view-model id="glued"><a href="/watch?v=1"><span>12:34</span></a><h3>Doctor Doom final fight</h3></yt-lockup-view-model>' +
    '<yt-lockup-view-model id="glued2"><h3>Ending explained</h3><span>Doctor Doom Fan Club</span></yt-lockup-view-model>',
  );
  apply([DOOMSDAY]);
  assert.ok($('#glued').classList.contains('sg-concealed'));
  assert.ok($('#glued2').classList.contains('sg-concealed'));
});

test('upload time is recognized in long and short forms', () => {
  const cases = [
    ['1.2M views • 3 days ago', '3 days ago'],
    ['1.2M views • 3d ago', '3d ago'],
    ['40K views • 5h ago', '5h ago'],
    ['900 views • 2mo ago', '2mo ago'],
    ['12M views • 1y ago', '1y ago'],
    ['3K views • 2w ago', '2w ago'],
    ['88 views • 45m ago', '45m ago'],
    ['Streamed 2 weeks ago', 'Streamed 2 weeks ago'],
  ];
  for (const [meta, expected] of cases) {
    const { apply, $, hostOf } = setup(lockup('v', 'Avengers Doomsday clip', 'Movie Talk', meta));
    apply([DOOMSDAY]);
    assert.equal(cover(hostOf($('#v'))).meta.textContent, `Movie Talk · ${expected}`, meta);
  }
});

test('view counts are not mistaken for an upload time', () => {
  const { apply, $, hostOf } = setup(lockup('v', 'Avengers Doomsday clip', 'Movie Talk', '1.2M views'));
  apply([DOOMSDAY]);
  assert.equal(cover(hostOf($('#v'))).meta.textContent, 'Movie Talk');
});

const HIDE = { ...DOOMSDAY, id: 'h', name: 'Doomsday (remove)', mode: 'hide' };

test('"Remove from page" rules take matching cards out of the page entirely', () => {
  const { w, apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday leak') + ytCard('safe', 'Cooking pasta'));
  apply([HIDE]);
  assert.ok($('#spoiler').classList.contains('sg-removed'));
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
  assert.equal(hostOf($('#spoiler')), null, 'no cover, so no reveal button');
  assert.ok(!$('#safe').classList.contains('sg-removed'));
  assert.ok($('#spoiler').hasAttribute('data-sg-checked'));
  // The stylesheet takes it out of the layout.
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/content/content.css'), 'utf8');
  assert.match(css, /\.sg-removed\s*\{\s*display:\s*none !important;/);
  void w;
});

test('removed cards come back when the rule is turned off or switched to cover', () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday leak'));
  apply([HIDE]);
  apply([{ ...HIDE, mode: 'cover' }]);
  assert.ok(!$('#spoiler').classList.contains('sg-removed'));
  assert.ok($('#spoiler').classList.contains('sg-concealed'));
  assert.ok(hostOf($('#spoiler')));
  apply([{ ...HIDE, enabled: false }]);
  assert.ok(!$('#spoiler').classList.contains('sg-removed'));
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
});

test('when a cover rule and a remove rule both match, the item is removed', () => {
  const { apply, $, hostOf } = setup(ytCard('both', 'Doctor Doom in GTA 6'));
  apply([GTA, { ...HIDE, keywords: ['Doctor Doom'] }]);
  assert.ok($('#both').classList.contains('sg-removed'));
  assert.equal(hostOf($('#both')), null);
});

test('a video revealed with "Show video" is removed once its rule is set to remove', () => {
  const { apply, $, hostOf } = setup(ytCard('spoiler', 'Avengers Doomsday ending'));
  apply([DOOMSDAY]);
  const host = hostOf($('#spoiler'));
  host._sg.button.click(); host._sg.button.click(); host._sg.button.click();
  assert.ok(!$('#spoiler').classList.contains('sg-concealed'));
  apply([{ ...DOOMSDAY, mode: 'hide' }]);
  assert.ok($('#spoiler').classList.contains('sg-removed'));
});

test('cards added later are removed too (infinite scroll)', async () => {
  const { w, apply, $ } = setup('<div id="feed"></div>');
  apply([HIDE]);
  const box = w.document.createElement('div');
  box.innerHTML = ytCard('late', 'Avengers Doomsday set photos') + ytCard('late-safe', 'Lo-fi beats');
  $('#feed').append(box);
  await flush();
  assert.ok($('#late').classList.contains('sg-removed'));
  assert.ok(!$('#late-safe').classList.contains('sg-removed'));
});

// YouTube comments: a thread holds the top comment and a replies section,
// each comment its own element.
const comment = (id, author, time, text) =>
  `<ytd-comment-view-model id="${id}"><div id="header-author">` +
  `<a id="author-text" href="/@${author}"><span>@${author}</span></a>` +
  `<a id="published-time-text" href="/watch?v=x&lc=${id}">${time}</a></div>` +
  `<div id="content-text"><span>${text}</span></div>` +
  `<div id="toolbar"><span id="vote-count-middle">12</span></div></ytd-comment-view-model>`;

const thread = (id, top, replies = []) =>
  `<ytd-comment-thread-renderer id="${id}">${top}` +
  `<ytd-comment-replies-renderer><div id="contents">${replies.join('')}</div></ytd-comment-replies-renderer>` +
  `</ytd-comment-thread-renderer>`;

test('comments: a spoiler comment is covered on its own; others stay readable', () => {
  const { apply, $, hostOf } = setup(
    '<ytd-comments><div id="contents">' +
      thread('t1', comment('c1', 'fan1', '3 days ago', 'Cannot believe Doctor Doom dies at the end'), [
        comment('r1', 'fan2', '2 days ago', 'right?? no way'),
        comment('r2', 'fan3', '1 day ago (edited)', 'Avengers Doomsday was wild'),
      ]) +
      thread('t2', comment('c2', 'fan4', '5 hours ago', 'Great video, thanks!')) +
    '</div></ytd-comments>',
  );
  apply([DOOMSDAY]);
  assert.ok($('#c1').classList.contains('sg-concealed'));
  assert.ok($('#r2').classList.contains('sg-concealed'));
  assert.ok(!$('#r1').classList.contains('sg-concealed'), 'an innocent reply stays visible');
  assert.ok(!$('#c2').classList.contains('sg-concealed'));
  assert.ok(!$('#t1').classList.contains('sg-concealed'), 'the thread itself is not covered');
  for (const id of ['c1', 'r1', 'r2', 'c2']) assert.ok($('#' + id).hasAttribute('data-sg-checked'), id);
  assert.equal($('#t1').querySelectorAll('.sg-overlay-host').length, 2);
  void hostOf;
});

test('comments: compact cover with author and time, single "Show anyway" step', () => {
  const { apply, $, hostOf } = setup(thread('t1', comment('c1', 'fan1', '3 days ago (edited)', 'Doctor Doom dies')));
  apply([DOOMSDAY]);
  const c = hostOf($('#c1'))._sg;
  assert.ok(c.box.classList.contains('compact'));
  assert.equal(c.meta.textContent, '@fan1 · 3 days ago');
  assert.equal(c.button.textContent, 'Show anyway');
  c.button.click();
  assert.equal(c.button.textContent, 'Click again to show');
  c.button.click();
  assert.ok(!$('#c1').classList.contains('sg-concealed'));
});

test('comments: video covers are not compact', () => {
  const { apply, $, hostOf } = setup(ytCard('v', 'Avengers Doomsday trailer'));
  apply([DOOMSDAY]);
  assert.ok(!hostOf($('#v'))._sg.box.classList.contains('compact'));
});

test('comments: an author whose name contains a keyword is left off the cover', () => {
  const { apply, $, hostOf } = setup(thread('t1', comment('c1', 'DoctorDoom', '1 day ago', 'Doctor Doom wins')));
  apply([{ ...DOOMSDAY, keywords: ['Doctor Doom', 'DoctorDoom'] }]);
  assert.equal(hostOf($('#c1'))._sg.meta.textContent, '1 day ago');
});

test('comments: "Remove from page" rules remove matching comments', () => {
  const { apply, $ } = setup(thread('t1', comment('c1', 'fan1', '3 days ago', 'Doctor Doom dies'), [comment('r1', 'fan2', '2 days ago', 'nice')]));
  apply([{ ...DOOMSDAY, mode: 'hide' }]);
  assert.ok($('#c1').classList.contains('sg-removed'));
  assert.ok(!$('#r1').classList.contains('sg-removed'));
});

test('comments: ones that load while scrolling, and expanded replies, are checked', async () => {
  const { w, apply, $ } = setup('<ytd-comments><div id="contents"></div></ytd-comments>');
  apply([DOOMSDAY]);
  $('#contents').insertAdjacentHTML('beforeend', thread('t9', comment('c9', 'late', '4 days ago', 'the ending of Avengers Doomsday!!'), []));
  await flush();
  assert.ok($('#c9').classList.contains('sg-concealed'));
  // Clicking "View replies" inserts replies into the existing thread.
  $('#t9 ytd-comment-replies-renderer #contents').insertAdjacentHTML('beforeend',
    comment('r9', 'r', '3 days ago', 'Doctor Doom though') + comment('r10', 'r2', '3 days ago', 'lol'));
  await flush();
  assert.ok($('#r9').classList.contains('sg-concealed'));
  assert.ok(!$('#r10').classList.contains('sg-concealed'));
  assert.ok($('#r10').hasAttribute('data-sg-checked'));
  void w;
});

test('comments: a like-count change does not re-cover a comment you revealed', async () => {
  const { apply, $, hostOf } = setup(thread('t1', comment('c1', 'fan1', '3 days ago', 'Doctor Doom dies')));
  apply([DOOMSDAY]);
  const c = hostOf($('#c1'))._sg;
  c.button.click(); c.button.click();
  $('#c1 #vote-count-middle').textContent = '13';
  await flush();
  assert.ok(!$('#c1').classList.contains('sg-concealed'));
});

test('comments: a reused comment element showing a different comment is re-checked', async () => {
  const { apply, $, hostOf } = setup(thread('t1', comment('c1', 'fan1', '3 days ago', 'Doctor Doom dies')));
  apply([DOOMSDAY]);
  const c = hostOf($('#c1'))._sg;
  c.button.click(); c.button.click();
  assert.ok(!$('#c1').classList.contains('sg-concealed'));
  // Same element, now a different comment (new lc= id) that is also a spoiler.
  $('#c1 #published-time-text').setAttribute('href', '/watch?v=x&lc=other');
  $('#c1 #content-text span').textContent = 'Avengers Doomsday post-credits explained';
  await flush();
  assert.ok($('#c1').classList.contains('sg-concealed'));
});
