/*
 * Minimal stand-in for the dashboard runtime, so site/page/index.html (the same page
 * the Claude dashboard artifact uses) runs as a plain static website.
 *
 * It provides window.dash with: data(id), calc(id, spec), draw(name[, fn]), colors,
 * onData(fn), params(), setParams(), resetParams(), refresh(), loader().
 * Datasets are the JSON files written by inventory/export_dashboard_data.py
 * ({rows, meta}), copied to data/<id>.json by site/build_site.py.
 */
(function () {
  'use strict';
  const DATASETS = window.DASH_DATASETS || [];
  const store = {};      // id -> {status, data, message, meta}
  const calcs = {};      // id -> spec
  const calcCache = {};  // id -> result
  const drawers = {};    // name -> fn
  const listeners = [];

  const result = (status, data, extra) => Object.assign(
    { status, data, message: '', refreshing: false, truncated: false, meta: [] }, extra || {});

  function data(id) {
    if (store[id]) return store[id];
    if (calcs[id]) {
      if (calcCache[id]) return calcCache[id];
      const spec = calcs[id];
      const ins = spec.inputs.map(data);
      const bad = ins.find((r) => r.status !== 'ok');
      if (bad) return result(bad.status, null, { message: bad.message });
      try {
        const out = spec.fn(...ins.map((r) => r.data));
        calcCache[id] = result('ok', out);
        if (Array.isArray(out)) calcCache[id].columns = out.length ? Object.keys(out[0]) : [];
      } catch (e) {
        console.error('calc ' + id, e);
        calcCache[id] = result('error', null, { message: String(e) });
      }
      return calcCache[id];
    }
    return result('missing', []);
  }

  function runDrawer(name) {
    const fn = drawers[name];
    if (!fn) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => {
      try { fn(el); } catch (e) { console.error('draw ' + name, e); }
    });
  }

  let mounting = true;  // while the page's scripts run, only register drawers
  function draw(name, fn) {
    if (fn) drawers[name] = fn;
    if (!mounting) runDrawer(name);
  }

  function redrawAll() {
    Object.keys(drawers).forEach(runDrawer);
    listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  const css = getComputedStyle(document.documentElement);
  const colors = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6']
    .map((v) => css.getPropertyValue(v).trim()).filter(Boolean);

  let params = {};
  window.dash = {
    data,
    calc: (id, spec) => { calcs[id] = spec; },
    loader: () => {},
    draw,
    colors,
    onData: (fn) => { listeners.push(fn); try { fn(); } catch (e) { console.error(e); } },
    params: () => Object.assign({}, params),
    setParams: (p) => { params = Object.assign({}, params, p); redrawAll(); },
    resetParams: () => { params = {}; redrawAll(); },
    refresh: () => {},
    setLink: () => {},
  };

  async function load(id) {
    try {
      const res = await fetch('data/' + id + '.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
      const j = await res.json();
      const rows = Array.isArray(j) ? j : (j.rows || j.data || j.results || j);
      store[id] = result('ok', rows, { meta: j.meta || [] });
      if (Array.isArray(rows)) store[id].columns = rows.length ? Object.keys(rows[0]) : [];
    } catch (e) {
      console.error('dataset ' + id, e);
      store[id] = result('error', [], { message: String(e) });
    }
  }

  // Mount the page from its <template> once every dataset has loaded, then run its
  // scripts in order (scripts inserted via a template don't run on their own). Each
  // script gets its own scope, as in the dashboard runtime; shared values go on window.
  async function start() {
    await Promise.all(DATASETS.map(load));
    const root = document.getElementById('dash-root');
    const tpl = document.getElementById('dash-page');
    root.appendChild(tpl.content.cloneNode(true));
    for (const old of Array.from(root.querySelectorAll('script'))) {
      const s = document.createElement('script');
      s.textContent = '(function () {\n' + old.textContent + '\n})();';
      old.replaceWith(s);
    }
    mounting = false;
    redrawAll();
    let w = root.clientWidth;
    window.addEventListener('resize', () => {
      if (Math.abs(root.clientWidth - w) < 8) return;
      w = root.clientWidth;
      clearTimeout(start.t);
      start.t = setTimeout(redrawAll, 150);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
