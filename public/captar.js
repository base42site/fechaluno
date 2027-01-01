(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }

  var slug = '';
  var m = window.location.pathname.match(/\/c\/([a-z0-9-]+)\/?$/i);
  if (m) slug = m[1].toLowerCase();
  var trainer = null;

  function showBroken() {
    $('capForm').hidden = true;
    $('capSuccess').hidden = true;
    $('capBroken').hidden = false;
    $('capSub').hidden = true;
    $('capError').textContent = '';
    document.title = 'Link não encontrado';
  }

  if (!slug) {
    showBroken();
    return;
  }

  fetch('/api/public/trainer/' + encodeURIComponent(slug))
    .then(function (res) {
      if (!res.ok) throw new Error('not found');
      return res.json();
    })
    .then(function (data) {
      trainer = data;
      var first = firstName(trainer.name);
      document.title = 'Quero treinar com ' + trainer.name;
      $('capTitle').innerHTML = 'Bora começar a <em>treinar</em>?';
      $('capSub').textContent = 'Preencha em 20 segundos. ' + first + ' te chama no WhatsApp.';
      $('brandLine').textContent = 'Quero treinar com ' + first;
    })
    .catch(showBroken);

  $('capForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('capError');
    err.textContent = '';

    var name = $('capName').value.trim();
    var phone = $('capPhone').value.trim();
    var goal = $('capGoal').value;
    var note = $('capNote').value.trim();

    if (!name) { err.textContent = 'Digite seu nome.'; $('capName').focus(); return; }
    if (digits(phone).length < 10) { err.textContent = 'Digite seu WhatsApp com DDD.'; $('capPhone').focus(); return; }
    if (!goal) { err.textContent = 'Escolha seu objetivo.'; $('capGoal').focus(); return; }
    if (!trainer) { err.textContent = 'Não foi possível enviar. Recarregue a página.'; return; }

    var btn = $('capBtn');
    btn.disabled = true;
    btn.dataset.label = btn.textContent;
    btn.textContent = 'Enviando…';

    fetch('/api/public/leads/' + encodeURIComponent(slug), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, phone: phone, goal: goal, note: note })
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || 'Não foi possível enviar. Tente novamente.');
          return data;
        });
      })
      .then(function () {
        var first = firstName(trainer.name);
        $('capForm').hidden = true;
        $('capSuccess').hidden = false;
        $('capSuccessTitle').textContent = 'Recebido, ' + firstName(name) + '!';
        $('capSuccessText').textContent = first + ' já recebeu seu contato e vai te chamar no WhatsApp. Fica de olho nas mensagens.';

        var wa = digits(trainer.whatsapp);
        if (wa) {
          if (wa.length === 10 || wa.length === 11) wa = '55' + wa;
          var text = 'Oi ' + first + '! Acabei de preencher seu link. Quero treinar com você.';
          var link = $('capWa');
          link.setAttribute('href', 'https://wa.me/' + wa + '?text=' + encodeURIComponent(text));
          link.hidden = false;
        }
        $('capSub').hidden = true;
      })
      .catch(function (ex) {
        err.textContent = ex.message;
      })
      .finally(function () {
        btn.disabled = false;
        if (btn.dataset.label) btn.textContent = btn.dataset.label;
      });
  });
})();
