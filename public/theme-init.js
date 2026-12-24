// Synchronous anti-FOUC theme, canvas tone, accent & font-size bootstrap (MV3 CSP compliant).
(function () {
  var PRESETS = ['amber', 'terracotta', 'sage', 'cobalt', 'lavender', 'monochrome'];
  var TONES = ['crisp', 'soft'];
  var SIZES = ['sm', 'md', 'lg', 'xl'];
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;

  function channelLum(c255) {
    var c = c255 / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function relLum(rgb) {
    return 0.2126 * channelLum(rgb[0]) + 0.7152 * channelLum(rgb[1]) + 0.0722 * channelLum(rgb[2]);
  }

  function contrastRatio(l1, l2) {
    var lighter = l1 > l2 ? l1 : l2;
    var darker = l1 > l2 ? l2 : l1;
    return (lighter + 0.05) / (darker + 0.05);
  }

  function rgbToHex(rgb) {
    var out = '#';
    for (var i = 0; i < 3; i++) {
      var n = Math.max(0, Math.min(255, Math.round(rgb[i])));
      var h = n.toString(16);
      out += h.length === 1 ? '0' + h : h;
    }
    return out;
  }

  function computeCustomAccentTokens(hex, resolvedTheme) {
    var rgb = [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
    ];
    var lum = relLum(rgb);
    var darkInkLum = relLum([20, 20, 22]);
    var darkSurfaceLum = relLum([28, 28, 31]);

    var contrast =
      contrastRatio(1, lum) >= contrastRatio(lum, darkInkLum) ? '#ffffff' : '#141416';

    var bgLum = resolvedTheme === 'dark' ? darkSurfaceLum : 1;
    if (contrastRatio(lum, bgLum) >= 4.5) {
      return { contrast: contrast, text: hex };
    }

    var target = resolvedTheme === 'dark' ? [255, 255, 255] : [0, 0, 0];
    var lo = 0;
    var hi = 1;
    var best = target;
    for (var i = 0; i < 12; i++) {
      var mid = (lo + hi) / 2;
      var cand = [
        Math.round(rgb[0] + (target[0] - rgb[0]) * mid),
        Math.round(rgb[1] + (target[1] - rgb[1]) * mid),
        Math.round(rgb[2] + (target[2] - rgb[2]) * mid),
      ];
      if (contrastRatio(relLum(cand), bgLum) >= 4.5) {
        best = cand;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return { contrast: contrast, text: rgbToHex(best) };
  }

  try {
    var root = document.documentElement;
    var themePref = localStorage.getItem('puncta_theme') || 'system';
    var resolvedTheme = themePref;
    if (themePref === 'system') {
      resolvedTheme =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    }
    if (resolvedTheme !== 'dark' && resolvedTheme !== 'light') {
      resolvedTheme = 'light';
    }
    root.dataset.theme = resolvedTheme;

    var tone = localStorage.getItem('puncta_tone') || 'crisp';
    root.dataset.tone = TONES.indexOf(tone) !== -1 ? tone : 'crisp';

    var fontSize = localStorage.getItem('puncta_font_size') || 'md';
    root.dataset.fontSize = SIZES.indexOf(fontSize) !== -1 ? fontSize : 'md';

    var accent = localStorage.getItem('puncta_accent') || 'amber';
    if (PRESETS.indexOf(accent) !== -1) {
      root.dataset.accent = accent;
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-contrast');
      root.style.removeProperty('--accent-text');
    } else if (HEX_RE.test(accent)) {
      var tokens = computeCustomAccentTokens(accent, resolvedTheme);
      root.dataset.accent = 'custom';
      root.style.setProperty('--accent', accent);
      root.style.setProperty('--accent-contrast', tokens.contrast);
      root.style.setProperty('--accent-text', tokens.text);
    } else {
      root.dataset.accent = 'amber';
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-contrast');
      root.style.removeProperty('--accent-text');
    }
  } catch (_) {
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.tone = 'crisp';
    document.documentElement.dataset.fontSize = 'md';
    document.documentElement.dataset.accent = 'amber';
  }
})();
