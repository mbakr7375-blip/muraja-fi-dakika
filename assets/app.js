/* Hub logic: reads content/manifest.json and renders every section from it. */
(function () {
  'use strict';

  var KEY = 'muraja-dakika-v1';
  var DEFAULTS = { pts: 0, streak: 0, last: '', ans: {}, saved: {}, rev: {}, done: {} };
  var S = loadState();
  var M = null;          // manifest
  var CARDS = {};        // standard card json by item id
  var ITEMS = {};        // item by id
  var BACK = {};         // reverse links: id -> [ids pointing at it]
  var STAGES = {};
  var GLOSS = null;      // parsed glossary
  var view = document.getElementById('view');
  var tabs = document.getElementById('tabs');
  var deckIndex = 0;
  var deckIds = [];
  var observer = null;

  function loadState() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { s = {}; }
    for (var k in DEFAULTS) {
      if (s[k] === undefined || s[k] === null) s[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
    }
    return s;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage may be blocked */ }
  }
  function touchDay() {
    var today = new Date().toISOString().slice(0, 10);
    if (S.last === today) return;
    var y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    S.streak = (S.last === y) ? S.streak + 1 : 1;
    S.last = today;
    save();
  }
  function markDone(id) {
    if (!S.done[id]) { S.done[id] = true; touchDay(); save(); }
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear() { view.textContent = ''; stopObserver(); }

  function fetchText(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
  }

  // ---------- data ----------
  function init() {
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
      buildTabs();
      window.addEventListener('hashchange', route);
      route();
    }).catch(function () {
      view.appendChild(el('div', 'empty', 'ما قدرناش نحمّل المحتوى. حاول تفتح الصفحة تاني بعد شوية.'));
    });
  }

  function buildTabs() {
    tabs.textContent = '';
    M.sections.forEach(function (sec) {
      var b = el('button', 'tab');
      b.type = 'button';
      b.dataset.route = sec.route;
      b.dataset.sec = sec.id;
      b.appendChild(el('span', 'ic', sec.icon));
      b.appendChild(el('span', 'lb', sec.label));
      b.addEventListener('click', function () { location.hash = sec.route; });
      tabs.appendChild(b);
    });
  }

  function route() {
    var parts = location.hash.replace(/^#\/?/, '').split('/');
    var sec = parts[0] || 'road';
    var arg = parts.slice(1).join('/');
    var t = document.querySelectorAll('.tab');
    for (var i = 0; i < t.length; i++) {
      t[i].setAttribute('aria-current', t[i].dataset.sec === sec ? 'page' : 'false');
      if (t[i].dataset.sec === sec) t[i].scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }
    window.scrollTo(0, 0);
    clear();
    if (!M) return;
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
    return '#/road';
  }
  function titleFor(id) {
    if (STAGES[id]) return STAGES[id].icon + ' محطة ' + STAGES[id].n + ': ' + STAGES[id].title;
    var it = ITEMS[id];
    if (!it) return id;
    return it.icon + ' ' + shortTitle(it);
  }
  function shortTitle(it) {
    if (it.type === 'card') {
      var c = CARDS[it.id];
      var t = it.title || (c && (c.title_ar || c.title_en)) || '';
      return it.standard + (t ? ' · ' + t : '');
    }
    if (it.type === 'quiz') return it.quiz.std;
    return it.title;
  }
  function linkChip(id, cls) {
    var b = el('button', 'chip ' + (cls || ''));
    b.type = 'button';
    b.textContent = titleFor(id);
    b.addEventListener('click', function () { location.hash = routeFor(id).replace(/^#/, '#'); });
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

  // ---------- roadmap ----------
  function renderRoad() {
    view.appendChild(el('h2', 'page-title', 'الطريق من أول الشغل للتقرير'));
    view.appendChild(el('p', 'muted', 'ست محطات بالترتيب. اضغط على أي حاجة تحت المحطة عشان تفتحها.'));
    M.stages.forEach(function (st) {
      var seen = 0;
      st.links.forEach(function (id) { if (S.done[id]) seen++; });
      var card = el('div', 'rm-stage' + (seen && seen === st.links.length ? ' done' : ''));
      card.appendChild(el('div', 'rm-node', String(st.n)));
      var body = el('div');
      body.appendChild(el('h3', '', st.icon + ' ' + st.title));
      body.appendChild(el('p', '', st.desc));
      body.appendChild(el('p', 'out', 'الناتج: ' + st.out));
      body.appendChild(el('p', 'prog', 'شفت ' + seen + ' من ' + st.links.length + ' حاجة هنا'));
      var list = el('div', 'list');
      st.links.forEach(function (id) { list.appendChild(linkChip(id, ITEMS[id] && ITEMS[id].type === 'card' ? 'std' : '')); });
      body.appendChild(list);
      card.appendChild(body);
      view.appendChild(card);
    });
    view.appendChild(el('p', 'muted', 'المعايير اللي مش في المحطات دي موجودة في الكروت.'));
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

    var count = el('div', 'dk-count');
    count.appendChild(el('span', '', 'الكارت ' + (deckIndex + 1) + ' من ' + deckIds.length));
    var seen = 0; deckIds.forEach(function (id) { if (S.done[id]) seen++; });
    count.appendChild(el('span', '', 'شفت ' + seen));
    view.appendChild(count);

    var stage = el('div', 'dk-stage');
    stage.id = 'dkStage';
    stage.appendChild(buildCard(it));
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
    box.appendChild(el('span', 'dk-kind', it.icon + ' ' + kind));
    if (it.type === 'card') {
      var c = CARDS[it.id];
      box.appendChild(el('h2', '', shortTitle(it)));
      if (!c) {
        box.appendChild(el('p', 'muted', 'الكارت ده مش متاح دلوقتي.'));
      } else {
        if (c.title_ar_status && c.title_ar_status.indexOf('غير') >= 0) {
          box.appendChild(el('p', '', 'العنوان بالإنجليزي: ' + (c.title_en || '')));
          box.appendChild(el('p', 'small', ''));
          box.lastChild.appendChild(el('span', 'flag', 'تحقق'));
          box.lastChild.appendChild(document.createTextNode(' العنوان العربي لسه مش متأكد منه.'));
        }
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
          if (ok) S.pts += 10;
          touchDay(); save();
          showAnswer(opts, q, i);
        });
        opts.appendChild(b);
      });
      box.appendChild(opts);
      box.appendChild(fb);
      if (prevAns) showAnswer(opts, q, prevAns.i);
    }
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
      info.appendChild(el('h2', '', it.icon + ' ' + it.title));
      var row = el('div', 'btn-row');
      var known = (it.links || []).filter(function (x) { return ITEMS[x] || STAGES[x]; });
      var cards = known.filter(function (x) { return ITEMS[x] && (ITEMS[x].type === 'card' || ITEMS[x].type === 'quiz'); });
      var others = known.filter(function (x) { return cards.indexOf(x) < 0; });
      var toShow = cards.slice(0, 1).concat(others.slice(0, 2));
      toShow.forEach(function (x) {
        var label = STAGES[x] ? STAGES[x].icon + ' ' + STAGES[x].title
          : ITEMS[x].type === 'quiz' ? ITEMS[x].quiz.std : shortTitle(ITEMS[x]);
        var b = el('button', 'btn', label);
        b.type = 'button';
        b.addEventListener('click', function () { location.hash = routeFor(x); });
        row.appendChild(b);
      });
      info.appendChild(row);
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
        b.appendChild(el('h3', '', it.icon + ' ' + it.title));
        b.addEventListener('click', function () { location.hash = '#/dg/' + it.id; });
        view.appendChild(b);
      });
      return;
    }
    var it = ITEMS[arg];
    if (!it || it.type !== 'diagram') { view.appendChild(el('div', 'empty', 'الرسمة دي مش موجودة.')); return; }
    var back = el('button', 'btn', '← كل الرسومات'); back.type = 'button';
    back.addEventListener('click', function () { location.hash = '#/dg'; });
    view.appendChild(back);
    view.appendChild(el('h2', 'page-title', it.icon + ' ' + it.title));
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

    view.appendChild(el('h2', 'page-title', 'تقدمي'));
    view.appendChild(el('p', 'muted', 'التقدم بيتحفظ على الجهاز ده بس.'));
    var stats = el('div', 'stats');
    [
      [count(ids) + ' / ' + ids.length, 'كروت وأسئلة شفتها'],
      [right + ' / ' + quizIds.length, 'أسئلة جاوبت صح'],
      [count(reelIds) + ' / ' + reelIds.length, 'ريلز خلصتها'],
      [count(dgIds) + ' / ' + dgIds.length, 'رسومات شفتها'],
      [String(S.pts), 'نقط'],
      [String(S.streak), 'أيام متتالية'],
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
    view.appendChild(el('p', 'small muted', 'جاوبت على ' + answered + ' سؤال من ' + quizIds.length + '.'));

    var rowb = el('div', 'btn-row');
    var reset = el('button', 'btn', 'امسح التقدم');
    reset.type = 'button';
    reset.addEventListener('click', function () {
      if (!confirm('متأكد إنك عايز تمسح التقدم كله؟')) return;
      S = JSON.parse(JSON.stringify(DEFAULTS));
      save();
      route();
    });
    rowb.appendChild(reset);
    view.appendChild(rowb);
  }

  init();
})();
