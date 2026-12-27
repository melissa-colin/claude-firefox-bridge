'use strict';

// Which sites are off limits, and what is hidden before anything leaves Firefox.
// Used by the background page, the content script and the tests.

(() => {
  const DEFAULT_BLOCKED = [
    // Banks, payment, crypto
    'bnpparibas', 'bnpparibas.net', 'credit-agricole.fr', 'societegenerale.fr', 'sg.fr', 'lcl.fr', 'labanquepostale.fr',
    'caisse-epargne.fr', 'banquepopulaire.fr', 'creditmutuel.fr', 'cic.fr', 'boursobank.com', 'boursorama.com',
    'fortuneo.fr', 'hellobank.fr', 'monabanq.com', 'bforbank.com', 'revolut.com', 'n26.com', 'wise.com', 'qonto.com',
    'lydia-app.com', 'sumeria.eu', 'paypal.com', 'js.stripe.com', 'checkout.stripe.com', 'adyen.com',
    'binance.com', 'coinbase.com', 'kraken.com',
    // Administration, health
    'impots.gouv.fr', 'franceconnect.gouv.fr', 'ameli.fr', 'caf.fr', 'monespacesante.fr', 'doctolib.fr',
    // Password managers
    'bitwarden.com', '1password.com', 'lastpass.com', 'dashlane.com', 'pass.proton.me',
  ];

  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return ''; }
  }

  function isBlocked(url, list) {
    const host = hostOf(url);
    return !!host && list.some((d) => host === d || host.endsWith('.' + d));
  }

  // One site per line: accepts "https://www.example.com/path", "*.example.com" and "example.com".
  function parseList(text) {
    const out = new Set();
    for (const raw of String(text).split(/[\s,]+/)) {
      const s = raw.trim().toLowerCase().replace(/^\*\./, '');
      if (!s) continue;
      const host = hostOf(/^[a-z]+:\/\//.test(s) ? s : `https://${s}`);
      if (host) out.add(host);
    }
    return [...out];
  }

  function luhn(digits) {
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    return sum % 10 === 0;
  }

  const CARD = /^(?:4\d{12}(?:\d{3})?(?:\d{3})?|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|6(?:011|5\d\d)\d{12})$/;

  function isIban(s) {
    if (s.length < 15 || s.length > 34) return false;
    let rest = 0;
    for (const c of s.slice(4) + s.slice(0, 4)) {
      for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
    }
    return rest === 1;
  }

  function redactText(text) {
    return String(text)
      .replace(/\b[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]{4}){2,7}(?:[ \u00a0]?[A-Z0-9]{1,3})?\b/g, (m) => {
        // The last group may be the next word: try without it too.
        const compact = m.replace(/[ \u00a0]/g, '');
        if (isIban(compact)) return '[IBAN masqué]';
        const parts = m.split(/[ \u00a0]/);
        for (let n = parts.length - 1; n > 2; n--) {
          if (isIban(parts.slice(0, n).join(''))) return `[IBAN masqué] ${parts.slice(n).join(' ')}`;
        }
        return m;
      })
      .replace(/(?<![\d.])\d(?:[ \u00a0-]?\d){12,18}(?!\d)/g, (m) => {
        const digits = m.replace(/\D/g, '');
        return CARD.test(digits) && luhn(digits) ? '[carte masquée]' : m;
      });
  }

  function redactDeep(v) {
    if (typeof v === 'string') return redactText(v);
    if (Array.isArray(v)) return v.map(redactDeep);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x)]));
    return v;
  }

  const SECRET_PARAM = /token|secret|pass|pwd|^pw$|api[-_]?key|^key$|auth|session|^sid$|signature|^sig$|^code$|credential|jwt|otp/i;

  // For the network log: hides credentials in URLs.
  function redactUrl(url) {
    let u;
    try { u = new URL(url); } catch { return clip(url, 300); }
    if (u.protocol === 'data:' || u.protocol === 'blob:') return clip(url, 60);
    if (u.username || u.password) { u.username = ''; u.password = ''; }
    for (const k of new Set(u.searchParams.keys())) if (SECRET_PARAM.test(k)) u.searchParams.set(k, 'HIDDEN');
    if (/[=&]/.test(u.hash)) u.hash = '';
    return clip(redactText(u.href), 500);
  }

  // For page addresses, which Claude needs whole: only hides passwords (badly made login forms).
  function hidePasswords(url) {
    return String(url).replace(/([?&#;][^=&#;]*(?:pass|pwd|pw)[^=&#;]*=)[^&#;]*/gi, '$1HIDDEN').replace(/^(https?:\/\/)[^/?#@]*@/i, '$1');
  }

  // For console messages, where secrets have no fixed place.
  function redactLog(text) {
    return redactText(text)
      .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[jeton masqué]')
      .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [masqué]')
      .replace(/https?:\/\/[^\s"'<>)]+/g, (m) => redactUrl(m));
  }

  function clip(s, max) {
    s = String(s);
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  const Policy = { DEFAULT_BLOCKED, hostOf, isBlocked, parseList, redactText, redactDeep, redactUrl, hidePasswords, redactLog, clip };
  if (typeof module !== 'undefined' && module.exports) module.exports = Policy;
  else globalThis.Policy = Policy;
})();
