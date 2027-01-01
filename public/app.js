(function () {
  'use strict';

  var STAGES = [
    { id: 'novo', label: 'Novo', full: 'Novo' },
    { id: 'em_contato', label: 'Em contato', full: 'Em contato' },
    { id: 'avaliacao', label: 'Avaliação', full: 'Avaliação marcada' },
    { id: 'matriculado', label: 'Matriculado', full: 'Matriculado' },
    { id: 'perdido', label: 'Perdido', full: 'Perdido' }
  ];
  var STAGE_LABEL = {};
  STAGES.forEach(function (s) { STAGE_LABEL[s.id] = s.full; });
  var OPEN_STAGES = { novo: 1, em_contato: 1, avaliacao: 1 };
  var DAY = 86400000;

  var user = null;
  var leads = [];
  var filter = 'todos';
  var pixLead = null;
  var requiresCode = false;
  var pixTimer = null;
  var toastTimer = null;

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: {} };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch('/api' + path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'Algo deu errado. Tente novamente.');
        return data;
      });
    });
  }

  // ---------- utilidades ----------
  function firstName(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }
  function initials(n) {
    var p = String(n || '').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '?';
    if (p.length === 1) return p[0].slice(0, 2).toUpperCase();
    return (p[0][0] + p[p.length - 1][0]).toUpperCase();
  }
  function avatarClass(name) {
    var h = 0;
    String(name || '').split('').forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; });
    return 'v' + ((h % 5) + 1);
  }
  function daysSince(ts) { return Math.floor((Date.now() - ts) / DAY); }
  function relDay(ts) {
    var d = daysSince(ts);
    if (d <= 0) return 'hoje';
    if (d === 1) return 'ontem';
    return 'há ' + d + ' dias';
  }
  function daysWithoutContact(lead) { return daysSince(lead.lastContactAt || lead.createdAt); }
  function needsContact(lead) {
    if (!OPEN_STAGES[lead.stage]) return false;
    return lead.lastContactAt ? daysSince(lead.lastContactAt) >= 2 : daysSince(lead.createdAt) >= 1;
  }
  function fmtMoney(n) {
    return Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  }
  function normalizePhone(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.length >= 12 && d.slice(0, 2) === '55') return d;
    if (d.length === 10 || d.length === 11) return '55' + d;
    return d;
  }
  function waMessageFor(lead) {
    var me = firstName(user.name);
    var name = firstName(lead.name);
    var msgs = {
      novo: 'Olá ' + name + ', tudo bem? Aqui é ' + me + '. Vi seu interesse em treinar comigo. Posso te explicar como funciona?',
      em_contato: 'Oi ' + name + ', tudo bem? Passando para retomar nossa conversa sobre os treinos. Ainda faz sentido para você?',
      avaliacao: 'Oi ' + name + ', confirmando nossa avaliação. Qualquer coisa me chama por aqui.',
      perdido: 'Oi ' + name + ', tudo bem? Passando para saber como você está. Se quiser retomar os treinos, estou por aqui.'
    };
    return msgs[lead.stage] || msgs.novo;
  }
  function waHref(lead) {
    var d = normalizePhone(lead.phone);
    var text = encodeURIComponent(waMessageFor(lead));
    return d ? 'https://wa.me/' + d + '?text=' + text : 'https://wa.me/?text=' + text;
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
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
  function showToast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  // ---------- auth ----------
  var authMode = 'login';

  function showAuth() {
    $('authScreen').hidden = false;
    $('appView').hidden = true;
    $('fabNew').hidden = true;
  }

  function showApp() {
    $('authScreen').hidden = true;
    $('appView').hidden = false;
    $('fabNew').hidden = false;
    renderAll();
  }

  function setAuthMode(mode) {
    authMode = mode;
    var isLogin = mode === 'login';
    $('tabLogin').classList.toggle('active', isLogin);
    $('tabSignup').classList.toggle('active', !isLogin);
    $('tabLogin').setAttribute('aria-selected', String(isLogin));
    $('tabSignup').setAttribute('aria-selected', String(!isLogin));
    $('loginForm').hidden = !isLogin;
    $('signupForm').hidden = isLogin;
    $('authTitle').textContent = isLogin ? 'Bem-vindo de volta' : 'Crie sua conta';
    $('authSub').textContent = isLogin
      ? 'Entre para ver quem precisa de resposta hoje.'
      : 'Leva 30 segundos. Depois é só colocar seu link na bio.';
    $('authError').textContent = '';
  }

  function setBusy(btn, busy, label) {
    btn.disabled = busy;
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = label || 'Aguarde…';
    } else if (btn.dataset.label) {
      btn.textContent = btn.dataset.label;
    }
  }

  $('tabLogin').addEventListener('click', function () { setAuthMode('login'); });
  $('tabSignup').addEventListener('click', function () { setAuthMode('signup'); });

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('authError');
    err.textContent = '';
    var email = $('loginEmail').value.trim();
    var password = $('loginPass').value;
    if (!email || !password) { err.textContent = 'Preencha e-mail e senha.'; return; }
    var btn = $('loginBtn');
    setBusy(btn, true, 'Entrando…');
    api('/login', { method: 'POST', body: { email: email, password: password } })
      .then(function (d) {
        user = d.user;
        $('loginPass').value = '';
        return api('/leads').then(function (ld) {
          leads = ld.leads || [];
          showApp();
        });
      })
      .catch(function (ex) { err.textContent = ex.message; })
      .finally(function () { setBusy(btn, false); });
  });

  $('signupForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('authError');
    err.textContent = '';
    var body = {
      name: $('suName').value.trim(),
      email: $('suEmail').value.trim(),
      password: $('suPass').value,
      accessCode: $('suCode').value.trim()
    };
    if (!body.name) { err.textContent = 'Digite seu nome.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { err.textContent = 'Digite um e-mail válido.'; return; }
    if (body.password.length < 6) { err.textContent = 'A senha precisa de pelo menos 6 caracteres.'; return; }
    if (requiresCode && !body.accessCode) { err.textContent = 'Digite o código de acesso que você recebeu após o pagamento.'; return; }
    var btn = $('signupBtn');
    setBusy(btn, true, 'Criando conta…');
    api('/signup', { method: 'POST', body: body })
      .then(function (d) {
        user = d.user;
        $('signupForm').reset();
        leads = [];
        showApp();
        showToast('Conta criada! Agora cadastre sua chave Pix nas configurações.');
        openSettings();
      })
      .catch(function (ex) { err.textContent = ex.message; })
      .finally(function () { setBusy(btn, false); });
  });

  $('btnLogout').addEventListener('click', function () {
    api('/logout', { method: 'POST' }).catch(function () {}).then(function () {
      user = null;
      leads = [];
      filter = 'todos';
      setAuthMode('login');
      showAuth();
    });
  });

  // ---------- render ----------
  function renderAll() {
    if (!user) return;
    renderHeader();
    renderStats();
    renderCaptureLink();
    renderToday();
    renderTabs();
    renderLeads();
  }

  function renderHeader() {
    $('userName').textContent = user.name;
    $('greeting').textContent = 'E aí, ' + firstName(user.name) + '.';
    var pending = leads.filter(needsContact).length;
    var open = leads.filter(function (l) { return OPEN_STAGES[l.stage]; }).length;
    var sub;
    if (!leads.length) sub = 'Cadastre quem já te chamou ou compartilhe seu link de captação.';
    else if (pending) sub = pending + (pending === 1 ? ' pessoa está esperando resposta.' : ' pessoas estão esperando resposta.');
    else if (open) sub = 'Ninguém esperando resposta. Bom trabalho.';
    else sub = 'Tudo em dia por aqui.';
    $('greetingSub').textContent = sub;
  }

  function renderStats() {
    var count = { novo: 0, em_contato: 0, avaliacao: 0, matriculado: 0, perdido: 0 };
    leads.forEach(function (l) { if (count[l.stage] != null) count[l.stage]++; });
    var decided = count.matriculado + count.perdido;
    var rate = decided ? Math.round((count.matriculado / decided) * 100) : 0;
    var cards = [
      { n: count.novo, label: 'Novos' },
      { n: count.em_contato + count.avaliacao, label: 'Em andamento' },
      { n: count.matriculado, label: 'Matriculados', hl: true },
      { n: rate + '%', label: 'Conversão' }
    ];
    $('stats').innerHTML = cards.map(function (c) {
      return '<div class="stat' + (c.hl ? ' hl' : '') + '"><b>' + esc(c.n) + '</b><span>' + esc(c.label) + '</span></div>';
    }).join('');
  }

  function captureUrl() {
    return window.location.origin + '/c/' + user.slug;
  }

  function renderCaptureLink() {
    $('captureLink').textContent = captureUrl();
    $('captureLinkWrap').title = captureUrl();
  }

  function renderToday() {
    var pend = leads.filter(needsContact).sort(function (a, b) {
      return daysWithoutContact(b) - daysWithoutContact(a);
    });
    var html = '<h3>Fale hoje</h3>';
    if (!leads.length) {
      html += '<p class="today-sub">Seus leads em aberto aparecem aqui.</p>';
      html += '<div class="today-empty">Você ainda não tem leads. Copie seu link de captação acima ou toque em “Novo lead” para cadastrar quem já te chamou.</div>';
      $('todayCard').innerHTML = html;
      return;
    }
    if (!pend.length) {
      html += '<p class="today-sub">Ninguém esperando resposta.</p>';
      html += '<div class="today-empty">Tudo respondido. Aproveite para mandar mensagem para quem está em avaliação e fechar a matrícula.</div>';
      $('todayCard').innerHTML = html;
      return;
    }
    html += '<p class="today-sub">' + (pend.length === 1 ? '1 pessoa está esperando' : pend.length + ' pessoas estão esperando') + ' sua resposta há mais tempo.</p>';
    html += '<div class="today-list">';
    pend.forEach(function (l) {
      var reason = l.lastContactAt
        ? STAGE_LABEL[l.stage] + ' · ' + daysWithoutContact(l) + ' dias sem contato'
        : 'Sem contato ainda · entrou ' + relDay(l.createdAt);
      var action = l.phone
        ? '<a class="btn btn-lime btn-sm" href="' + waHref(l) + '" target="_blank" rel="noopener">Chamar</a>'
        : '<button class="btn btn-lime btn-sm" type="button" data-edit="' + l.id + '">Ver lead</button>';
      html +=
        '<div class="today-item">' +
        '<span class="avatar ' + avatarClass(l.name) + '">' + esc(initials(l.name)) + '</span>' +
        '<div class="info"><strong>' + esc(l.name) + '</strong><small>' + esc(reason) + '</small></div>' +
        action +
        '<button class="today-done" type="button" data-touch="' + l.id + '" title="Marcar como respondido" aria-label="Marcar ' + esc(l.name) + ' como respondido">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' +
        '</button>' +
        '</div>';
    });
    html += '</div>';
    $('todayCard').innerHTML = html;
  }

  function renderTabs() {
    var count = { todos: leads.length, novo: 0, em_contato: 0, avaliacao: 0, matriculado: 0, perdido: 0 };
    leads.forEach(function (l) { if (count[l.stage] != null) count[l.stage]++; });
    var tabs = [{ id: 'todos', label: 'Todos' }].concat(STAGES.map(function (s) { return { id: s.id, label: s.label }; }));
    $('funnelTabs').innerHTML = tabs.map(function (t) {
      var active = filter === t.id;
      return '<button class="tab' + (active ? ' active' : '') + '" type="button" role="tab" aria-selected="' + active + '" data-filter="' + t.id + '">' +
        esc(t.label) + ' <b>' + count[t.id] + '</b></button>';
    }).join('');
  }

  function renderLeads() {
    var list = leads.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    if (filter !== 'todos') list = list.filter(function (l) { return l.stage === filter; });
    var el = $('leads');
    if (!list.length) {
      el.innerHTML = leads.length
        ? '<div class="empty"><strong>Nenhum lead nesta etapa.</strong>Mude a etapa de um lead no funil para vê-lo aqui.</div>'
        : '<div class="empty"><strong>Seu funil está vazio.</strong>Toque em “Novo lead” para cadastrar quem já te chamou no direct ou no WhatsApp.</div>';
      return;
    }
    el.innerHTML = list.map(function (l) {
      var meta = esc(l.source || 'Outro') + ' · entrou ' + relDay(l.createdAt);
      if (l.phone) meta += ' · ' + esc(l.phone);
      if (OPEN_STAGES[l.stage] && daysSince(l.lastContactAt || l.createdAt) >= 2) {
        meta += ' <span class="alert">· ' + daysWithoutContact(l) + ' dias sem contato</span>';
      }
      var goal = '';
      if (l.goal) goal += '<div><span>Objetivo:</span> ' + esc(l.goal) + '</div>';
      if (l.value) goal += '<div><span>Mensalidade:</span> R$ ' + esc(fmtMoney(l.value)) + '</div>';

      var opts = STAGES.map(function (s) {
        return '<option value="' + s.id + '"' + (s.id === l.stage ? ' selected' : '') + '>' + s.label + '</option>';
      }).join('');

      return '<article class="lead-card" data-id="' + l.id + '">' +
        '<div class="lead-top">' +
        '<span class="avatar ' + avatarClass(l.name) + '">' + esc(initials(l.name)) + '</span>' +
        '<div class="lead-id"><strong>' + esc(l.name) + '</strong><div class="lead-meta">' + meta + '</div></div>' +
        '<select class="stage-select s-' + l.stage + '" data-stage="' + l.id + '" aria-label="Etapa de ' + esc(l.name) + '">' + opts + '</select>' +
        '</div>' +
        (goal ? '<div class="lead-goal">' + goal + '</div>' : '') +
        (l.note ? '<div class="lead-note">' + esc(l.note) + '</div>' : '') +
        '<div class="lead-actions">' +
        (l.phone ? '<a class="btn btn-ink btn-sm" href="' + waHref(l) + '" target="_blank" rel="noopener">WhatsApp</a>' : '') +
        '<button class="btn btn-lime btn-sm" type="button" data-pix="' + l.id + '">Cobrar Pix</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" data-edit="' + l.id + '">Editar</button>' +
        '</div>' +
        '</article>';
    }).join('');
  }

  // ---------- fila de hoje & funil ----------
  $('todayCard').addEventListener('click', function (e) {
    var touchBtn = e.target.closest('[data-touch]');
    if (touchBtn) {
      touchLead(touchBtn.getAttribute('data-touch'));
      return;
    }
    var editBtn = e.target.closest('[data-edit]');
    if (editBtn) openLead(editBtn.getAttribute('data-edit'));
  });

  function touchLead(id) {
    api('/leads/' + id, { method: 'PATCH', body: { touch: true } })
      .then(function (d) {
        replaceLead(d.lead);
        renderAll();
        showToast('Contato registrado.');
      })
      .catch(function (ex) { showToast(ex.message); });
  }

  $('funnelTabs').addEventListener('click', function (e) {
    var tab = e.target.closest('[data-filter]');
    if (!tab) return;
    filter = tab.getAttribute('data-filter');
    renderTabs();
    renderLeads();
  });

  $('leads').addEventListener('click', function (e) {
    var pixBtn = e.target.closest('[data-pix]');
    if (pixBtn) {
      var lead = findLead(pixBtn.getAttribute('data-pix'));
      if (lead) openPix(lead);
      return;
    }
    var editBtn = e.target.closest('[data-edit]');
    if (editBtn) openLead(editBtn.getAttribute('data-edit'));
  });

  $('leads').addEventListener('change', function (e) {
    var sel = e.target.closest('[data-stage]');
    if (sel) changeStage(sel.getAttribute('data-stage'), sel.value);
  });

  function findLead(id) {
    for (var i = 0; i < leads.length; i++) if (leads[i].id === id) return leads[i];
    return null;
  }
  function replaceLead(updated) {
    for (var i = 0; i < leads.length; i++) {
      if (leads[i].id === updated.id) { leads[i] = updated; return; }
    }
    leads.unshift(updated);
  }

  function changeStage(id, stage) {
    var lead = findLead(id);
    if (!lead || lead.stage === stage) return;
    api('/leads/' + id, { method: 'PATCH', body: { stage: stage } })
      .then(function (d) {
        replaceLead(d.lead);
        renderAll();
        if (stage === 'matriculado') showToast('Aluno matriculado! Agora é só cobrar a primeira mensalidade.');
        else showToast('Etapa atualizada.');
      })
      .catch(function (ex) {
        renderAll();
        showToast(ex.message);
      });
  }

  // ---------- modal de lead ----------
  function ensureOption(select, value) {
    if (!value) return;
    var found = Array.prototype.some.call(select.options, function (o) { return o.value === value; });
    if (!found) {
      var o = document.createElement('option');
      o.value = value;
      o.textContent = value;
      select.appendChild(o);
    }
    select.value = value;
  }

  function openLead(id) {
    var lead = id ? findLead(id) : null;
    $('leadError').textContent = '';
    $('leadForm').reset();
    $('leadId').value = lead ? lead.id : '';
    $('leadModalTitle').textContent = lead ? 'Editar lead' : 'Novo lead';
    $('leadSaveBtn').textContent = lead ? 'Salvar alterações' : 'Adicionar lead';
    $('btnDeleteLead').hidden = !lead;
    $('leadName').value = lead ? lead.name : '';
    $('leadPhone').value = lead ? lead.phone || '' : '';
    ensureOption($('leadGoal'), lead ? lead.goal || '' : '');
    $('leadValue').value = lead && lead.value ? fmtMoney(lead.value) : '';
    $('leadStage').value = lead ? lead.stage : 'novo';
    ensureOption($('leadSource'), lead ? lead.source || 'Outro' : 'Instagram');
    $('leadNote').value = lead ? lead.note || '' : '';
    $('leadOverlay').hidden = false;
    setTimeout(function () { $('leadName').focus(); }, 30);
  }

  $('fabNew').addEventListener('click', function () { openLead(); });

  $('leadForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('leadId').value;
    var body = {
      name: $('leadName').value.trim(),
      phone: $('leadPhone').value.trim(),
      goal: $('leadGoal').value,
      value: $('leadValue').value,
      stage: $('leadStage').value,
      source: $('leadSource').value,
      note: $('leadNote').value.trim()
    };
    if (!body.name) { $('leadError').textContent = 'Digite o nome do lead.'; $('leadName').focus(); return; }
    var btn = $('leadSaveBtn');
    setBusy(btn, true, 'Salvando…');
    var req = id
      ? api('/leads/' + id, { method: 'PATCH', body: body })
      : api('/leads', { method: 'POST', body: body });
    req.then(function (d) {
      replaceLead(d.lead);
      $('leadOverlay').hidden = true;
      renderAll();
      showToast(id ? 'Lead atualizado.' : 'Lead adicionado ao funil.');
    }).catch(function (ex) {
      $('leadError').textContent = ex.message;
    }).finally(function () { setBusy(btn, false); });
  });

  $('btnDeleteLead').addEventListener('click', function () {
    var id = $('leadId').value;
    var lead = findLead(id);
    if (!lead) return;
    if (!window.confirm('Excluir ' + lead.name + '? Essa ação não pode ser desfeita.')) return;
    api('/leads/' + id, { method: 'DELETE' })
      .then(function () {
        leads = leads.filter(function (l) { return l.id !== id; });
        $('leadOverlay').hidden = true;
        renderAll();
        showToast('Lead excluído.');
      })
      .catch(function (ex) { $('leadError').textContent = ex.message; });
  });

  // ---------- Pix (BR Code estático) ----------
  function crc16(str) {
    var crc = 0xffff;
    for (var i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (var j = 0; j < 8; j++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) : crc << 1;
        crc &= 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }
  function emv(id, value) {
    return id + String(value.length).padStart(2, '0') + value;
  }
  function normalizePixKey(key) {
    var k = String(key || '').trim();
    if (/^[+\d][\d\s().-]*$/.test(k)) {
      var plus = k.charAt(0) === '+' ? '+' : '';
      return plus + k.replace(/\D/g, '');
    }
    return k;
  }
  function buildPixCode(opts) {
    var clean = function (s) {
      return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
    };
    var mai = emv('00', 'br.gov.bcb.pix') + emv('01', normalizePixKey(opts.key));
    var p = emv('00', '01') + emv('26', mai) + emv('52', '0000') + emv('53', '986');
    if (opts.amount > 0) p += emv('54', opts.amount.toFixed(2));
    p += emv('58', 'BR');
    p += emv('59', clean(opts.name).slice(0, 25) || 'RECEBEDOR');
    p += emv('60', clean(opts.city).slice(0, 15) || 'BRASIL');
    p += emv('62', emv('05', '***'));
    p += '6304';
    return p + crc16(p);
  }
  function parseAmount(v) {
    var s = String(v || '').replace(/[^\d.,]/g, '');
    if (!s) return 0;
    if (s.indexOf(',') !== -1) s = s.replace(/\./g, '').replace(',', '.');
    var n = Number(s);
    return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
  }

  function openPix(lead) {
    if (!user.pixKey) {
      showToast('Cadastre sua chave Pix nas configurações primeiro.');
      openSettings();
      return;
    }
    pixLead = lead;
    $('pixWho').innerHTML = 'Cobrança para <strong>' + esc(lead.name) + '</strong>';
    $('pixAmount').value = lead.value ? fmtMoney(lead.value) : '';
    $('pixOverlay').hidden = false;
    generatePix();
  }

  function generatePix() {
    var amount = parseAmount($('pixAmount').value);
    var codeEl = $('pixCode');
    var img = $('pixQr');
    var msg = $('pixQrMsg');
    var copyBtn = $('btnCopyPix');
    var waBtn = $('btnPixWhats');

    if (!pixLead || !user.pixKey) return;
    if (!amount) {
      codeEl.value = '';
      img.hidden = true;
      img.removeAttribute('src');
      msg.hidden = false;
      msg.textContent = 'Informe um valor para gerar o Pix.';
      copyBtn.disabled = true;
      waBtn.setAttribute('href', '#');
      return;
    }
    var code = buildPixCode({
      key: user.pixKey,
      name: user.pixName || user.name,
      city: user.city || 'BRASIL',
      amount: amount
    });
    codeEl.value = code;
    copyBtn.disabled = false;

    img.hidden = true;
    msg.hidden = false;
    msg.textContent = 'Gerando QR Code…';
    img.onload = function () { img.hidden = false; msg.hidden = true; };
    img.onerror = function () {
      img.hidden = true;
      msg.hidden = false;
      msg.textContent = 'Não foi possível carregar o QR aqui. Use o código copia e cola abaixo.';
    };
    img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=0&data=' + encodeURIComponent(code);

    var text = 'Oi ' + firstName(pixLead.name) + ', segue o Pix de R$ ' + fmtMoney(amount) + ' da sua mensalidade:\n\n' + code + '\n\nQualquer dúvida me chama.';
    var phone = normalizePhone(pixLead.phone);
    waBtn.setAttribute('href', 'https://wa.me/' + (phone || '') + '?text=' + encodeURIComponent(text));
  }

  $('pixAmount').addEventListener('input', function () {
    clearTimeout(pixTimer);
    pixTimer = setTimeout(generatePix, 160);
  });

  $('btnCopyPix').addEventListener('click', function () {
    var code = $('pixCode').value;
    if (!code) return;
    copyText(code).then(function () { showToast('Código Pix copiado.'); });
  });

  $('btnPixSettings').addEventListener('click', function () {
    $('pixOverlay').hidden = true;
    openSettings();
  });

  // ---------- configurações ----------
  function openSettings() {
    if (!user) return;
    $('settingsError').textContent = '';
    $('pwdError').textContent = '';
    $('pwdOk').hidden = true;
    $('pwdCurrent').value = '';
    $('pwdNext').value = '';
    $('setName').value = user.name || '';
    $('setSlug').value = user.slug || '';
    $('setWa').value = user.whatsapp || '';
    $('setPixKey').value = user.pixKey || '';
    $('setPixName').value = user.pixName || '';
    $('setCity').value = user.city || '';
    $('settingsOverlay').hidden = false;
  }

  $('btnSettings').addEventListener('click', openSettings);

  $('settingsForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('settingsError');
    err.textContent = '';
    var body = {
      name: $('setName').value.trim(),
      slug: $('setSlug').value.trim(),
      whatsapp: $('setWa').value.trim(),
      pixKey: $('setPixKey').value.trim(),
      pixName: $('setPixName').value.trim(),
      city: $('setCity').value.trim()
    };
    if (!body.name) { err.textContent = 'Digite seu nome.'; return; }
    if (!body.slug) { err.textContent = 'Digite um link de captação.'; return; }
    var btn = $('settingsSaveBtn');
    setBusy(btn, true, 'Salvando…');
    api('/me', { method: 'PATCH', body: body })
      .then(function (d) {
        user = d.user;
        $('settingsOverlay').hidden = true;
        renderAll();
        showToast('Configurações salvas.');
      })
      .catch(function (ex) { err.textContent = ex.message; })
      .finally(function () { setBusy(btn, false); });
  });

  // ---------- alterar senha ----------
  $('pwdForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('pwdError');
    var okMsg = $('pwdOk');
    err.textContent = '';
    okMsg.hidden = true;
    var current = $('pwdCurrent').value;
    var next = $('pwdNext').value;
    if (!current) { err.textContent = 'Digite sua senha atual.'; $('pwdCurrent').focus(); return; }
    if (next.length < 6) { err.textContent = 'A nova senha precisa de pelo menos 6 caracteres.'; $('pwdNext').focus(); return; }
    var btn = $('pwdBtn');
    setBusy(btn, true, 'Alterando…');
    api('/me/password', { method: 'POST', body: { currentPassword: current, newPassword: next } })
      .then(function () {
        $('pwdCurrent').value = '';
        $('pwdNext').value = '';
        okMsg.hidden = false;
        showToast('Senha alterada.');
      })
      .catch(function (ex) { err.textContent = ex.message; })
      .finally(function () { setBusy(btn, false); });
  });

  // ---------- copiar link ----------
  $('btnCopyLink').addEventListener('click', function () {
    copyText(captureUrl()).then(function () { showToast('Link copiado! Cole na sua bio.'); });
  });

  // ---------- overlays ----------
  document.querySelectorAll('[data-close]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-close');
      $(id).hidden = true;
    });
  });
  ['leadOverlay', 'pixOverlay', 'settingsOverlay'].forEach(function (id) {
    $(id).addEventListener('click', function (e) {
      if (e.target === $(id)) $(id).hidden = true;
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    ['pixOverlay', 'settingsOverlay', 'leadOverlay'].forEach(function (id) {
      var el = $(id);
      if (el && !el.hidden) el.hidden = true;
    });
  });

  // ---------- boot ----------
  setAuthMode('login');
  api('/config').then(function (c) {
    requiresCode = !!c.requiresCode;
    $('suCodeField').hidden = !requiresCode;
    $('suCode').required = requiresCode;
  }).catch(function () {});

  api('/me').then(function (d) {
    user = d.user;
    return api('/leads').then(function (ld) {
      leads = ld.leads || [];
      showApp();
    });
  }).catch(function () {
    showAuth();
  });
})();
