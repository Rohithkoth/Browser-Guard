(function (root) {
  const SG = (root.SpoilerGuard = root.SpoilerGuard || {});

  // Google search suggestions (the dropdown under the search box, on the home
  // page and on results pages). Two rules:
  //   1. If what you've typed matches a rule, the whole dropdown is hidden: any
  //      suggestion that continues "avengers doomsday" could give it away.
  //   2. Otherwise, individual suggestions that match a rule are removed.
  // Suggestions are always removed, never covered: a covered suggestion would
  // still be a clickable hint.

  const BOX = 'form[action="/search"] textarea[name="q"], form[action="/search"] input[name="q"]';
  const LIST_CLASS = 'sg-suggest-list';     // marks the box's own suggestion list
  const BLOCKED_CLASS = 'sg-suggest-blocked'; // on <html> while the typed text matches a rule

  // Suggestion rows. The dropdown is a role="listbox" inside the search form;
  // each row is an <li> holding a role="option". The search box's
  // aria-controls also points at the list, which covers a list rendered
  // outside the form.
  const CARD_SELECTORS = [
    `form[action="/search"] [role="listbox"] > li`,
    `form[action="/search"] [role="listbox"] [role="option"]`,
    `.${LIST_CLASS} > li`,
    `.${LIST_CLASS} [role="option"]`,
  ];

  let compiled = [];

  function searchBoxes() {
    return root.document ? root.document.querySelectorAll(BOX) : [];
  }

  function evaluateQuery() {
    const doc = root.document;
    if (!doc || !doc.documentElement) return;
    let blocked = false;
    for (const box of searchBoxes()) {
      const listId = box.getAttribute('aria-controls');
      const list = listId && doc.getElementById(listId);
      if (list) list.classList.add(LIST_CLASS);
      if (compiled.length && SG.matchText(box.value, compiled).length) blocked = true;
    }
    doc.documentElement.classList.toggle(BLOCKED_CLASS, blocked);
  }

  function isSearchBox(target) {
    return target && target.matches && target.matches(BOX);
  }

  // The check runs on every keystroke, before Google has fetched suggestions
  // for it, so a matching query never shows its dropdown even briefly.
  // focusin covers a results page whose box is already filled in.
  if (root.document) {
    for (const type of ['input', 'focusin', 'keyup', 'compositionend', 'paste', 'cut']) {
      root.document.addEventListener(type, (e) => { if (isSearchBox(e.target)) evaluateQuery(); }, true);
    }
    root.document.addEventListener('DOMContentLoaded', evaluateQuery);
  }

  SG.platforms = SG.platforms || {};
  SG.platforms.google = {
    name: 'google',
    matchesHost: (host) => host === 'www.google.com' || host === 'google.com',
    cardSelector: CARD_SELECTORS.join(', '),
    removeMatches: true,
    onRules(rules) {
      compiled = rules;
      evaluateQuery();
    },
    BLOCKED_CLASS,
    LIST_CLASS,
  };
})(globalThis);
