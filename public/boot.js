'use strict';
// aplica as preferências antes de desenhar (sem piscar o tema errado)
try { const p = JSON.parse(localStorage.getItem('prefs') || '{}'); const c = document.documentElement.classList;
  c.add('theme-' + (p.theme || 'glass'), 'blur-' + (p.blur || 'full'), 'anim-' + (p.anim || 'full'), 'corners-' + (p.corners || 'g2'));
  if (p.backdrop === false) c.add('no-backdrop'); } catch (_) { /* */ }
