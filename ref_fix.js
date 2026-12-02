// Виправлення назв приміток, зіпсованих візуальним редактором (name="x2", name="mon-7002" тощо),
// + звіт про примітки без тексту та подвійні визначення.
// Кнопка «🔧 Примітки» з'являється в редакторі коду над полем редагування.
// Встановлення: Special:МояСторінка/common.js → вставити → зберегти → оновити сторінку.

var RefNameFix = (function () {
  // <ref name="x">…</ref>, <ref name=x>…</ref>, <ref group="g" name='x'>…</ref>
  var NAME = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'\/>]+))/i;
  var DEF_RE = /<ref\b([^>]*?)(?<!\/)>([\s\S]*?)<\/ref\s*>/gi;
  var USE_RE = /<ref\b([^>]*?)\/\s*>/gi;

  function getName(attrs) {
    var m = NAME.exec(attrs);
    if (!m) return null;
    return (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]).trim();
  }
  function norm(s) { return s.replace(/\s+/g, ' ').trim(); }

  function collect(text) {
    var defs = {}, uses = {}, m;
    DEF_RE.lastIndex = 0;
    while ((m = DEF_RE.exec(text))) {
      var n = getName(m[1]);
      if (n) (defs[n] = defs[n] || []).push(norm(m[2]));
    }
    USE_RE.lastIndex = 0;
    while ((m = USE_RE.exec(text))) {
      var u = getName(m[1]);
      if (u) uses[u] = (uses[u] || 0) + 1;
    }
    return { defs: defs, uses: uses };
  }

  // Повертає план: renames [{from,to,why}], unresolved [name], duplicates [name]
  function analyze(text) {
    var c = collect(text), defs = c.defs, uses = c.uses;
    var renames = [], unresolved = [], duplicates = [];
    var all = {};
    Object.keys(defs).concat(Object.keys(uses)).forEach(function (k) { all[k] = true; });

    // 1) Визначення "x2" з тим самим текстом, що й "x" → зайва копія
    Object.keys(defs).forEach(function (n) {
      var m = /^(.*?)(\d{1,2})$/.exec(n);
      if (!m || !m[1]) return;
      var base = m[1];
      if (defs[base] && defs[base].some(function (t) { return defs[n].indexOf(t) !== -1; })) {
        renames.push({ from: n, to: base, why: 'копія визначення «' + base + '»' });
      }
    });
    var renamed = {};
    renames.forEach(function (r) { renamed[r.from] = true; });

    // 2) Коротке посилання на неіснуюче ім'я
    Object.keys(uses).forEach(function (n) {
      if (defs[n] || renamed[n]) return;
      // а) "x2" → "x", якщо "x" визначено
      var cands = [];
      for (var k = 1; k <= 2; k++) {
        var base = n.slice(0, -k);
        if (base && /^\d+$/.test(n.slice(-k)) && defs[base]) cands.push(base);
      }
      if (cands.length === 1) { renames.push({ from: n, to: cands[0], why: 'зайва цифра в кінці' }); return; }
      // б) використано "x", а визначено лише "x2" → перейменувати визначення
      var longer = Object.keys(defs).filter(function (d) {
        return d.length > n.length && d.indexOf(n) === 0 && /^\d{1,2}$/.test(d.slice(n.length)) && !renamed[d];
      });
      if (longer.length === 1) { renames.push({ from: longer[0], to: n, why: 'визначення отримало зайву цифру' }); renamed[longer[0]] = true; return; }
      unresolved.push(n);
    });

    // 3) Одне ім'я визначено кілька разів з різним текстом
    Object.keys(defs).forEach(function (n) {
      var uniq = defs[n].filter(function (t, i, a) { return a.indexOf(t) === i; });
      if (uniq.length > 1) duplicates.push(n);
    });
    return { renames: renames, unresolved: unresolved, duplicates: duplicates };
  }

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function apply(text, renames) {
    var out = text;
    renames.forEach(function (r) {
      var nameAttr = new RegExp('(\\bname\\s*=\\s*)(["\']?)' + esc(r.from) + '\\2(?=[\\s/>])', 'gi');
      if (r.why.indexOf('копія') === 0) {
        // повну копію замінюємо на коротке посилання
        var def = new RegExp('<ref\\b[^>]*?\\bname\\s*=\\s*(["\']?)' + esc(r.from) + '\\1(?=[\\s/>])[^>]*?(?<!/)>[\\s\\S]*?</ref\\s*>', 'gi');
        out = out.replace(def, '<ref name="' + r.to + '" />');
      }
      out = out.replace(new RegExp('<ref\\b[^>]*>', 'gi'), function (tag) {
        return tag.replace(nameAttr, function (_, pre, q) { return pre + (q || '"') + r.to + (q || '"'); });
      });
    });
    // Якщо після заміни те саме визначення лишилося двічі — друге робимо коротким
    var seen = {};
    out = out.replace(DEF_RE, function (whole, attrs, body) {
      var n = getName(attrs);
      if (!n) return whole;
      var key = n + '\u0000' + norm(body);
      if (seen[key]) return '<ref name="' + n + '" />';
      seen[key] = true;
      return whole;
    });
    return out;
  }

  return { analyze: analyze, apply: apply };
})();

