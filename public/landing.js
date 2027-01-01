(function () {
  'use strict';

  var config = window.FECHA_CONFIG || {};
  var Pix = window.FechaPix || {};
  var whatsapp = String(config.whatsapp || '').replace(/\D/g, '');
  // aceita numero brasileiro com DDD sem o DDI: completa o 55 (wa.me exige o codigo do pais)
  if (whatsapp.length === 10 || whatsapp.length === 11) whatsapp = '55' + whatsapp;
  var pix = config.pix || {};
  var pixKeyRaw = String(pix.key || '').trim();
  var pixKey = pix.normalizePixKey ? pix.normalizePixKey(pixKeyRaw) : pixKeyRaw;
  var pixName = String(pix.name || '').trim();
  var pixBank = String(pix.bank || '').trim();
  var pixCity = String(pix.city || '').trim() || 'BRASIL';
  var amount = Number(pix.amount);
  if (!isFinite(amount) || amount <= 0) amount = 97;
  var hasPix = Boolean(pixKey && pixName && Pix.buildPixCode);

  function $(id) { return document.getElementById(id); }

  function formatKey(k) {
    var d = String(k || '').replace(/\D/g, '');
    if (/^\d{14}$/.test(d)) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    if (/^\d{11}$/.test(d)) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    return k;
  }

  function waLink(text) {
    return whatsapp ? 'https://wa.me/' + whatsapp + '?text=' + encodeURIComponent(text) : '';
  }

  function showToast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast.t);
    showToast.t = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); });
    }
    legacyCopy(text);
    return Promise.resolve();
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignora */ }
    document.body.removeChild(ta);
  }

  // ---------- WhatsApp geral ----------
  var generalWa = waLink('Olá! Quero o acesso de fundador do FechaAluno por R$ 97/ano.');
  document.querySelectorAll('[data-wa]').forEach(function (el) {
    if (generalWa) {
      el.setAttribute('href', generalWa);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener');
      el.hidden = false;
    }
  });

  // ---------- textos do Pix vindos do config.js ----------
  var keyLabel = formatKey(pixKeyRaw) || formatKey(pixKey);
  var amountLabel = 'R$ ' + amount.toLocaleString('pt-BR', { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
  if ($('payKey')) $('payKey').textContent = keyLabel;
  if ($('payName')) $('payName').textContent = pixName;
  if ($('payBank')) $('payBank').textContent = pixBank || '—';
  document.querySelectorAll('[data-pay-price]').forEach(function (el) { el.textContent = amountLabel; });
  if ($('payTitle')) $('payTitle').textContent = 'Pagar ' + amountLabel + ' com Pix';

  var pixLine = '';
  if (hasPix) {
    pixLine = 'Pagamento via Pix' + (keyLabel ? ' para CNPJ ' + keyLabel : '') + (pixBank ? ' · ' + (pixBank.indexOf('Banco') === 0 ? pixBank : 'Banco ' + pixBank) : '') + (pixName ? ' · ' + pixName : '') + '.';
  }
  document.querySelectorAll('[data-pix-line]').forEach(function (el) {
    if (pixLine) el.textContent = pixLine;
    else el.hidden = true;
  });

  var receiptWa = waLink('Olá! Acabei de pagar o FechaAluno (' + amountLabel + '/ano) via Pix. Segue o comprovante para liberar meu acesso.');
  var payWhats = $('btnPayWhats');
  if (payWhats) {
    if (receiptWa) {
      payWhats.setAttribute('href', receiptWa);
      payWhats.hidden = false;
    }
    var step2 = $('payStep2');
    var note = $('payWaNote');
    if (!receiptWa) {
      if (step2) step2.textContent = 'Guarde o comprovante do Pix.';
      if (note) note.textContent = 'O acesso é liberado após a confirmação do pagamento.';
    }
  }

  // ---------- modal de pagamento Pix ----------
  var overlay = $('payOverlay');
  var payCode = $('payCode');
  var payQr = $('payQr');
  var payQrMsg = $('payQrMsg');
  var payBuilt = false;
  var lastFocus = null;

  function buildPay() {
    if (payBuilt || !hasPix) return;
    payBuilt = true;
    var code = Pix.buildPixCode({ key: pixKey, name: pixName, city: pixCity, amount: amount });
    payCode.value = code;
    var src = Pix.qrDataUrl ? Pix.qrDataUrl(code, 4) : '';
    if (src) {
      payQr.onload = function () { payQr.hidden = false; payQrMsg.hidden = true; };
      payQr.onerror = function () {
        payQr.hidden = true;
        payQrMsg.hidden = false;
        payQrMsg.textContent = 'Não foi possível mostrar o QR aqui. Use o código copia e cola abaixo.';
      };
      payQr.src = src;
    } else {
      payQr.hidden = true;
      payQrMsg.hidden = false;
      payQrMsg.textContent = 'Use o código copia e cola abaixo para pagar.';
    }
  }

  function openPay() {
    if (!overlay) return;
    buildPay();
    lastFocus = document.activeElement;
    overlay.hidden = false;
    document.body.classList.add('modal-open');
    if ($('btnCopyPay')) $('btnCopyPay').focus();
  }

  function closePay() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.body.classList.remove('modal-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  // botões de compra
  document.querySelectorAll('[data-checkout]').forEach(function (el) {
    el.addEventListener('click', function (e) {
      if (hasPix && overlay) {
        e.preventDefault();
        openPay();
        return;
      }
      if (generalWa) {
        el.setAttribute('href', generalWa);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener');
        return;
      }
      el.setAttribute('href', '#preco');
    });
  });

  if (overlay) {
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closePay(); });
    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-close');
        if (id === 'payOverlay') closePay();
      });
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePay(); });
  }

  if ($('btnCopyPay')) {
    $('btnCopyPay').addEventListener('click', function () {
      if (!payCode || !payCode.value) return;
      copyText(payCode.value).then(function () { showToast('Código Pix copiado.'); });
    });
  }
  if (payCode) payCode.addEventListener('focus', function () { payCode.select(); });

  // ano no rodapé
  var year = $('year');
  if (year) year.textContent = String(new Date().getFullYear());

  // animação suave ao rolar
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var items = document.querySelectorAll('.reveal');
  if (!reduce && 'IntersectionObserver' in window && items.length) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    );
    items.forEach(function (el) { io.observe(el); });
  } else {
    items.forEach(function (el) { el.classList.add('in'); });
  }
})();
