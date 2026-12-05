/* Hub logic: reads content/manifest.json and renders every section from it.
   Study aids only: streaks, XP and quizzes are kept on this device (localStorage). */
(function () {
  'use strict';
  var HubIcons = window.HubIcons;

  var KEY = 'muraja-dakika-v1';
  var DEFAULTS = {
    pts: 0, xp: 0, streak: 0, last: '', ans: {}, saved: {}, rev: {}, done: {},
    qz: {}, qx: {}, ch: null, lastRoute: ''
  };
  // XP per action. Each one is given once per item.
  var XP = { card: 5, reel: 10, diagram: 5, quiz: 10, wrong: 3, challenge: 20, lesson: 10 };
  var LEVELS = [
    { min: 0, name: 'متدرب' },
    { min: 100, name: 'مراجع' },
    { min: 300, name: 'مراجع أول' }
  ];

  var S = loadState();
  var M = null;          // manifest
  var CARDS = {};        // standard card json by item id
  var ITEMS = {};        // item by id
  var BACK = {};         // reverse links: id -> [ids pointing at it]
  var STAGES = {};
  var GLOSS = null;      // parsed glossary
  var QZ = {};           // 3-question study quizzes by card id
  var QBANK = [];        // flat list of quiz questions, used for the daily challenge
  var view = document.getElementById('view');
  var tabs = document.getElementById('tabs');
  var deckIndex = 0;
  var deckIds = [];
  var observer = null;

  function loadState() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { s = {}; }
    if (!s || typeof s !== 'object') s = {};
    if ((s.xp === undefined || s.xp === null) && s.pts) s.xp = s.pts;
    for (var k in DEFAULTS) {
      if (s[k] === undefined || s[k] === null) s[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
    }
    return s;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage may be blocked */ }
  }

  // ---------- days and streak ----------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function dayNum(key) {
    var p = key.split('-');
    return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
  }
  function touchDay() {
    var today = dayKey();
    if (S.last === today) return;
    var y = dayKey(new Date(Date.now() - 86400000));
    S.streak = (S.last === y) ? S.streak + 1 : 1;
    S.last = today;
    save();
  }
  // The streak only counts if the member was here today or yesterday.
  function currentStreak() {
    if (!S.last) return 0;
    var y = dayKey(new Date(Date.now() - 86400000));
    return (S.last === dayKey() || S.last === y) ? S.streak : 0;
  }

  // ---------- XP and levels ----------
  function levelOf(xp) {
    var cur = LEVELS[0], next = null;
    for (var i = 0; i < LEVELS.length; i++) {
      if (xp >= LEVELS[i].min) cur = LEVELS[i];
      else { next = LEVELS[i]; break; }
    }
    return { name: cur.name, min: cur.min, next: next };
  }
  function addXp(n) {
    S.xp = (S.xp || 0) + n;
    touchDay();
    save();
    updateHud();
    pop((n >= 0 ? '+' : '') + n + ' نقطة');
  }
  function markDone(id) {
    if (S.done[id]) return;
    S.done[id] = true;
    var it = ITEMS[id];
    var type = it && it.type;
    var gain = type === 'reel' ? XP.reel : type === 'diagram' ? XP.diagram : type === 'card' ? XP.card : type === 'lesson' ? XP.lesson : 0;
    S.xp = (S.xp || 0) + gain;
    touchDay();
    save();
    updateHud();
    if (gain) pop('+' + gain + ' نقطة');
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  // ---------- lesson drawings: inline SVG from lesson JSON, tag/attr whitelist, no innerHTML ----------
  var FIG_TAGS = { svg: 1, g: 1, rect: 1, text: 1, tspan: 1, line: 1, path: 1, circle: 1, polygon: 1 };
  var FIG_ATTRS = { viewBox: 1, x: 1, y: 1, width: 1, height: 1, rx: 1, ry: 1, cx: 1, cy: 1, r: 1, x1: 1, y1: 1, x2: 1, y2: 1, d: 1, points: 1, 'class': 1, 'text-anchor': 1, role: 1, 'aria-hidden': 1, 'aria-label': 1, xmlns: 1, preserveAspectRatio: 1 };
  function cleanSvg(node) {
    Array.prototype.slice.call(node.childNodes).forEach(function (c) {
      if (c.nodeType === 3) return;
      if (c.nodeType !== 1 || !FIG_TAGS[c.localName]) { node.removeChild(c); return; }
      Array.prototype.slice.call(c.attributes).forEach(function (a) {
        if (!FIG_ATTRS[a.name]) c.removeAttribute(a.name);
      });
      cleanSvg(c);
    });
  }
  function lessonFigure(f) {
    if (!f || typeof f.svg !== 'string') return null;
    var doc = new DOMParser().parseFromString(f.svg, 'image/svg+xml');
    if (doc.getElementsByTagName('parsererror').length) return null;
    var root = doc.documentElement;
    if (!root || root.localName !== 'svg') return null;
    cleanSvg(root);
    var svg = document.importNode(root, true);
    svg.setAttribute('role', 'img');
    if (f.label) svg.setAttribute('aria-label', f.label);
    var box = el('div', 'fig lesson-fig');
    box.appendChild(svg);
    return box;
  }
  function iconHead(tag, icon, text, cls) {
    var e = el(tag, cls || '');
    if (icon) HubIcons.put(e, icon);
    e.appendChild(document.createTextNode(icon ? ' ' + text : text));
    return e;
  }
  function clear() { view.textContent = ''; stopObserver(); }

  // ---------- trust badge, official source line, last-updated date ----------
  var OFFICIAL_URL = 'https://fra.gov.eg/wp-content/uploads/2025/10/3725-2025.pdf';
  function hasFlag(list) {
    return list.some(function (x) { return x && (x.indexOf('غير') >= 0 || x.indexOf('تحقق') >= 0); });
  }
  function trustBlock(o) {
    var wrap = el('div', 'trust');
    var row = el('div', 'trust-row');
    var badge = el('span', 'mk ' + (o.flagged ? 'mk-flag' : (o.explain ? 'mk-info' : 'mk-ok')));
    var label = o.flagged ? 'فيه بنود لسه بنتحقق منها' + (o.count ? ' (' + o.count + ')' : '')
      : (o.explain ? 'شرح عام، مش نص المعيار' : 'اتراجع على المصدر');
    HubIcons.put(badge, o.flagged ? 'triangle-alert' : (o.explain ? 'lightbulb' : 'circle-check'));
    badge.appendChild(document.createTextNode(' ' + label));
    row.appendChild(badge);
    if (o.updated) row.appendChild(el('span', 'small muted trust-date', 'آخر تحديث: ' + o.updated));
    wrap.appendChild(row);
    var src = el('p', 'small trust-src');
    src.appendChild(document.createTextNode('المصدر الرسمي: '));
    if (o.url) {
      var a = el('a', '', o.label);
      a.href = o.url; a.target = '_blank'; a.rel = 'noopener';
      src.appendChild(a);
    } else {
      src.appendChild(document.createTextNode(o.label));
    }
    wrap.appendChild(src);
    return wrap;
  }
  function lessonTrust(d) {
    var unv = (d.unverified || []).length;
    var flagged = unv > 0 || hasFlag([d.official_status, d.objective_status].concat((d.requirements || []).map(function (r) { return r.s; })));
    var fund = d.kind === 'fundamentals';
    return trustBlock({
      flagged: flagged, count: unv, explain: fund, updated: d.updated,
      url: fund ? '' : OFFICIAL_URL,
      label: fund ? 'شرح عام في أساسيات المحاسبة، مش نص رسمي' : 'قرار 3725 لسنة 2025 (الهيئة العامة للرقابة المالية)'
    });
  }
  function cardTrust(c) {
    var unv = (c.unverified || []).length;
    return trustBlock({
      flagged: unv > 0 || hasFlag([c.title_ar_status, c.objective_status]), count: unv, updated: c.updated,
      url: c.source || OFFICIAL_URL, label: 'قرار 3725 لسنة 2025 (الهيئة العامة للرقابة المالية)'
    });
  }
  // ---------- suggest an edit (GitHub issue form) and a plain note fallback ----------
  var REPO_URL = 'https://github.com/mbakr7375-blip/muraja-fi-dakika';
  function editBar(id, title) {
    var bar = el('div', 'edit-bar');
    var url = REPO_URL + '/issues/new?template=lesson-fix.yml&title=' +
      encodeURIComponent('[' + id + '] اقتراح تعديل') + '&lesson_id=' + encodeURIComponent(id);
    var a = el('a', 'btn edit-btn');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.appendChild(HubIcons.svg('file-pen-line', 'ic'));
    a.appendChild(document.createTextNode(' اقترح تعديل'));
    var n = el('button', 'btn note-btn');
    n.type = 'button';
    n.appendChild(HubIcons.svg('lightbulb', 'ic'));
    n.appendChild(document.createTextNode(' ابعت ملاحظة'));
    n.addEventListener('click', function () {
      var txt = window.prompt('اكتب ملاحظتك على "' + title + '"', '');
      if (!txt || !txt.trim()) return;
      var full = 'ملاحظة على ' + id + ' (' + title + '):\n' + txt.trim();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(full).then(function () { pop('اتنسخت الملاحظة، ابعتها لمصطفى'); },
          function () { pop('اتسجلت الملاحظة'); });
      } else {
        pop('اتسجلت الملاحظة');
      }
    });
    bar.appendChild(a);
    bar.appendChild(n);
    bar.appendChild(el('p', 'small muted', 'شفت حاجة غلط أو ناقصة؟ قولنا وهنراجعها.'));
    return bar;
  }

  function fetchText(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
  }

  // ---------- celebration (no sound) ----------
  function reduceMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function celebrate() {
    if (reduceMotion()) return;
    var layer = el('div', 'fx');
    layer.setAttribute('aria-hidden', 'true');
    var colors = ['#0f6b5c', '#e3a008', '#2d5b86', '#c2410c', '#7c3aed', '#db2777'];
    for (var i = 0; i < 36; i++) {
      var p = el('i', 'fx-p');
      p.style.left = Math.round(Math.random() * 100) + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = (Math.random() * 0.3).toFixed(2) + 's';
      p.style.animationDuration = (1.2 + Math.random() * 0.9).toFixed(2) + 's';
      layer.appendChild(p);
    }
    document.body.appendChild(layer);
    setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 2600);
  }
  function pop(text) {
    var p = el('div', 'pop', text);
    p.setAttribute('aria-hidden', 'true');
    document.body.appendChild(p);
    setTimeout(function () { if (p.parentNode) p.parentNode.removeChild(p); }, 1500);
  }

  // ---------- HUD (streak, XP, level) ----------
  function updateHud() {
    var hud = document.getElementById('hud');
    if (!hud) return;
    var st = currentStreak();
    var lv = levelOf(S.xp || 0);
    hud.textContent = '';
    hud.appendChild(el('span', 'hud-i', st ? '🔥 ' + st + (st === 1 ? ' يوم متتالي' : ' أيام متتالية') : '🔥 ابدأ السلسلة النهارده'));
    hud.appendChild(el('span', 'hud-i', '⭐ ' + (S.xp || 0) + ' XP'));
    hud.appendChild(el('span', 'hud-i hud-lv', lv.name));
  }

  // ---------- data ----------
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
  }
  function currentTheme() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  // ---------- AR | EN toggle: shows the English term beside the Arabic one ----------
  function paintLang(on) {
    document.documentElement.classList.toggle('show-en', on);
    var btn = document.getElementById('lang');
    if (!btn) return;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? 'إخفاء الإنجليزي' : 'إظهار الإنجليزي بجانب العربي');
    btn.classList.toggle('on', on);
  }
  function bindLang() {
    var btn = document.getElementById('lang');
    if (!btn) return;
    var on = false;
    try { on = localStorage.getItem('muraja-en') === '1'; } catch (e) { on = false; }
    paintLang(on);
    btn.addEventListener('click', function () {
      on = !document.documentElement.classList.contains('show-en');
      paintLang(on);
      try { localStorage.setItem('muraja-en', on ? '1' : '0'); } catch (e) { /* private mode: keep it for this visit */ }
    });
  }
  function enLine(tag, cls, text) {
    if (!text) return null;
    return el(tag, 'en-term ' + (cls || ''), text);
  }
  function bindTheme() {
    var btn = document.getElementById('theme');
    if (!btn) return;
    var saved = null;
    try { saved = localStorage.getItem('muraja-theme'); } catch (e) { saved = null; }
    applyTheme(saved);
    function paint() {
      btn.textContent = '';
      var dark = currentTheme() === 'dark';
      btn.appendChild(HubIcons.svg(dark ? 'sun' : 'moon', 'ico'));
      btn.setAttribute('aria-label', dark ? 'الوضع الفاتح' : 'الوضع الليلي');
      btn.title = dark ? 'الوضع الفاتح' : 'الوضع الليلي';
    }
    btn.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem('muraja-theme', next); } catch (e) { /* private mode */ }
      paint();
    });
    paint();
  }

  function init() {
    bindTheme();
    bindLang();
    setupNet();
    registerSW();
    var quizzesP = fetchText('content/quizzes.json').then(function (t) {
      return JSON.parse(t);
    }).catch(function () { return { cards: {} }; });

    fetchText('content/manifest.json').then(function (t) {
      M = JSON.parse(t);
      M.items.forEach(function (it) { ITEMS[it.id] = it; });
      M.stages.forEach(function (st) { STAGES[st.id] = st; });
      M.items.forEach(function (it) {
        (it.links || []).forEach(function (t2) {
          (BACK[t2] = BACK[t2] || []).push(it.id);
        });
      });
      M.stages.forEach(function (st) {
        (st.links || []).forEach(function (t2) {
          (BACK[t2] = BACK[t2] || []).push(st.id);
        });
      });
      var jobs = M.items.filter(function (it) { return it.type === 'card'; }).map(function (it) {
        return fetchText(it.file).then(function (t2) {
          CARDS[it.id] = JSON.parse(t2);
        }).catch(function () { CARDS[it.id] = null; });
      });
      return Promise.all(jobs);
    }).then(function () {
      return quizzesP;
    }).then(function (qdata) {
      QZ = (qdata && qdata.cards) || {};
      Object.keys(QZ).forEach(function (cid) {
        (QZ[cid] || []).forEach(function (q) { QBANK.push({ cardId: cid, q: q }); });
      });
      buildTabs();
      updateHud();
      window.addEventListener('hashchange', route);
      route();
    }).catch(function () {
      view.appendChild(el('div', 'empty', 'ما قدرناش نحمّل المحتوى. حاول تفتح الصفحة تاني بعد شوية.'));
    });
  }

  function buildTabs() {
    tabs.textContent = '';
    M.sections.forEach(function (sec) {
      if (sec.tab === false) return;
      var b = el('button', 'tab');
      b.type = 'button';
      b.dataset.route = sec.route;
      b.dataset.sec = sec.id;
      b.appendChild(HubIcons.put(el('span', 'ic'), sec.icon));
      b.appendChild(el('span', 'lb', sec.label));
      b.addEventListener('click', function () { location.hash = sec.route; });
      tabs.appendChild(b);
    });
  }

  function route() {
    var parts = location.hash.replace(/^#\/?/, '').split('/');
    var sec = parts[0] || 'road';
    var tabSec = ['cards', 'reels', 'dg', 'gloss', 'lib'].indexOf(sec) >= 0 ? 'lib' : sec;
    var arg = parts.slice(1).join('/');
    var t = document.querySelectorAll('.tab');
    for (var i = 0; i < t.length; i++) {
      t[i].setAttribute('aria-current', t[i].dataset.sec === tabSec ? 'page' : 'false');
      if (t[i].dataset.sec === tabSec) t[i].scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
    window.scrollTo(0, 0);
    clear();
    if (!M) return;
    if (sec === 'lessons') return renderLessons(arg);
    if (sec === 'lib') return renderLib();
    if (sec === 'real') return renderReal();
    if (sec === 'cards') return renderDeck(arg);
    if (sec === 'reels') return renderReels(arg);
    if (sec === 'dg') return renderDiagrams(arg);
    if (sec === 'gloss') return renderGlossary();
    if (sec === 'prog') return renderProgress();
    return renderRoad();
  }

  // ---------- links ----------
  function routeFor(id) {
    if (STAGES[id]) return '#/road';
    var it = ITEMS[id];
    if (!it) return '#/road';
    if (it.type === 'card' || it.type === 'quiz') return '#/cards/' + id;
    if (it.type === 'reel') return '#/reels/' + id;
    if (it.type === 'diagram') return '#/dg/' + id;
    if (it.type === 'lesson') return '#/lessons/' + id;
    return '#/road';
  }
  function titleFor(id) {
    if (STAGES[id]) return 'محطة ' + STAGES[id].n + ': ' + STAGES[id].title;
    var it = ITEMS[id];
    if (!it) return id;
    return shortTitle(it);
  }
  function shortTitle(it) {
    if (it.type === 'card') {
      var c = CARDS[it.id];
      var t = it.title || (c && (c.title_ar || c.title_en)) || '';
      return it.standard + (t ? ' · ' + t : '');
    }
    if (it.type === 'quiz') return it.quiz.std;
    if (it.type === 'lesson') return it.standard + ' · ' + it.title;
    return it.title;
  }
  function linkChip(id, cls) {
    var b = el('button', 'chip ' + (cls || ''));
    b.type = 'button';
    b.textContent = titleFor(id);
    b.addEventListener('click', function () { location.hash = routeFor(id); });
    return b;
  }
  function relatedBox(it) {
    var ids = [];
    (it.links || []).forEach(function (x) { if (ids.indexOf(x) < 0) ids.push(x); });
    (BACK[it.id] || []).forEach(function (x) { if (ids.indexOf(x) < 0) ids.push(x); });
    if (!ids.length) return null;
    var box = el('div', 'linkhead', 'مرتبط بـ');
    var row = el('div', 'chips');
    ids.forEach(function (x) { row.appendChild(linkChip(x)); });
    var wrap = el('div');
    wrap.appendChild(box);
    wrap.appendChild(row);
    return wrap;
  }

  // ---------- one question (used by the 3-question quiz and the daily challenge) ----------
  // q: { q, o: [options], a: index of right option, why }
  // prev: index picked before (or null). onPick(index, ok) runs once, on the first pick.
  function buildQuestion(q, prev, onPick) {
    var picked = (prev === undefined || prev === null) ? null : prev;
    var wrap = el('div', 'qz-q');
    wrap.appendChild(el('p', 'qz-text', q.q));
    var opts = el('div', 'opts');
    var fb = el('div', 'fb');
    fb.hidden = true;
    var bs = [];

    function reveal() {
      bs.forEach(function (b, i) {
        b.disabled = true;
        if (i === q.a) b.classList.add('right');
        if (i === picked && i !== q.a) b.classList.add('wrong');
      });
      var ok = picked === q.a;
      fb.hidden = false;
      fb.className = 'fb ' + (ok ? 'ok' : 'no');
      fb.textContent = ok ? 'صح. ' + q.why : 'لأ. الإجابة الصح: ' + q.o[q.a] + '. ' + q.why;
    }

    q.o.forEach(function (label, i) {
      var b = el('button', 'opt', label);
      b.type = 'button';
      bs.push(b);
      b.addEventListener('click', function () {
        if (picked !== null) return;
        picked = i;
        reveal();
        var ok = i === q.a;
        if (ok) celebrate();
        if (onPick) onPick(i, ok);
      });
      opts.appendChild(b);
    });
    wrap.appendChild(opts);
    wrap.appendChild(fb);
    if (picked !== null) reveal();
    return wrap;
  }

  // The 3-question study quiz shown under a card.
  function cardQuiz(cardId) {
    var qs = QZ[cardId];
    if (!qs || !qs.length) return null;
    var st = S.qz[cardId] || (S.qz[cardId] = {});
    var wrap = el('section', 'qz');
    wrap.appendChild(el('span', 'qz-tag', '🎯 كويز سريع: 3 أسئلة'));
    wrap.appendChild(el('p', 'small muted', 'أداة مذاكرة بس، مبنية على الكارت ده نفسه. مش امتحان رسمي.'));
    var sum = el('div', 'qz-sum');
    sum.hidden = true;

    function summarize() {
      var n = 0, right = 0;
      qs.forEach(function (q, i) {
        if (st[i] !== undefined && st[i] !== null) {
          n++;
          if (st[i] === q.a) right++;
        }
      });
      if (n < qs.length) { sum.hidden = true; return; }
      sum.hidden = false;
      sum.textContent = '';
      sum.appendChild(el('b', '', 'جاوبت ' + right + ' من ' + qs.length + ' صح.'));
      sum.appendChild(el('p', 'small', right === qs.length
        ? 'ممتاز، الكارت ده ماشي معاك.'
        : 'ارجع للكارت وجرب الكويز تاني.'));
      var again = el('button', 'btn', 'أعد الكويز');
      again.type = 'button';
      again.addEventListener('click', function () {
        delete S.qz[cardId];
        save();
        var fresh = cardQuiz(cardId);
        if (fresh && wrap.parentNode) wrap.parentNode.replaceChild(fresh, wrap);
      });
      sum.appendChild(again);
    }

    qs.forEach(function (q, i) {
      var key = cardId + '#' + i;
      wrap.appendChild(buildQuestion(q, st[i], function (idx, ok) {
        st[i] = idx;
        if (!S.qx[key]) {
          S.qx[key] = 1;
          addXp(ok ? XP.quiz : XP.wrong);
        } else {
          save();
        }
        summarize();
      }));
    });
    wrap.appendChild(sum);
    summarize();
    return wrap;
  }

  // Daily challenge: one question per day, the same for everyone on that day.
  function challengeBox() {
    if (!QBANK.length) return null;
    var today = dayKey();
    var pick = QBANK[dayNum(today) % QBANK.length];
    var box = el('section', 'box challenge');
    box.appendChild(el('span', 'qz-tag', '🎯 تحدي اليوم'));
    var done = S.ch && S.ch.d === today;
    box.appendChild(el('p', 'small muted',
      'سؤال من ' + (ITEMS[pick.cardId] ? ITEMS[pick.cardId].standard : 'المعايير') +
      '. الصح بيديك ' + XP.challenge + ' نقطة زيادة.'));
    box.appendChild(buildQuestion(pick.q, done ? S.ch.i : null, function (idx, ok) {
      S.ch = { d: today, i: idx, ok: ok };
      if (ok) addXp(XP.challenge);
      else { save(); updateHud(); }
    }));
    if (done) box.appendChild(el('p', 'small muted', 'جاوبت تحدي النهارده. ارجع بكرة لسؤال جديد.'));
    return box;
  }

  // One entry point: continue the last place, else the next unread lesson.
  function startPlan() {
    if (S.lastRoute && S.lastRoute !== '#/road') {
      return { fresh: false, href: S.lastRoute, label: 'كمّل من آخر مكان وقفت فيه', hint: 'هترجع لنفس الصفحة اللي كنت فيها.' };
    }
    var next = null;
    M.stages.forEach(function (st, i) {
      if (next || !stageUnlocked(i)) return;
      stageLessons(st).forEach(function (it) { if (!next && !S.done[it.id]) next = it; });
    });
    var fresh = Object.keys(S.done).length === 0;
    if (next) {
      return { fresh: fresh, href: '#/lessons/' + next.id, label: fresh ? 'ابدأ أول درس' : 'كمّل الدرس الجاي', hint: next.standard + ' · ' + next.title };
    }
    return { fresh: false, href: '#/lessons', label: 'راجع من الأول', hint: 'كل الدروس اتقرت. تقدر ترجع لأي درس أو كارت.' };
  }
  function startCard() {
    var p = startPlan();
    var box = el('section', 'box start');
    box.appendChild(el('h2', 'start-title', p.fresh ? 'ابدأ من هنا' : 'كمّل من هنا'));
    box.appendChild(el('p', 'small muted', p.hint));
    var b = el('button', 'btn primary cont', '▶ ' + p.label);
    b.type = 'button';
    b.addEventListener('click', function () { location.hash = p.href; });
    box.appendChild(b);
    box.appendChild(el('p', 'small muted', 'المسار تحت بيوضح الترتيب كله.'));
    return box;
  }

  // Progress ring with the stage number in the middle.
  function ringFor(pct, label) {
    var NS = 'http://www.w3.org/2000/svg';
    var wrap = el('div', 'ring');
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 56 56');
    svg.setAttribute('aria-hidden', 'true');
    var track = document.createElementNS(NS, 'circle');
    track.setAttribute('cx', '28'); track.setAttribute('cy', '28'); track.setAttribute('r', '23');
    track.setAttribute('class', 'ring-track');
    var arc = document.createElementNS(NS, 'circle');
    arc.setAttribute('cx', '28'); arc.setAttribute('cy', '28'); arc.setAttribute('r', '23');
    arc.setAttribute('class', 'ring-arc');
    var C = 2 * Math.PI * 23;
    arc.setAttribute('stroke-dasharray', C.toFixed(2));
    arc.setAttribute('stroke-dashoffset', (C * (1 - pct / 100)).toFixed(2));
    arc.setAttribute('transform', 'rotate(-90 28 28)');
    svg.appendChild(track);
    svg.appendChild(arc);
    wrap.appendChild(svg);
    wrap.appendChild(el('span', 'ring-num', label));
    return wrap;
  }

  // ---------- roadmap (home) ----------
  var NODE_COLORS = ['gold', 'violet', 'coral', 'sky', 'accent', 'info'];
  var HERO_SVG = '<svg viewBox="0 0 320 120" role="img" aria-label="طريق صاعد لعلامة الوصول"><defs><linearGradient id="hg" x1="0" x2="1"><stop offset="0" stop-color="var(--sky)"/><stop offset="1" stop-color="var(--accent)"/></linearGradient></defs><path d="M0 100 Q80 60 160 84 T320 40 L320 120 L0 120 Z" fill="url(#hg)" opacity=".35"/><path d="M30 110 Q120 70 200 90 T300 58" fill="none" stroke="var(--gold)" stroke-width="6" stroke-linecap="round" stroke-dasharray="2 12"/><circle cx="300" cy="34" r="16" fill="var(--gold)"/><path d="M296 26 v18 M296 26 l12 4 -12 4" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function stageLessons(st) { return lessonItems().filter(function (it) { return it.stage === st.id; }); }
  function stageUnlocked(i) {
    if (i === 0) return true;
    var prev = M.stages[i - 1];
    var les = stageLessons(prev);
    return les.length === 0 || les.every(function (it) { return S.done[it.id]; });
  }
  function stageSeen(st) {
    var seen = 0;
    st.links.forEach(function (id) { if (S.done[id]) seen++; });
    return { seen: seen, pct: st.links.length ? Math.round(seen / st.links.length * 100) : 0 };
  }
  var selStage = null;
  // ---------- learning level filter (طالب / مراجع جديد / مراجع خبرة) ----------
  var LEVELS_AR = ['طالب', 'مراجع جديد', 'مراجع خبرة'];
  var selLevel = 'all';
  try { var sl = localStorage.getItem('muraja-level'); if (sl === 'all' || LEVELS_AR.indexOf(sl) >= 0) selLevel = sl; } catch (e) { selLevel = 'all'; }
  function itemLevel(id) {
    var it = ITEMS[id];
    if (!it) return null;
    if (it.level) return it.level;
    if (it.type === 'card' && it.standard) {
      var les = lessonItems().filter(function (x) { return x.standard === it.standard; })[0];
      return les ? les.level || null : null;
    }
    return null;
  }
  function levelMatch(id) {
    if (selLevel === 'all') return true;
    var lv = itemLevel(id);
    return !lv || lv === selLevel;
  }
  function levelBar() {
    var bar = el('div', 'lvl-bar');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'فلتر المستوى');
    [['all', 'الكل']].concat(LEVELS_AR.map(function (x) { return [x, x]; })).forEach(function (o) {
      var b = el('button', 'lvl-btn' + (selLevel === o[0] ? ' on' : ''), o[1]);
      b.type = 'button';
      b.setAttribute('aria-pressed', selLevel === o[0] ? 'true' : 'false');
      b.addEventListener('click', function () {
        selLevel = o[0];
        try { localStorage.setItem('muraja-level', selLevel); } catch (e) { /* keep for this visit */ }
        Array.prototype.forEach.call(bar.children, function (x) {
          var on = x === b;
          x.classList.toggle('on', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        if (typeof renderRoadDetail === 'function') renderRoadDetail();
      });
      bar.appendChild(b);
    });
    return bar;
  }
  // ---------- latest updates (from content/changelog.json) ----------
  function updatesBox() {
    var box = el('section', 'box updates');
    box.appendChild(iconHead('h3', 'clock', 'آخر التحديثات', ''));
    var list = el('div', 'upd-list');
    box.appendChild(list);
    fetchText('content/changelog.json').then(function (t) {
      var entries = (JSON.parse(t).entries || []);
      if (!entries.length) { list.appendChild(el('p', 'small muted', 'مفيش تحديثات لسه.')); return; }
      var count = 0;
      entries.forEach(function (en) {
        (en.items || []).forEach(function (txt) {
          if (count >= 5) return;
          count++;
          var row = el('div', 'upd-row');
          row.appendChild(el('span', 'small muted upd-date', en.date));
          row.appendChild(el('p', 'small', txt));
          list.appendChild(row);
        });
      });
      if (count >= 5) {
        var more = el('a', 'small upd-more', 'كل التحديثات في CHANGELOG');
        more.href = REPO_URL + '/blob/main/CHANGELOG.md';
        more.target = '_blank'; more.rel = 'noopener';
        box.appendChild(more);
      }
    }).catch(function () { list.appendChild(el('p', 'small muted', 'التحديثات مش متاحة دلوقتي.')); });
    return box;
  }
  function renderRoad() {
    view.appendChild(startCard());
    var ch = challengeBox();
    if (ch) view.appendChild(ch);
    var hero = el('div', 'hero');
    hero.innerHTML = HERO_SVG;
    view.appendChild(hero);
    view.appendChild(el('h2', 'page-title', 'الطريق من أول الشغل للتقرير'));
    view.appendChild(el('p', 'muted', 'ست محطات بالترتيب. المحطة اللي بعدها بتتفتح لما تخلص دروس اللي قبلها. اضغط على أي محطة عشان تشوف تفاصيلها.'));
    view.appendChild(installCard());

    var n = M.stages.length;
    var H = n * 150 + 40;
    var trail = el('div', 'trail');
    trail.style.height = H + 'px';
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'trail-svg');
    svg.setAttribute('viewBox', '0 0 100 ' + H);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    var pts = M.stages.map(function (st, i) { return { x: i % 2 === 0 ? 25 : 75, y: 75 + i * 150 }; });
    var d = 'M ' + pts[0].x + ' ' + pts[0].y;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b2 = pts[i];
      d += ' C ' + a.x + ' ' + (a.y + 75) + ' ' + b2.x + ' ' + (b2.y - 75) + ' ' + b2.x + ' ' + b2.y;
    }
    var base = document.createElementNS(NS, 'path');
    base.setAttribute('d', d);
    base.setAttribute('class', 'trail-base');
    var prog = document.createElementNS(NS, 'path');
    prog.setAttribute('d', d);
    prog.setAttribute('class', 'trail-done');
    svg.appendChild(base);
    svg.appendChild(prog);
    trail.appendChild(svg);

    if (!selStage) {
      var pick = 0;
      for (var k = 0; k < n; k++) {
        if (stageUnlocked(k) && stageSeen(M.stages[k]).pct < 100) { pick = k; break; }
      }
      selStage = M.stages[pick].id;
    }
    M.stages.forEach(function (st, i) {
      var open = stageUnlocked(i);
      var sv = stageSeen(st);
      var pos = pts[i];
      var left = pos.x;
      var node = el('button', 'node c-' + NODE_COLORS[i % NODE_COLORS.length] + (open ? '' : ' locked') + (sv.pct === 100 ? ' done' : '') + (selStage === st.id ? ' sel' : ''));
      node.type = 'button';
      node.style.left = left + '%';
      node.style.top = (pos.y) + 'px';
      node.setAttribute('aria-label', 'محطة ' + st.n + ': ' + st.title + (open ? '' : ' (مقفولة)'));
      node.appendChild(HubIcons.put(el('span', 'node-ic'), open ? (sv.pct === 100 ? 'circle-check-big' : st.icon) : 'lock'));
      node.addEventListener('click', function () { selStage = st.id; renderRoadDetail(); markSel(); });
      trail.appendChild(node);
      var lab = el('div', 'node-label' + (i % 2 === 0 ? ' right' : ' left'));
      lab.style.top = (pos.y - 16) + 'px';
      if (i % 2 === 0) lab.style.left = 'calc(' + left + '% + 46px)';
      else lab.style.right = 'calc(' + (100 - left) + '% + 46px)';
      lab.appendChild(el('b', '', 'محطة ' + st.n));
      lab.appendChild(el('span', 'small', st.title));
      lab.appendChild(el('span', 'small muted', open ? (sv.pct + '%') : 'مقفولة'));
      trail.appendChild(lab);
    });
    view.appendChild(trail);
    var detail = el('div', 'road-detail');
    detail.id = 'roadDetail';
    view.appendChild(levelBar());
    view.appendChild(detail);
    renderRoadDetail();
    view.appendChild(el('p', 'muted small', 'المعايير اللي مش في المحطات دي موجودة في الكروت والمكتبة.'));
    view.appendChild(updatesBox());
    function markSel() {
      var nodes = document.querySelectorAll('.node');
      Array.prototype.forEach.call(nodes, function (x, j) { x.classList.toggle('sel', M.stages[j].id === selStage); });
    }
    function renderRoadDetail() {
      var box = document.getElementById('roadDetail');
      if (!box) return;
      box.textContent = '';
      var i = M.stages.filter(function (s2) { return s2.id === selStage; })[0];
      var idx = M.stages.indexOf(i);
      var sv2 = stageSeen(i);
      var card = el('div', 'rm-stage' + (sv2.pct === 100 ? ' done' : ''));
      card.appendChild(ringFor(sv2.pct, String(i.n)));
      var body = el('div');
      body.appendChild(iconHead('h3', i.icon, i.title));
      body.appendChild(el('p', '', i.desc));
      body.appendChild(el('p', 'out', 'الناتج: ' + i.out));
      if (!stageUnlocked(idx)) {
        body.appendChild(el('p', 'small', 'المحطة دي لسه مقفولة. خلص دروس المحطة اللي قبلها عشان تفتحها.'));
      } else {
        var shown = i.links.filter(levelMatch);
        body.appendChild(el('p', 'prog', 'شفت ' + sv2.seen + ' من ' + i.links.length + ' حاجة هنا (' + sv2.pct + '%)' + (selLevel !== 'all' ? ' · المعروض لمستوى ' + selLevel + ': ' + shown.length : '')));
        var list = el('div', 'list');
        shown.forEach(function (id) { list.appendChild(linkChip(id, ITEMS[id] && ITEMS[id].type === 'card' ? 'std' : '')); });
        if (!shown.length) list.appendChild(el('p', 'small muted', 'مفيش حاجة في المحطة دي لمستوى ده. جرّب مستوى تاني.'));
        body.appendChild(list);
      }
      card.appendChild(body);
      box.appendChild(card);
    }
  }

  // ---------- spaced review (SM-2, on this device) ----------
  function sm2(rec, q) {
    rec = rec || { ef: 2.5, n: 0, i: 0, due: 0 };
    if (q < 3) { rec.n = 0; rec.i = 1; }
    else {
      rec.n += 1;
      rec.i = rec.n === 1 ? 1 : rec.n === 2 ? 6 : Math.round(rec.i * rec.ef);
      rec.ef = Math.max(1.3, rec.ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
    }
    rec.due = dayNum(dayKey(new Date())) + rec.i;
    return rec;
  }
  function dueCount() {
    var today = dayNum(dayKey(new Date()));
    return Object.keys(S.rev || {}).filter(function (id) { return S.rev[id] && S.rev[id].due <= today; }).length;
  }
  function gradeRow(id) {
    var g = el('div', 'grade');
    g.appendChild(el('p', 'small muted', 'كنت فاكره قد إيه؟'));
    var row = el('div', 'grade-row');
    var opts = [['ما فكرتش', 0, 'x'], ['صعب', 3, 'circle-help'], ['كويس', 4, 'check'], ['سهل', 5, 'sparkles']];
    var note = el('p', 'small muted grade-note', '');
    opts.forEach(function (o) {
      var b = el('button', 'grade-btn g' + o[1]);
      b.type = 'button';
      b.appendChild(HubIcons.svg(o[2], 'ico'));
      b.appendChild(el('span', '', o[0]));
      b.addEventListener('click', function () {
        S.rev = S.rev || {};
        S.rev[id] = sm2(S.rev[id], o[1]);
        save();
        note.textContent = 'المراجعة الجاية بعد ' + S.rev[id].i + ' يوم.';
        Array.prototype.forEach.call(row.children, function (x) { x.disabled = true; });
        updateHud();
      });
      row.appendChild(b);
    });
    g.appendChild(row);
    g.appendChild(note);
    return g;
  }
  function renderLib() {
    view.appendChild(iconHead('h2', '🃏', 'المكتبة', 'page-title'));
    view.appendChild(el('p', 'muted', 'كل المواد في مكان واحد. الكروت بتتعرض بالتكرار المتباعد: اللي تفكره بسهولة بيتأجل، واللي تنساه بيرجع بدري.'));
    var due = dueCount();
    var dueBox = el('div', 'box due-box');
    dueBox.appendChild(el('b', '', 'كروت مستحقة النهارده: ' + due));
    var go = el('button', 'btn primary', due ? 'ابدأ المراجعة' : 'افتح الكروت');
    go.type = 'button';
    go.addEventListener('click', function () { location.hash = '#/cards'; });
    dueBox.appendChild(el('div', 'btn-row')).appendChild(go);
    view.appendChild(dueBox);
    var grid = el('div', 'lib-grid');
    [
      ['cards', 'كروت المعايير والأسئلة', deckList().length + ' عنصر', '#/cards'],
      ['reels', 'ريلز قصيرة', M.items.filter(function (x) { return x.type === 'reel'; }).length + ' ريل', '#/reels'],
      ['dg', 'رسومات توضيحية', M.items.filter(function (x) { return x.type === 'diagram'; }).length + ' رسم', '#/dg'],
      ['gloss', 'المصطلحات', 'قاموس عربي إنجليزي', '#/gloss'],
      ['real', 'قوائم حقيقية', 'شركتين منشورتين', '#/real'],
    ].forEach(function (c) {
      var sec = M.sections.filter(function (s2) { return s2.id === c[0]; })[0];
      var b = el('button', 'lib-card');
      b.type = 'button';
      b.appendChild(HubIcons.put(el('span', 'lib-ic'), sec ? sec.icon : ''));
      b.appendChild(el('b', '', c[1]));
      b.appendChild(el('span', 'small muted', c[2]));
      b.addEventListener('click', function () { location.hash = c[3]; });
      grid.appendChild(b);
    });
    view.appendChild(grid);
  }

  // ---------- lessons ----------
  var FIN_OF = { 'قائمة الدخل': 'fin-income', 'التدفقات النقدية': 'fin-cash', 'الميزانية': 'fin-bs' };
  function lessonItems() { return M.items.filter(function (it) { return it.type === 'lesson'; }); }
  function markKind(s) {
    if (!s) return 'info';
    if (s.indexOf('غير') >= 0 || s === 'تحقق') return 'flag';
    if (s.indexOf('مؤكد') >= 0) return 'ok';
    if (s.indexOf('مقروء') >= 0) return 'info';
    return 'muted';
  }
  function renderLessons(arg) {
    if (arg) return renderLesson(arg);
    view.appendChild(el('h2', 'page-title', 'الدروس'));
    view.appendChild(el('p', 'muted', 'كل معيار ليه درس فيه الهدف، والمتطلبات الأساسية، ومثال على شركة النور، والغلطات الشائعة.'));
    M.stages.forEach(function (st) {
      var list = lessonItems().filter(function (it) { return it.stage === st.id; });
      if (!list.length) return;
      view.appendChild(iconHead('h3', st.icon, 'محطة ' + st.n + ': ' + st.title, 'stage-h'));
      var wrap = el('div', 'lesson-list');
      list.forEach(function (it) {
        var b = el('button', 'lesson-row' + (S.done[it.id] ? ' done' : ''));
        b.type = 'button';
        b.appendChild(HubIcons.put(el('span', 'ic'), it.icon));
        var t = el('span', 'lt');
        t.appendChild(el('b', '', it.standard));
        t.appendChild(el('span', 'small', it.title));
        if (it.level) t.appendChild(el('span', 'lv-tag', it.level));
        b.appendChild(t);
        b.appendChild(el('span', 'small done-tag', S.done[it.id] ? 'اتقرا' : ''));
        b.addEventListener('click', function () { location.hash = '#/lessons/' + it.id; });
        wrap.appendChild(b);
      });
      view.appendChild(wrap);
    });
  }
  function renderLesson(id) {
    var it = ITEMS[id];
    var list = lessonItems();
    var idx = -1;
    list.forEach(function (x, i) { if (x.id === id) idx = i; });
    if (!it || it.type !== 'lesson') {
      view.appendChild(el('div', 'empty', 'الدرس ده مش موجود.'));
      return;
    }
    var want = location.hash;
    fetchText(it.file).then(function (t) {
      if (location.hash !== want) return;
      draw(JSON.parse(t));
    }).catch(function () {
      if (location.hash !== want) return;
      view.appendChild(el('div', 'empty', 'الدرس ده مش متاح دلوقتي. حاول تاني بعد شوية.'));
    });
    function draw(d) {
      var head = el('div', 'lesson-head');
      head.appendChild(iconHead('span', it.icon, d.kind === 'fundamentals' ? 'أساسيات القوائم' : d.code, 'dk-kind'));
      head.appendChild(el('h2', 'page-title', d.title));
      var enHead = enLine('p', 'small muted', d.en || d.title_en);
      if (enHead) head.appendChild(enHead);
      view.appendChild(head);
      view.appendChild(lessonTrust(d));

      if (d.official_ar !== undefined) {
        var off = el('p', 'small');
        if (d.official_status && d.official_status.indexOf('غير') >= 0) {
          off.appendChild(el('span', 'flag', 'تحقق'));
          off.appendChild(document.createTextNode(' العنوان العربي الرسمي لسه مش متأكد منه.'));
        } else {
          off.appendChild(document.createTextNode('العنوان العربي الرسمي: ' + d.official_ar));
        }
        view.appendChild(off);
      }

      var ob = el('section', 'box lesson-obj');
      ob.appendChild(el('h3', '', 'الهدف'));
      ob.appendChild(el('p', '', d.objective || ''));
      if (d.objective_status) {
        var ms = el('p', 'small');
        ms.appendChild(el('span', 'mk mk-' + markKind(d.objective_status), d.objective_status));
        ob.appendChild(ms);
      }
      view.appendChild(ob);

      if (d.requirements && d.requirements.length) {
        view.appendChild(el('h3', 'sec-h', 'أهم المتطلبات'));
        var rl = el('ul', 'req-list');
        d.requirements.forEach(function (r) {
          var li = el('li');
          li.appendChild(el('span', 'mk mk-' + markKind(r.s), r.s || ''));
          li.appendChild(document.createTextNode(' ' + r.t));
          rl.appendChild(li);
        });
        view.appendChild(rl);
      }

      if (d.example) {
        view.appendChild(el('h3', 'sec-h', 'مثال: شركة النور للتجارة'));
        view.appendChild(el('div', 'box example', d.example));
      }

      if (d.figures && d.figures.length) {
        d.figures.forEach(function (f) { var fg = lessonFigure(f); if (fg) view.appendChild(fg); });
      }

      if (d.mistakes && d.mistakes.length) {
        view.appendChild(el('h3', 'sec-h', 'غلطات شائعة'));
        var ml = el('ul', 'mistake-list');
        d.mistakes.forEach(function (m) { ml.appendChild(el('li', '', m)); });
        view.appendChild(ml);
      }

      var stm = (d.statements || []).filter(function (s) { return s && s.s && s.t; });
      if (stm.length) {
        view.appendChild(el('h3', 'sec-h', 'ربطه بالقوائم'));
        stm.forEach(function (s) {
          var row = el('div', 'stmt');
          row.appendChild(el('b', '', s.s));
          row.appendChild(el('p', 'small', s.t));
          if (FIN_OF[s.s] && ITEMS[FIN_OF[s.s]]) row.appendChild(linkChip(FIN_OF[s.s]));
          view.appendChild(row);
        });
      }

      if (REAL_KIND[id]) {
        var realBox = el('div', 'real-in-lesson');
        view.appendChild(realBox);
        realInLesson(realBox, id);
      }

      if (d.unverified && d.unverified.length) {
        var uv = el('section', 'box warn-box');
        uv.appendChild(el('h3', '', 'تحقق قبل ما تعتمد'));
        var ul = el('ul');
        d.unverified.forEach(function (u) { ul.appendChild(el('li', 'small', u)); });
        uv.appendChild(ul);
        view.appendChild(uv);
      }

      var rb = relatedBox(it);
      if (rb) view.appendChild(rb);

      var nav = el('div', 'lesson-nav');
      var prevIt = list[idx - 1], nextIt = list[idx + 1];
      var pb = el('button', 'btn', prevIt ? 'الدرس اللي قبله' : '');
      pb.type = 'button';
      if (prevIt) pb.addEventListener('click', function () { location.hash = '#/lessons/' + prevIt.id; });
      else pb.disabled = true;
      var nb = el('button', 'btn primary', nextIt ? 'الدرس اللي بعده' : '');
      nb.type = 'button';
      if (nextIt) nb.addEventListener('click', function () { location.hash = '#/lessons/' + nextIt.id; });
      else nb.disabled = true;
      nav.appendChild(pb);
      nav.appendChild(nb);
      view.appendChild(nav);

      view.appendChild(el('p', 'small muted note-foot', 'ملخص للمذاكرة، مش النص الرسمي للمعيار. المرجع النهائي هو نص القرار 3725 لسنة 2025. الكلام اللي عليه علامة تحقق راجعه قبل ما تعتمد عليه.'));
      if (d.source) view.appendChild(el('p', 'small muted', 'المصدر: ' + d.source));
      view.appendChild(editBar(id, d.title));
      markDone(id);
    }
  }

  // ---------- real published statements ----------
  var REAL = null;
  var REAL_KIND = { 'fin-income': 'pl', 'fin-bs': 'sofp', 'fin-cash': 'cf', 'fin-bridge': 'cf' };
  var REAL_ORDER = ['pl', 'sofp', 'cf'];
  var REAL_LESSONS = { pl: ['fin-income'], sofp: ['fin-bs'], cf: ['fin-bridge', 'fin-cash'] };
  var LESSON_DATA = {};
  function loadReal() {
    if (REAL) return Promise.resolve(REAL);
    return fetchText('content/real-statements.json').then(function (t) { REAL = JSON.parse(t); return REAL; });
  }
  function loadLessonData(id) {
    if (!LESSON_DATA[id]) {
      LESSON_DATA[id] = Promise.resolve().then(function () {
        if (!ITEMS[id]) throw new Error('no lesson ' + id);
        return fetchText(ITEMS[id].file);
      }).then(function (t) { return JSON.parse(t); });
    }
    return LESSON_DATA[id];
  }
  function fmtNum(n) {
    if (n === null || n === undefined) return '';
    if (n === 0) return '–';
    var s = Math.abs(n).toLocaleString('en-US');
    return n < 0 ? '(' + s + ')' : s;
  }
  // One statement, laid out like the published report: unit on top, years side by side, subtotals bold.
  function realTable(company, kind, lessonFilter) {
    var st = company.statements[kind];
    if (!st) return null;
    var groups = st.groups.filter(function (g) { return !lessonFilter || g.lesson === lessonFilter; });
    if (!groups.length) return null;
    var wrap = el('div', 'real-stmt');
    wrap.appendChild(el('h4', 'real-title', st.title + ' · ' + st.title_en));
    var tbl = el('table', 'real-table');
    tbl.appendChild(el('caption', '', company.unit));
    var thead = el('thead');
    var hr = el('tr');
    hr.appendChild(el('th', '', 'البند'));
    hr.appendChild(el('th', 'num', company.cols[0]));
    hr.appendChild(el('th', 'num', company.cols[1]));
    thead.appendChild(hr);
    tbl.appendChild(thead);
    var tb = el('tbody');
    groups.forEach(function (g) {
      if (g.h) {
        var gr = el('tr', 'real-gh');
        var gc = el('td', '', g.h);
        gc.colSpan = 3;
        gr.appendChild(gc);
        tb.appendChild(gr);
      }
      g.lines.forEach(function (ln) {
        var tr = el('tr', ln[3] === 't' ? 'real-tot' : '');
        tr.appendChild(el('td', '', ln[0]));
        tr.appendChild(el('td', 'num', fmtNum(ln[1])));
        tr.appendChild(el('td', 'num', fmtNum(ln[2])));
        tb.appendChild(tr);
      });
    });
    tbl.appendChild(tb);
    wrap.appendChild(el('div', 'real-scroll')).appendChild(tbl);
    return wrap;
  }
  function companyHead(c) {
    var box = el('section', 'box real-co');
    box.appendChild(el('h3', 'real-co-name', c.name));
    box.appendChild(el('p', 'small muted', c.name_en + ' · ' + c.listing));
    var dl = el('dl', 'real-meta');
    [['التقرير', c.report], ['الصفحات', c.pages], ['الوحدة', c.unit]].forEach(function (r) {
      dl.appendChild(el('dt', '', r[0]));
      dl.appendChild(el('dd', '', r[1]));
    });
    box.appendChild(dl);
    var src = el('p', 'small');
    var a = el('a', '', c.source_label);
    a.href = c.source;
    a.target = '_blank';
    a.rel = 'noopener';
    src.appendChild(document.createTextNode('المصدر: '));
    src.appendChild(a);
    box.appendChild(src);
    var hl = el('ul', 'real-honesty');
    c.honesty.forEach(function (h) { hl.appendChild(el('li', 'small', h)); });
    box.appendChild(hl);
    return box;
  }
  // The study explanation for one lesson, shown under a company's statements (same wording as the lesson page).
  function explainBox(id) {
    var box = el('section', 'box real-explain');
    var head = el('h4', 'real-ex-h', 'الشرح');
    box.appendChild(head);
    var want = location.hash;
    loadLessonData(id).then(function (d) {
      if (location.hash !== want) return;
      head.textContent = d.title;
      box.appendChild(el('p', '', d.objective || ''));
      if (d.requirements && d.requirements.length) {
        var rl = el('ul', 'req-list');
        d.requirements.forEach(function (r) {
          var li = el('li');
          li.appendChild(el('span', 'mk mk-' + markKind(r.s), r.s || ''));
          li.appendChild(document.createTextNode(' ' + r.t));
          rl.appendChild(li);
        });
        box.appendChild(rl);
      }
      if (d.example) box.appendChild(el('div', 'example', d.example));
      if (d.mistakes && d.mistakes.length) {
        box.appendChild(el('h5', 'real-ex-sub', 'غلطات شائعة'));
        var ml = el('ul', 'mistake-list');
        d.mistakes.forEach(function (m) { ml.appendChild(el('li', '', m)); });
        box.appendChild(ml);
      }
      if (d.unverified && d.unverified.length) {
        var uv = el('div', 'warn-box');
        uv.appendChild(el('h5', 'real-ex-sub', 'تحقق قبل ما تعتمد'));
        var ul = el('ul');
        d.unverified.forEach(function (u) { ul.appendChild(el('li', 'small', u)); });
        uv.appendChild(ul);
        box.appendChild(uv);
      }
    }).catch(function () {
      if (location.hash !== want) return;
      box.appendChild(el('p', 'small muted', 'الشرح ده مش متاح دلوقتي.'));
    });
    return box;
  }
  // One company: its header, its statements in report order, then the explanations that apply.
  function companyBlock(c) {
    var wrap = el('div', 'real-company');
    wrap.appendChild(companyHead(c));
    REAL_ORDER.forEach(function (k) {
      var t = realTable(c, k, null);
      if (t) wrap.appendChild(t);
    });
    var ids = [];
    REAL_ORDER.forEach(function (k) {
      if (c.statements[k]) REAL_LESSONS[k].forEach(function (id) { ids.push(id); });
    });
    if (ids.length) wrap.appendChild(el('h3', 'sec-h', 'الشرح بتاع القوائم دي'));
    ids.forEach(function (id) { wrap.appendChild(explainBox(id)); });
    return wrap;
  }
  function renderReal() {
    view.appendChild(iconHead('h2', '🏛️', 'قوائم حقيقية', 'page-title'));
    view.appendChild(el('p', 'muted', 'قوائم منشورة من شركات مدرجة، معروضة بنفس ترتيب السطور والعناوين اللي بتظهر في التقرير. كل شركة لوحدها: قوائمها، وبعدها الشرح بتاعها.'));
    loadReal().then(function (R) {
      var note = el('section', 'box note-box');
      note.appendChild(el('p', 'small', R.notice));
      view.appendChild(note);
      R.companies.forEach(function (c) { view.appendChild(companyBlock(c)); });
      var bn = el('section', 'box');
      bn.appendChild(el('h3', '', 'الربح والنقدية'));
      bn.appendChild(el('p', 'small', R.bridge_note));
      view.appendChild(bn);
      view.appendChild(el('p', 'small muted note-foot', 'الأرقام للمذاكرة من تقارير منشورة، ومش النص الرسمي. المرجع هو التقرير الأصلي اللي فيه الروابط.'));
    }).catch(function () {
      view.appendChild(el('div', 'empty', 'القوائم دي مش متاحة دلوقتي. حاول تاني بعد شوية.'));
    });
  }
  function realInLesson(box, lessonId) {
    var kind = REAL_KIND[lessonId];
    if (!kind) return;
    var want = location.hash;
    loadReal().then(function (R) {
      if (location.hash !== want) return;
      box.appendChild(el('h3', 'sec-h', 'أرقام حقيقية من قوائم منشورة'));
      box.appendChild(el('p', 'small muted', 'دي نفس السطور من التقرير المنشور، عشان تشوف الشكل اللي بتظهر بيه في الواقع. الأرقام بالألف.'));
      var only = lessonId === 'fin-bridge' ? 'fin-bridge' : (lessonId === 'fin-cash' ? 'fin-cash' : null);
      R.companies.forEach(function (c) {
        var t = realTable(c, kind, only);
        if (!t) return;
        var h = el('p', 'small');
        h.appendChild(el('b', '', c.name + ' · ' + c.report));
        box.appendChild(h);
        box.appendChild(t);
        var a = el('a', 'small', 'المصدر: ' + c.source_label);
        a.href = c.source;
        a.target = '_blank';
        a.rel = 'noopener';
        box.appendChild(el('p', 'small')).appendChild(a);
      });
      if (lessonId === 'fin-bridge') box.appendChild(el('p', 'small muted', R.bridge_note));
      if (lessonId === 'fin-bridge') box.appendChild(el('p', 'small muted', 'الاتصالات بتعرض التشغيل بالطريقة المباشرة، فمفيش فيها تسوية من الربح.'));
    });
  }

  // ---------- cards deck ----------
  function deckList() {
    return M.items.filter(function (it) { return it.type === 'card' || it.type === 'quiz'; });
  }
  function renderDeck(arg) {
    var list = deckList();
    deckIds = list.map(function (it) { return it.id; });
    if (arg && deckIds.indexOf(arg) >= 0) deckIndex = deckIds.indexOf(arg);
    if (deckIndex >= deckIds.length) deckIndex = 0;
    var it = ITEMS[deckIds[deckIndex]];
    S.lastRoute = '#/cards/' + it.id;
    save();

    var count = el('div', 'dk-count');
    count.appendChild(el('span', '', 'الكارت ' + (deckIndex + 1) + ' من ' + deckIds.length));
    var seen = 0; deckIds.forEach(function (id) { if (S.done[id]) seen++; });
    count.appendChild(el('span', '', 'شفت ' + seen));
    view.appendChild(count);

    var stage = el('div', 'dk-stage');
    stage.id = 'dkStage';
    stage.appendChild(buildCard(it));
    if (it.type === 'card') stage.appendChild(gradeRow(it.id));
    view.appendChild(stage);
    enableSwipe(stage);

    var nav = el('div', 'dk-nav');
    var prev = el('button', 'btn', '← السابق'); prev.type = 'button';
    var next = el('button', 'btn primary', 'التالي →'); next.type = 'button';
    prev.disabled = deckIndex === 0;
    next.disabled = deckIndex === deckIds.length - 1;
    prev.addEventListener('click', function () { goDeck(-1); });
    next.addEventListener('click', function () { goDeck(1); });
    nav.appendChild(next); nav.appendChild(prev);
    view.appendChild(nav);
    view.appendChild(el('p', 'dk-hint', 'اسحب الكارت لليسار أو لليمين، أو استخدم الزراير.'));
    markDone(it.id);
  }
  function goDeck(step) {
    var n = deckIndex + step;
    if (n < 0 || n >= deckIds.length) return;
    location.hash = '#/cards/' + deckIds[n];
  }
  function enableSwipe(stage) {
    var card = stage.firstChild;
    var x0 = null, dx = 0, id = null;
    stage.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, a, summary, input, details')) return;
      x0 = e.clientX; dx = 0; id = e.pointerId;
      try { stage.setPointerCapture(id); } catch (err) { /* older browsers: plain drag still works */ }
      card.classList.add('dragging');
    });
    stage.addEventListener('pointermove', function (e) {
      if (x0 === null || e.pointerId !== id) return;
      dx = e.clientX - x0;
      card.style.transform = 'translateX(' + dx + 'px) rotate(' + (dx / 40) + 'deg)';
    });
    function end(e) {
      if (x0 === null || (e && e.pointerId !== id)) return;
      var d = dx;
      x0 = null; id = null;
      card.classList.remove('dragging');
      card.style.transform = '';
      if (d < -60) goDeck(1);
      else if (d > 60) goDeck(-1);
    }
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
  }

  function buildCard(it) {
    var box = el('article', 'dk-card');
    var kind = it.type === 'quiz' ? 'سؤال' : 'كارت معيار';
    box.appendChild(iconHead('span', it.icon, kind, 'dk-kind'));
    if (it.type === 'card') {
      var c = CARDS[it.id];
      box.appendChild(el('h2', '', shortTitle(it)));
      var cEn = CARDS[it.id] && enLine('span', 'small', CARDS[it.id].title_en);
      if (cEn) box.appendChild(cEn);
      if (!c) {
        box.appendChild(el('p', 'muted', 'الكارت ده مش متاح دلوقتي.'));
      } else {
        if (c.title_ar_status && c.title_ar_status.indexOf('غير') >= 0) {
          var ft = el('p', 'small');
          ft.appendChild(el('span', 'flag', 'تحقق'));
          ft.appendChild(document.createTextNode(' العنوان العربي لسه مش متأكد منه.'));
          box.appendChild(ft);
        }
        box.appendChild(cardTrust(c));
        var obj = el('p', '', c.objective_ar || '');
        box.appendChild(el('p', 'linkhead', 'الهدف من المعيار'));
        box.appendChild(obj);
        if (c.objective_status && c.objective_status.indexOf('غير متأكد') >= 0) {
          var f = el('p', 'small');
          f.appendChild(el('span', 'flag', 'تحقق'));
          f.appendChild(document.createTextNode(' الهدف ده لسه مش متأكد منه.'));
          box.appendChild(f);
        }
        if (c.topics_ar && c.topics_ar.length) {
          box.appendChild(el('p', 'linkhead', 'أهم النقط'));
          var ul = el('ul');
          c.topics_ar.forEach(function (t) { ul.appendChild(el('li', '', t)); });
          box.appendChild(ul);
        }
        if (c.unverified && c.unverified.length) {
          var d = el('details', 'more');
          d.appendChild(el('summary', '', 'اللي ما اتأكدناش منه'));
          var u = el('ul');
          c.unverified.forEach(function (t) { u.appendChild(el('li', 'small', t)); });
          d.appendChild(u);
          box.appendChild(d);
        }
      }
      var qb = cardQuiz(it.id);
      if (qb) box.appendChild(qb);
    } else {
      var q = it.quiz;
      box.appendChild(el('h2', '', it.standard));
      box.appendChild(el('p', 'hook', q.hook));
      (q.body || []).forEach(function (h) { var p = el('p'); p.innerHTML = h; box.appendChild(p); });
      if (q.list) {
        var ul2 = el('ul');
        q.list.forEach(function (h) { var li = el('li'); li.innerHTML = h; ul2.appendChild(li); });
        box.appendChild(ul2);
      }
      var ex = el('div', 'ex'); ex.textContent = q.ex; box.appendChild(ex);
      box.appendChild(el('p', 'linkhead', q.q.t));
      var opts = el('div', 'opts');
      var prevAns = S.ans[it.id];
      var fb = el('div', 'fb');
      fb.hidden = true;
      q.q.o.forEach(function (label, i) {
        var b = el('button', 'opt', label);
        b.type = 'button';
        b.addEventListener('click', function () {
          if (S.ans[it.id]) return;
          var ok = i === q.q.ans;
          S.ans[it.id] = { i: i, ok: ok };
          addXp(ok ? XP.quiz : XP.wrong);
          if (ok) celebrate();
          showAnswer(opts, q, i);
        });
        opts.appendChild(b);
      });
      box.appendChild(opts);
      box.appendChild(fb);
      if (prevAns) showAnswer(opts, q, prevAns.i);
    }
    box.appendChild(editBar(it.id, shortTitle(it)));
    var rel = relatedBox(it);
    if (rel) box.appendChild(rel);
    return box;
  }
  function showAnswer(opts, q, picked) {
    var bs = opts.querySelectorAll('.opt');
    for (var i = 0; i < bs.length; i++) {
      bs[i].disabled = true;
      if (i === q.q.ans) bs[i].classList.add('right');
      if (i === picked && i !== q.q.ans) bs[i].classList.add('wrong');
    }
    var fb = opts.parentNode.querySelector('.fb');
    fb.hidden = false;
    fb.className = 'fb ' + (picked === q.q.ans ? 'ok' : 'no');
    fb.textContent = picked === q.q.ans ? q.q.ok : q.q.no;
  }

  // ---------- reels ----------
  function renderReels(arg) {
    var reels = M.items.filter(function (it) { return it.type === 'reel'; });
    view.appendChild(el('h2', 'page-title', 'الريلز'));
    view.appendChild(el('p', 'muted', 'اسحب لفوق عشان تشوف الريل اللي بعده. كل ريل مرتبط بكارت أو بمحطة.'));
    if (!reels.length) { view.appendChild(el('div', 'empty', 'مفيش ريلز لسه.')); return; }
    var feed = el('div', 'feed');
    feed.id = 'feed';
    var videos = [];
    reels.forEach(function (it, idx) {
      var slide = el('section', 'reel');
      slide.dataset.id = it.id;
      var v = el('video');
      v.setAttribute('playsinline', '');
      v.preload = 'metadata';
      v.src = it.file;
      v.controls = false;
      v.loop = false;
      slide.appendChild(v);
      slide.appendChild(el('span', 'reel-count', (idx + 1) + ' / ' + reels.length));
      var info = el('div', 'reel-info');
      info.appendChild(iconHead('h2', it.icon, it.title));
      var row = el('div', 'btn-row');
      var known = (it.links || []).filter(function (x) { return ITEMS[x] || STAGES[x]; });
      var cards = known.filter(function (x) { return ITEMS[x] && (ITEMS[x].type === 'card' || ITEMS[x].type === 'quiz'); });
      var others = known.filter(function (x) { return cards.indexOf(x) < 0; });
      var toShow = cards.slice(0, 1).concat(others.slice(0, 2));
      toShow.forEach(function (x) {
        var label = STAGES[x] ? STAGES[x].title
          : ITEMS[x].type === 'quiz' ? ITEMS[x].quiz.std : shortTitle(ITEMS[x]);
        var b = el('button', 'btn', label);
        b.type = 'button';
        b.addEventListener('click', function () { location.hash = routeFor(x); });
        row.appendChild(b);
      });
      info.appendChild(row);
      info.appendChild(reelSaveRow(it));
      slide.appendChild(info);
      feed.appendChild(slide);
      videos.push({ id: it.id, v: v, slide: slide });
      v.addEventListener('ended', function () {
        markDone(it.id);
        var nxt = feed.querySelectorAll('.reel')[idx + 1];
        if (nxt) nxt.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else { v.currentTime = 0; playSafe(v); }
      });
    });
    view.appendChild(feed);
    sizeFeed(feed);
    window.addEventListener('resize', onResizeFeed);
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var rec = videos.filter(function (r) { return r.slide === en.target; })[0];
        if (!rec) return;
        if (en.isIntersecting && en.intersectionRatio >= 0.6) {
          playSafe(rec.v);
          S.lastRoute = '#/reels/' + rec.id;
          save();
        } else {
          rec.v.pause();
        }
      });
    }, { root: feed, threshold: [0, 0.6] });
    videos.forEach(function (r) { observer.observe(r.slide); });
    var start = reels.filter(function (it) { return it.id === arg; })[0];
    if (start) {
      var pos = reels.indexOf(start);
      setTimeout(function () {
        var s = feed.querySelectorAll('.reel')[pos];
        if (s) s.scrollIntoView({ block: 'start' });
      }, 0);
    }
  }
  // Fit the feed between the page top and the bottom tabs, so the last
  // reel's buttons never sit behind the tab bar.
  function sizeFeed(feed) {
    var top = feed.getBoundingClientRect().top + window.pageYOffset;
    var tabs = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tabs-h')) || 68;
    var h = window.innerHeight - top - tabs - 8;
    feed.style.height = Math.max(380, Math.round(h)) + 'px';
  }
  function onResizeFeed() {
    var f = document.getElementById('feed');
    if (f) sizeFeed(f);
  }
  // Try with sound first, fall back to muted when the browser blocks it.
  function playSafe(v) {
    v.muted = false;
    var p = v.play();
    if (p && p.catch) p.catch(function () { v.muted = true; v.play().catch(function () {}); });
  }
  function stopObserver() {
    if (observer) { observer.disconnect(); observer = null; }
    window.removeEventListener('resize', onResizeFeed);
  }

  // ---------- diagrams ----------
  function renderDiagrams(arg) {
    var dgs = M.items.filter(function (it) { return it.type === 'diagram'; });
    if (!arg) {
      view.appendChild(el('h2', 'page-title', 'الرسومات'));
      view.appendChild(el('p', 'muted', 'تلات رسومات. كل واحدة بعدها سؤال تختبر بيه نفسك.'));
      dgs.forEach(function (it) {
        var b = el('button', 'box');
        b.type = 'button';
        b.style.display = 'block';
        b.style.width = '100%';
        b.style.textAlign = 'start';
        b.appendChild(iconHead('h3', it.icon, it.title));
        b.addEventListener('click', function () { location.hash = '#/dg/' + it.id; });
        view.appendChild(b);
      });
      return;
    }
    var it = ITEMS[arg];
    if (!it || it.type !== 'diagram') { view.appendChild(el('div', 'empty', 'الرسمة دي مش موجودة.')); return; }
    S.lastRoute = '#/dg/' + it.id;
    save();
    var back = el('button', 'btn', '← كل الرسومات'); back.type = 'button';
    back.addEventListener('click', function () { location.hash = '#/dg'; });
    view.appendChild(back);
    view.appendChild(iconHead('h2', it.icon, it.title, 'page-title'));
    var body = el('div', 'dg-body');
    body.textContent = 'جاري التحميل...';
    view.appendChild(body);
    var rel = relatedBox(it);
    if (rel) view.appendChild(rel);
    fetchText(it.file).then(function (html) {
      body.innerHTML = html;
      markDone(it.id);
    }).catch(function () {
      body.textContent = 'الرسمة دي مش متاحة دلوقتي.';
    });
  }

  // ---------- glossary ----------
  function parseGlossary(md) {
    var note = '';
    var terms = [];
    md.split('\n').forEach(function (line) {
      var l = line.trim();
      if (l.indexOf('>') === 0 && !note) note = l.replace(/^>\s*/, '').replace(/\*\*/g, '');
      var m = /^\*\*(.+?)\*\*\s*(?:\((.+?)\))?\s*:\s*(.+)$/.exec(l);
      if (m) terms.push({ ar: m[1], en: m[2] || '', def: m[3].replace(/\*\*/g, '') });
    });
    return { note: note, terms: terms };
  }
  function renderGlossary() {
    view.appendChild(el('h2', 'page-title', 'المصطلحات'));
    var go = function (g) {
      var inp = el('input', 'gl-search');
      inp.type = 'search';
      inp.placeholder = 'ابحث عن مصطلح';
      inp.setAttribute('aria-label', 'ابحث عن مصطلح');
      view.appendChild(inp);
      var noteEl = el('div', 'gl-note');
      view.appendChild(noteEl);
      var list = el('div');
      view.appendChild(list);
      function draw() {
        var q = inp.value.trim();
        list.textContent = '';
        var shown = g.terms.filter(function (t) {
          return !q || t.ar.indexOf(q) >= 0 || t.en.toLowerCase().indexOf(q.toLowerCase()) >= 0 || t.def.indexOf(q) >= 0;
        });
        if (!shown.length) list.appendChild(el('div', 'empty', 'مفيش مصطلح بالاسم ده.'));
        shown.forEach(function (t) {
          var box = el('div', 'gl-item');
          var h = el('b', '', t.ar);
          box.appendChild(h);
          if (t.en) box.appendChild(el('span', 'en', '(' + t.en + ')'));
          box.appendChild(el('p', '', t.def));
          list.appendChild(box);
        });
      }
      inp.addEventListener('input', draw);
      noteEl.textContent = g.note || 'الشرح ده مبسط للمذاكرة، مش تعريف رسمي.';
      draw();
    };
    if (GLOSS) return go(GLOSS);
    var sec = M.sections.filter(function (s2) { return s2.id === 'gloss'; })[0];
    fetchText(sec.file).then(function (md) {
      GLOSS = parseGlossary(md);
      go(GLOSS);
    }).catch(function () {
      view.appendChild(el('div', 'empty', 'المصطلحات مش متاحة دلوقتي.'));
    });
  }

  // ---------- progress ----------
  function renderProgress() {
    var ids = M.items.filter(function (it) { return it.type === 'card' || it.type === 'quiz'; }).map(function (it) { return it.id; });
    var quizIds = M.items.filter(function (it) { return it.type === 'quiz'; }).map(function (it) { return it.id; });
    var reelIds = M.items.filter(function (it) { return it.type === 'reel'; }).map(function (it) { return it.id; });
    var dgIds = M.items.filter(function (it) { return it.type === 'diagram'; }).map(function (it) { return it.id; });
    function count(list) { return list.filter(function (id) { return S.done[id]; }).length; }
    var right = quizIds.filter(function (id) { return S.ans[id] && S.ans[id].ok; }).length;
    var answered = quizIds.filter(function (id) { return S.ans[id]; }).length;
    var qAnswered = Object.keys(S.qx || {}).length;

    view.appendChild(el('h2', 'page-title', 'تقدمي'));
    view.appendChild(el('p', 'muted', 'التقدم بيتحفظ على الجهاز ده بس.'));

    var lv = levelOf(S.xp || 0);
    var lvBox = el('div', 'box');
    lvBox.appendChild(el('h3', '', 'مستواك: ' + lv.name));
    var fillPct = lv.next ? Math.round((S.xp - lv.min) / (lv.next.min - lv.min) * 100) : 100;
    lvBox.appendChild(el('p', 'small muted', lv.next
      ? 'باقي ' + (lv.next.min - S.xp) + ' نقطة لمستوى ' + lv.next.name + '.'
      : 'وصلت لأعلى مستوى. برافو.'));
    var lvBar = el('div', 'pbar');
    var lvFill = el('i');
    lvFill.style.width = fillPct + '%';
    lvBar.appendChild(lvFill);
    lvBox.appendChild(lvBar);
    view.appendChild(lvBox);

    var stats = el('div', 'stats');
    [
      [count(ids) + ' / ' + ids.length, 'كروت وأسئلة شفتها'],
      [right + ' / ' + quizIds.length, 'أسئلة جاوبت صح'],
      [count(reelIds) + ' / ' + reelIds.length, 'ريلز خلصتها'],
      [count(dgIds) + ' / ' + dgIds.length, 'رسومات شفتها'],
      [String(S.xp || 0), 'نقط خبرة (XP)'],
      [String(currentStreak()), 'أيام متتالية'],
      [String(qAnswered), 'أسئلة الكويز اللي جاوبتها'],
    ].forEach(function (s) {
      var b = el('div', 'stat');
      b.appendChild(el('b', '', s[0]));
      b.appendChild(el('span', '', s[1]));
      stats.appendChild(b);
    });
    view.appendChild(stats);
    var pct = ids.length ? Math.round(count(ids) / ids.length * 100) : 0;
    var bar = el('div', 'pbar');
    var fill = el('i');
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    view.appendChild(bar);
    view.appendChild(el('p', 'small muted', 'نسبة اللي شفته: ' + pct + '%'));
    view.appendChild(el('p', 'small muted', 'جاوبت على ' + answered + ' سؤال من ' + quizIds.length + ' في الكروت ذات السؤال الواحد.'));
    view.appendChild(el('p', 'small muted', 'النقط: كارت بخمسة، ريل بعشرة، سؤال صح بعشرة، وسؤال غلط بتلاتة.'));

    var rowb = el('div', 'btn-row');
    var reset = el('button', 'btn', 'امسح التقدم');
    reset.type = 'button';
    reset.addEventListener('click', function () {
      if (!confirm('متأكد إنك عايز تمسح التقدم كله؟')) return;
      S = JSON.parse(JSON.stringify(DEFAULTS));
      save();
      updateHud();
      route();
    });
    rowb.appendChild(reset);
    view.appendChild(rowb);
  }

  // ---------- offline and install ----------
  var REELS_CACHE = 'muraja-reels-v1';   // keep in sync with sw.js
  var deferredInstall = null;

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* the site still works online */ });
    });
  }

  function paintNet() {
    var p = document.getElementById('net');
    if (!p) return;
    var on = navigator.onLine !== false;
    p.hidden = false;
    p.textContent = on ? 'متصل بالنت' : 'بدون نت: شغالة من المحفوظ';
    p.className = 'net-pill ' + (on ? 'on' : 'off');
  }

  function setupNet() {
    paintNet();
    window.addEventListener('online', paintNet);
    window.addEventListener('offline', paintNet);
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstall = e;
      var ib = document.getElementById('install-btn');
      if (ib) ib.hidden = false;
    });
  }

  function installCard() {
    var box = el('section', 'box install');
    box.appendChild(iconHead('h2', '📲', 'تثبيت على الموبايل / يعمل بدون نت'));
    box.appendChild(el('p', 'small', 'ضيف الأداة على شاشة الموبايل زي أي تطبيق. وبعد أول مرة تفتحها وانت متصل، الكروت والدروس والمصطلحات بتفضل شغالة من غير نت.'));
    var steps = el('ol', 'small install-steps');
    [
      'أندرويد: افتح الرابط في Chrome، واضغط على النقط التلاتة فوق، واختار "إضافة إلى الشاشة الرئيسية" أو "تثبيت التطبيق".',
      'آيفون: افتح الرابط في Safari، واضغط زرار المشاركة (المربع اللي عليه سهم لفوق)، واختار "إضافة إلى الشاشة الرئيسية".',
      'افتح الأداة مرة واحدة وانت متصل بالنت. بعدها تقدر تفتحها من الشاشة الرئيسية من غير نت.',
      'الريلز مش بتتحفظ لوحدها عشان حجمها كبير. لو عايز ريل يفضل معاك، اضغط "حمّل للأوفلاين" تحته.'
    ].forEach(function (s) { steps.appendChild(el('li', '', s)); });
    box.appendChild(steps);
    var row = el('div', 'btn-row');
    var ib = el('button', 'btn primary', 'ثبّتها دلوقتي');
    ib.type = 'button';
    ib.id = 'install-btn';
    ib.hidden = !deferredInstall;
    ib.addEventListener('click', function () {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () { deferredInstall = null; ib.hidden = true; });
    });
    row.appendChild(ib);
    box.appendChild(row);
    return box;
  }

  function reelSaveRow(it) {
    var row = el('div', 'btn-row reel-save');
    var b = el('button', 'btn', 'حمّل للأوفلاين');
    b.type = 'button';
    var note = el('span', 'small muted', '');
    row.appendChild(b);
    row.appendChild(note);
    function paintSaved(yes) {
      b.textContent = yes ? 'محفوظ للأوفلاين ✓' : 'حمّل للأوفلاين';
      b.disabled = !!yes;
    }
    if (!('caches' in window)) {
      b.disabled = true;
      note.textContent = 'المتصفح ده مش بيحفظ للأوفلاين.';
      return row;
    }
    caches.open(REELS_CACHE)
      .then(function (c) { return c.match(it.file); })
      .then(function (hit) { paintSaved(!!hit); })
      .catch(function () { /* state stays "download" */ });
    b.addEventListener('click', function () {
      if (navigator.onLine === false) {
        note.textContent = 'محتاج نت عشان تحمّله. وصّل بالنت وجرّب تاني.';
        return;
      }
      b.disabled = true;
      b.textContent = 'بنحمّل...';
      note.textContent = '';
      fetch(it.file, { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('download failed');
        return caches.open(REELS_CACHE).then(function (c) { return c.put(it.file, r); });
      }).then(function () {
        paintSaved(true);
        note.textContent = 'تقدر تشوفه من غير نت.';
      }).catch(function () {
        paintSaved(false);
        note.textContent = 'ما اتحملش. جرّب تاني وانت متصل.';
      });
    });
    return row;
  }

  init();
})();
