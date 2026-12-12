export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmt(n) {
  n = Math.floor(n);
  const a = Math.abs(n);
  if (a < 10000) return String(n);
  if (a < 1e6) return (n / 1000).toFixed(a < 100000 ? 1 : 0) + 'K';
  if (a < 1e9) return (n / 1e6).toFixed(a < 1e7 ? 2 : 1) + 'M';
  return (n / 1e9).toFixed(2) + 'B';
}

export function fmtTime(sec) {
  sec = Math.max(0, Math.ceil(sec));
  if (sec < 60) return sec + 's';
  const m = Math.floor(sec / 60), s = sec % 60;
  if (m < 60) return m + 'm' + (s ? ' ' + String(s).padStart(2, '0') + 's' : '');
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 24) return h + 'h ' + String(mm).padStart(2, '0') + 'm';
  const d = Math.floor(h / 24);
  return d + 'd ' + (h % 24) + 'h';
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// Make `target`'s contents match `html` by patching the nodes already there instead of
// rebuilding them. Scroll positions, focused inputs and fingers mid-scroll all survive.
export function morph(target, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  patchChildren(target, t.content);
}

function sameKind(o, n) {
  if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) return false;
  return o.nodeType !== 1 || o.getAttribute('data-key') === n.getAttribute('data-key');
}

function patchChildren(oldParent, newParent) {
  const oldKids = [...oldParent.childNodes];
  const newKids = [...newParent.childNodes];
  for (let i = 0; i < newKids.length; i++) {
    const o = oldKids[i], n = newKids[i];
    if (!o) { oldParent.appendChild(n); continue; }
    if (!sameKind(o, n)) { oldParent.replaceChild(n, o); continue; }
    if (o.nodeType !== 1) {
      if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue;
      continue;
    }
    for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
    for (const a of n.attributes) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
    if (o.nodeName === 'INPUT' || o.nodeName === 'TEXTAREA') {
      if (document.activeElement !== o && n.hasAttribute('value') && o.value !== n.getAttribute('value')) o.value = n.getAttribute('value');
      continue;
    }
    if (o.nodeName === 'CANVAS') continue;
    patchChildren(o, n);
  }
  for (let i = newKids.length; i < oldKids.length; i++) oldKids[i].remove();
}