if (typeof mw !== 'undefined') {
  mw.loader.using(['mediawiki.util']).then(function () {
    $(function () {
      var $box = $('#wpTextbox1');
      if (!$box.length) return;

      function renderReport(done, plan) {
        $('#rnf-report').remove();
        var $r = $('<div id="rnf-report" style="margin:6px 0;padding:8px;border:1px solid #c8ccd1;background:#f8f9fa;font-size:90%"></div>');
        if (done.length) {
          $r.append('<b>Виправлено (' + done.length + '):</b>');
          var $ul = $('<ul style="margin:4px 0 8px 1.5em"></ul>');
          done.forEach(function (r) { $ul.append($('<li>').text(r.from + ' → ' + r.to + ' (' + r.why + ')')); });
          $r.append($ul);
        }
        if (plan.unresolved.length) {
          $r.append('<b style="color:#b32424">Примітки без тексту — додайте повний опис вручну (' + plan.unresolved.length + '):</b>');
          var $u = $('<ul style="margin:4px 0 8px 1.5em;color:#b32424"></ul>');
          plan.unresolved.sort().forEach(function (n) { $u.append($('<li>').text(n)); });
          $r.append($u);
        }
        if (plan.duplicates.length) {
          $r.append('<b style="color:#ac6600">Одне ім\'я — різний текст (' + plan.duplicates.length + '):</b>');
          var $d = $('<ul style="margin:4px 0 0 1.5em;color:#ac6600"></ul>');
          plan.duplicates.sort().forEach(function (n) { $d.append($('<li>').text(n)); });
          $r.append($d);
        }
        if (!done.length && !plan.unresolved.length && !plan.duplicates.length) {
          $r.append('<div style="color:#14866d">Проблем із примітками не знайдено ✔</div>');
        }
        $box.before($r);
      }

      function run() {
        var text = $box.val();
        var plan = RefNameFix.analyze(text);
        var done = [];
        if (plan.renames.length) {
          var msg = 'Виправити ці ' + plan.renames.length + ' назв(и) приміток?\n\n' +
            plan.renames.map(function (r) { return r.from + ' → ' + r.to + '  (' + r.why + ')'; }).join('\n');
          if (confirm(msg)) {
            $box.val(RefNameFix.apply(text, plan.renames));
            done = plan.renames;
          }
        }
        // звіт будуємо за станом тексту після виправлень
        renderReport(done, RefNameFix.analyze($box.val()));
      }

      $('<button type="button" style="margin:4px 0 4px 6px">🔧 Примітки</button>').on('click', run).insertBefore($box);
    });
  });
}

if (typeof module !== 'undefined') module.exports = RefNameFix;
