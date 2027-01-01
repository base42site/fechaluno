(function () {
  'use strict';

  var config = window.FECHA_CONFIG || {};
  var checkoutUrl = String(config.checkoutUrl || '').trim();
  var whatsapp = String(config.whatsapp || '').replace(/\D/g, '');
  var waMessage = encodeURIComponent('Ola! Quero o acesso de fundador do FechaAluno por R$ 97/ano.');
  var waLink = whatsapp ? 'https://wa.me/' + whatsapp + '?text=' + waMessage : '';

  // botões de compra
  document.querySelectorAll('[data-checkout]').forEach(function (el) {
    if (checkoutUrl) {
      el.setAttribute('href', checkoutUrl);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener');
    } else if (waLink) {
      el.setAttribute('href', waLink);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener');
    } else {
      // sem gateway configurado ainda: leva para a seção de preço
      el.setAttribute('href', '#preco');
    }
  });

  // links de WhatsApp
  document.querySelectorAll('[data-wa]').forEach(function (el) {
    if (waLink) {
      el.setAttribute('href', waLink);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener');
      el.hidden = false;
    }
  });

  // ano no rodapé
  var year = document.getElementById('year');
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
    items.forEach(function (el) {
      io.observe(el);
    });
  } else {
    items.forEach(function (el) {
      el.classList.add('in');
    });
  }
})();
