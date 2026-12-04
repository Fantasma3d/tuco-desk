'use strict';
// Equalizador do Tuco Desk: bandas, presets e a conta da curva.
// O mesmo arquivo roda no celular (desenha a curva) e no PC (calcula o pré-ganho e escreve o filtro do Equalizer APO).
(function (root) {
  // 6 bandas como as do Spotify, com o médio em 310 Hz (meio da faixa 280–350 Hz)
  const BANDS = [
    { f: 60, type: 'PK', q: 0.9, label: '60' },
    { f: 150, type: 'PK', q: 1.0, label: '150' },
    { f: 310, type: 'PK', q: 1.2, label: '310' },
    { f: 1000, type: 'PK', q: 1.0, label: '1k' },
    { f: 3000, type: 'PK', q: 1.0, label: '3k' },
    { f: 10000, type: 'HSC', q: 0.7, label: '10k' },
  ];
  const MAX_DB = 12;
  const PRESETS = [
    { id: 'flat', name: 'Plano', gains: [0, 0, 0, 0, 0, 0] },
    { id: 'grave-medio', name: 'Grave + Médio', gains: [3, 3, 3.5, 1, 0, 0] },
    { id: 'grave', name: 'Mais grave', gains: [6, 4, 1, 0, 0, 0] },
    { id: 'vocal', name: 'Vocal', gains: [-2, -1, 1, 3, 3, 1] },
    { id: 'brilho', name: 'Agudos', gains: [0, 0, 0, 1, 3, 5] },
    { id: 'noite', name: 'Noite', gains: [-4, -2, 0, 1, 1, -2] },
  ];

  // filtros biquad do "Audio EQ Cookbook" (os mesmos que o Equalizer APO usa)
  function coeffs(b, gain, fs) {
    const A = Math.pow(10, gain / 40), w0 = 2 * Math.PI * b.f / fs, c = Math.cos(w0), al = Math.sin(w0) / (2 * b.q);
    if (b.type === 'PK') return [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
    const s = 2 * Math.sqrt(A) * al;
    if (b.type === 'LSC') return [A * ((A + 1) - (A - 1) * c + s), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - s),
      (A + 1) + (A - 1) * c + s, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - s];
    return [A * ((A + 1) + (A - 1) * c + s), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - s),
      (A + 1) - (A - 1) * c + s, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - s];
  }
  function magDb(k, f, fs) {
    const w = 2 * Math.PI * f / fs, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = k[0] + k[1] * c1 + k[2] * c2, ni = -(k[1] * s1 + k[2] * s2);
    const dr = k[3] + k[4] * c1 + k[5] * c2, di = -(k[4] * s1 + k[5] * s2);
    return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
  }
  // curva somada de todas as bandas em `n` pontos de 20 Hz a 20 kHz (escala log)
  function curve(gains, n = 96, fs = 48000) {
    const ks = BANDS.map((b, i) => coeffs(b, gains[i] || 0, fs));
    const out = [];
    for (let i = 0; i < n; i++) {
      const f = 20 * Math.pow(1000, i / (n - 1));
      out.push([f, ks.reduce((s, k) => s + magDb(k, f, fs), 0)]);
    }
    return out;
  }
  // pré-ganho negativo do tamanho do maior pico: o som nunca estoura (clipping)
  function preamp(gains) { return -Math.max(0, ...curve(gains, 200).map((p) => p[1])); }
  function clean(gains) {
    return BANDS.map((_, i) => {
      const g = Number(Array.isArray(gains) ? gains[i] : 0);
      return Number.isFinite(g) ? Math.round(Math.max(-MAX_DB, Math.min(MAX_DB, g)) * 2) / 2 : 0;
    });
  }
  function presetOf(gains) { const p = PRESETS.find((x) => x.gains.every((g, i) => g === gains[i])); return p ? p.id : 'custom'; }
  // texto do filtro no formato do Equalizer APO
  function apoConfig(gains, enabled) {
    const lines = ['# Tuco Desk: gerado automaticamente pelo app. Mude pelo celular, não por aqui.'];
    if (!enabled) return lines.concat('# equalizador desligado', '').join('\r\n');
    lines.push(`Preamp: ${preamp(gains).toFixed(1)} dB`);
    BANDS.forEach((b, i) => lines.push(`Filter: ON ${b.type} Fc ${b.f} Hz Gain ${gains[i].toFixed(1)} dB Q ${b.q}`));
    return lines.concat('').join('\r\n');
  }

  const EQ = { BANDS, PRESETS, MAX_DB, curve, preamp, clean, presetOf, apoConfig };
  if (typeof module === 'object' && module.exports) module.exports = EQ; else root.TucoEQ = EQ;
})(this);
