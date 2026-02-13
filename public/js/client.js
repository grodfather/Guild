// ===== CODERS GUILD — WebSocket Client =====

const RACES=[{id:'human',l:'Human',i:'🧑',t:['Adaptable','Versatile']},{id:'elf',l:'Elf',i:'🧝',t:['Precise','Elegant']},{id:'dwarf',l:'Dwarf',i:'⛏️',t:['Sturdy','Thorough']},{id:'orc',l:'Orc',i:'👹',t:['Powerful','Relentless']},{id:'goblin',l:'Goblin',i:'👺',t:['Cunning','Fast']},{id:'dragon',l:'Dragonkin',i:'🐉',t:['Fearsome','Ancient']},{id:'undead',l:'Undead',i:'💀',t:['Tireless','Fearless']},{id:'fae',l:'Fae',i:'🧚',t:['Creative','Ethereal']}];
const GENDERS=[{id:'male',l:'Male',i:'♂'},{id:'female',l:'Female',i:'♀'},{id:'neutral',l:'Neutral',i:'⚧'},{id:'mystery',l:'Mystery',i:'❓'}];
const CLASSES=[{id:'warrior',l:'Warrior',i:'⚔️',d:'Build & Ship',c:'var(--crimson)',cs:'c-war'},{id:'mage',l:'Mage',i:'✦',d:'Research & Analyse',c:'var(--purple)',cs:'c-mag'},{id:'ranger',l:'Ranger',i:'◎',d:'Test & Scout',c:'var(--cyan)',cs:'c-ran'},{id:'healer',l:'Healer',i:'♥',d:'Fix & Refactor',c:'var(--phosphor)',cs:'c-hea'},{id:'paladin',l:'Paladin',i:'🛡️',d:'Review & Guard',c:'var(--gold)',cs:'c-pal'},{id:'rogue',l:'Rogue',i:'🗡️',d:'Quick & Dirty',c:'var(--amber)',cs:'c-rog'}];
const RNAMES=['Thorin-Debugger','Gandalf-Refactor','Aria-Compiler','Zork-Parser','Pixel-Weaver','Null-Hunter','Byte-Crusher','Cache-Whisperer','Stack-Breaker','Loop-Walker','Hash-Mage','Type-Checker','Bug-Slayer','Lint-Lord','Git-Wizard','Docker-Sage','Regex-Witch','Async-Knight','API-Guardian','Schema-Smith'];

// ===== State =====
const S = {
  agents: {},       // Record<id, Agent> — flat map from server
  aid: null,        // selected agent ID
  tab: 'terminal',
  reviews: [],
  stats: { commits: 0, flagged: 0, totalXp: 0 },
  config: {
    guildName: 'CODERS GUILD', version: '0.2', userName: 'Grodfather', userRank: 'GUILD MASTER',
    xpApprove: 25, xpFlag: 10, xpReject: 5, xpPerLevel: 100, maxLevel: 50, scanlines: true
  },
  partyInventory: [],  // shared file paths
  output: {},       // Record<agentId, OutputLine[]> — terminal buffers
  _guildOpen: false, // guild section collapsed by default
};

const pick = a => a[Math.floor(Math.random() * a.length)];

// ===== WebSocket =====
let ws = null;
let reconnectTimer = null;
let lastServerMsg = 0;   // timestamp of last message from server
let livenessTimer = null; // checks for dead connections

function wsConnect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);

  ws.onopen = () => {
    console.log('[WS] Connected');
    setConnStatus(true);
    lastServerMsg = Date.now();
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    // Start liveness check — if no data from server in 45s, reconnect
    if (livenessTimer) clearInterval(livenessTimer);
    livenessTimer = setInterval(() => {
      if (Date.now() - lastServerMsg > 45000) {
        console.log('[WS] Connection seems dead (no server messages in 45s), reconnecting...');
        ws.close();
      }
    }, 10000);
  };

  ws.onmessage = (e) => {
    lastServerMsg = Date.now();
    try {
      const msg = JSON.parse(e.data);
      handleServerMessage(msg);
    } catch (err) {
      console.error('[WS] Bad message:', err);
    }
  };

  ws.onclose = () => {
    console.log('[WS] Disconnected');
    setConnStatus(false);
    if (livenessTimer) { clearInterval(livenessTimer); livenessTimer = null; }
    reconnectTimer = setTimeout(wsConnect, 3000);
  };

  ws.onerror = () => {
    ws.close();
  };
}

function wsSend(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  } else {
    // Connection is dead — show feedback and trigger reconnect
    if (S.aid && S.tab === 'terminal') {
      appendTermLine({ type: 'warning', text: 'Connection lost — reconnecting...', timestamp: Date.now() });
    }
    if (!reconnectTimer) {
      if (ws) ws.close();
      reconnectTimer = setTimeout(wsConnect, 500);
    }
  }
}

function setConnStatus(connected) {
  const el = document.getElementById('conn-st');
  el.textContent = connected ? 'ONLINE' : 'OFFLINE';
  el.className = 'conn-status ' + (connected ? 'connected' : 'disconnected');
}

// ===== Server Message Handling =====
function handleServerMessage(msg) {
  switch (msg.type) {
    case 'state_sync':
      S.agents = msg.state.agents || {};
      S.partyInventory = msg.state.partyInventory || [];
      S.reviews = msg.state.reviews || [];
      S.stats = msg.state.stats || S.stats;
      S.config = { ...S.config, ...msg.state.config };
      // Select first agent if none selected
      if (!S.aid || !S.agents[S.aid]) {
        const ids = Object.keys(S.agents);
        S.aid = ids.length ? ids[0] : null;
      }
      renderAll();
      break;

    case 'agent_added':
      S.agents[msg.agent.id] = msg.agent;
      S.output[msg.agent.id] = S.output[msg.agent.id] || [];
      if (!S.aid) S.aid = msg.agent.id;
      // Selective render — don't destroy terminal input
      rList(); rChart(); updStats();
      if (S.aid === msg.agent.id) { rTerm(); rProf(); }
      break;

    case 'agent_updated':
      S.agents[msg.agent.id] = msg.agent;
      rList(); rChart(); updStats();
      // Only re-render profile (not terminal — that would destroy the input focus)
      if (S.aid === msg.agent.id) { rTermHeader(); rProf(); }
      break;

    case 'agent_removed':
      delete S.agents[msg.agentId];
      delete S.output[msg.agentId];
      if (S.aid === msg.agentId) {
        const ids = Object.keys(S.agents);
        S.aid = ids.length ? ids[0] : null;
      }
      renderAll();
      break;

    case 'agent_output':
      if (!S.output[msg.agentId]) S.output[msg.agentId] = [];
      S.output[msg.agentId].push(msg.line);
      // Trim buffer
      if (S.output[msg.agentId].length > 500) {
        S.output[msg.agentId] = S.output[msg.agentId].slice(-400);
      }
      if (S.aid === msg.agentId && S.tab === 'terminal') {
        appendTermLine(msg.line);
      }
      break;

    case 'review_added':
      S.reviews.unshift(msg.review);
      if (S.reviews.length > 50) S.reviews.pop();
      rOv();
      break;

    case 'xp_gained':
      if (S.agents[msg.agentId]) {
        const oldLvl = calcLvl(S.agents[msg.agentId].xp);
        S.agents[msg.agentId].xp = msg.totalXp;
        const newLvl = calcLvl(msg.totalXp);
        if (newLvl.l > oldLvl.l) showLevelUp(S.agents[msg.agentId].name, newLvl.l);
      }
      rList(); rChart(); updStats();
      if (S.aid === msg.agentId) rProf();
      break;

    case 'stats_updated':
      S.stats = msg.stats;
      updStats();
      break;

    case 'config_updated':
      S.config = { ...S.config, ...msg.config };
      applyCfg();
      break;

    case 'error':
      console.error('[Server]', msg.message);
      break;
  }
}

// ===== Helpers =====
function agentList() {
  return Object.values(S.agents);
}

function partyAgents() {
  return agentList().filter(a => (a.location || 'party') === 'party' && !a.parentId);
}

function guildAgents() {
  return agentList().filter(a => a.location === 'guild' && !a.parentId);
}

function topLevelAgents() {
  return partyAgents();
}

function childrenOf(id) {
  const agent = S.agents[id];
  if (!agent) return [];
  return (agent.children || []).map(cid => S.agents[cid]).filter(Boolean);
}

function portrait(a) {
  const r = RACES.find(x => x.id === a.race);
  return r ? r.i : '🤖';
}

function calcLvl(xp) {
  let l = 1, rem = xp;
  const xpPer = S.config.xpPerLevel || 100;
  const maxL = S.config.maxLevel || 50;
  while (rem >= l * xpPer && l < maxL) { rem -= l * xpPer; l++; }
  return { l, xp: rem, need: l * xpPer };
}

function sColor(s) {
  return { running: 'var(--phosphor)', idle: 'var(--amber)', awaiting: 'var(--cyan)', error: 'var(--crimson)', paused: 'var(--text-dim)', trapped: 'var(--amber)', needs_input: 'var(--cyan)' }[s] || 'var(--text-mid)';
}

function timeAgo(ts) {
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return Math.floor(sec / 60) + 'm ago';
  if (sec < 86400) return Math.floor(sec / 3600) + 'h ago';
  return Math.floor(sec / 86400) + 'd ago';
}

function escHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

function showLevelUp(name, level) {
  document.getElementById('lut-txt').textContent = `${name} reached Level ${level}!`;
  const t = document.getElementById('lut');
  t.classList.add('vis');
  setTimeout(() => t.classList.remove('vis'), 2500);
}

// ===== RENDER: Agent List =====
function rList() {
  const el = document.getElementById('alist');
  el.innerHTML = '';

  // Party members
  const party = partyAgents();
  party.forEach(a => {
    const g = document.createElement('div');
    g.innerHTML = aCard(a);
    const kids = childrenOf(a.id).filter(c => (c.location || 'party') === 'party');
    if (kids.length) {
      const s = document.createElement('div');
      s.className = 'sub-ag';
      kids.forEach(c => s.innerHTML += aCard(c));
      g.appendChild(s);
    }
    el.appendChild(g);
  });

  // Guild members (archived) — collapsible
  const guild = guildAgents();
  if (guild.length) {
    const hdr = document.createElement('div');
    hdr.className = 'guild-section-hdr';
    hdr.innerHTML = `<span>🏰 GUILD HALL (${guild.length})</span><span class="guild-toggle">${S._guildOpen ? '▾' : '▸'}</span>`;
    hdr.onclick = () => { S._guildOpen = !S._guildOpen; rList(); };
    el.appendChild(hdr);

    if (S._guildOpen) {
      guild.forEach(a => {
        const g = document.createElement('div');
        g.innerHTML = aCard(a, true);
        el.appendChild(g);
      });
    }
  }

  el.querySelectorAll('.ag').forEach(c => {
    c.onclick = () => { S.aid = c.dataset.id; rList(); rTerm(); rProf(); document.querySelector('[data-tab="terminal"]').click(); };
    c.ondblclick = () => openRn(c.dataset.id);
  });
}

function aCard(a, isGuild) {
  const act = S.aid === a.id ? 'active' : '';
  const dim = isGuild ? 'opacity:.5;' : '';
  const cls = CLASSES.find(c => c.id === a.cls);
  const lv = calcLvl(a.xp);
  const pct = (lv.xp / lv.need * 100).toFixed(0);
  return `<div class="ag ${act}" data-id="${a.id}" style="${dim}"><div class="dot ${isGuild ? 'idle' : a.status}"></div><div class="a-info"><div class="a-nr"><span class="a-ri">${portrait(a)}</span><span class="a-name">${escHtml(a.name)}</span></div><div class="a-task">${isGuild ? '(in guild hall)' : escHtml(a.task)}</div></div><div class="a-meta"><div class="a-cls ${cls?.cs || ''}">${cls?.l.toUpperCase() || a.cls}</div><div class="a-lvl">LV <b>${lv.l}</b></div><div class="xp-m"><div class="xp-mf" style="width:${pct}%"></div></div></div></div>`;
}

// ===== RENDER: War Table (Org Chart) =====
function rChart() {
  const el = document.getElementById('t-chart');
  const top = topLevelAgents();
  el.innerHTML = `<div class="on"><div class="oc cmd"><div class="oc-i">👑</div><div class="oc-n" style="color:var(--gold)">${escHtml(S.config.userName)}</div><div class="oc-r">${escHtml(S.config.userRank)}</div></div><div class="oconn glow"></div>
  <div class="oc-kids">${top.map(a => {
    const lv = calcLvl(a.xp), pct = (lv.xp / lv.need * 100).toFixed(0), cls = CLASSES.find(c => c.id === a.cls);
    const kids = childrenOf(a.id);
    return `<div class="oc-br"><div class="oconn"></div><div class="oc agt" data-id="${a.id}"><div class="oc-i">${portrait(a)}</div><div class="oc-n" style="color:${sColor(a.status)}">${escHtml(a.name)}</div><div class="oc-r">LV${lv.l} ${cls?.l || ''}</div><div style="margin-top:4px"><div class="xp-m" style="width:80px;margin:0 auto"><div class="xp-mf" style="width:${pct}%"></div></div></div></div>
    ${kids.length ? `<div class="oconn"></div><div class="oc-sub-kids">${kids.map(c => {
      const cl = calcLvl(c.xp);
      return `<div class="oc-br"><div class="oconn"></div><div class="oc sub" data-id="${c.id}"><div style="font-size:16px">${portrait(c)}</div><div class="oc-n" style="font-size:13px;color:${sColor(c.status)}">${escHtml(c.name)}</div><div class="oc-r">LV${cl.l}</div></div></div>`;
    }).join('')}</div>` : ''}</div>`;
  }).join('')}</div>
  <div style="position:absolute;top:8px;right:8px"><div class="oc ov"><div class="oc-i">👁</div><div class="oc-n" style="color:var(--cyan)">THE OVERSEER</div><div class="oc-r">Reviews all commits</div></div></div></div>`;

  // Click handlers for org chart nodes
  el.querySelectorAll('.oc[data-id]').forEach(oc => {
    oc.onclick = () => { S.aid = oc.dataset.id; rList(); rTerm(); rProf(); document.querySelector('[data-tab="terminal"]').click(); };
  });
}

// ===== RENDER: Terminal =====
function rTermHeader() {
  const a = S.agents[S.aid];
  if (!a) return;
  document.getElementById('tm-p').textContent = portrait(a);
  document.getElementById('tm-n').textContent = a.name;
  const lv = calcLvl(a.xp), race = RACES.find(r => r.id === a.race), cls = CLASSES.find(c => c.id === a.cls);
  document.getElementById('tm-s').innerHTML = `<span>LV${lv.l}</span> · <span>${race?.l || ''}</span> · <span>${cls?.l || ''}</span> · <span>${a.xp} XP</span>`;
  const gBtn = document.getElementById('b-toguild');
  if ((a.location || 'party') === 'party') {
    gBtn.textContent = '🏰 TO GUILD';
  } else {
    gBtn.textContent = '⚔ TO PARTY';
  }
}

function rTerm() {
  const a = S.agents[S.aid];
  if (!a) {
    document.getElementById('tm-n').textContent = 'Select an agent...';
    document.getElementById('tm-s').innerHTML = '';
    document.getElementById('tm-out').innerHTML = '';
    return;
  }
  rTermHeader();

  const out = document.getElementById('tm-out');

  // Preserve input value and focus across rebuild
  const oldInp = document.getElementById('term-il');
  const savedValue = oldInp ? oldInp.value : '';
  const hadFocus = oldInp && document.activeElement === oldInp;

  const lines = S.output[a.id] || [];
  out.innerHTML = lines.map(l => renderTermLine(l)).join('') + renderInputLine();
  wireTermInput();

  // Restore input state
  const newInp = document.getElementById('term-il');
  if (newInp && savedValue) {
    newInp.value = savedValue;
    newInp.style.width = Math.max(1, savedValue.length) + 'ch';
  }
  if (newInp && hadFocus) newInp.focus();

  out.scrollTop = out.scrollHeight;
}

function renderTermLine(l) {
  const classMap = {
    prompt: 'tp', command: 'tc', output: 'to', success: 'ts',
    warning: 'tw', error: 'te', info: 'ti', system: 'tsy', xp: 'txp'
  };
  const cls = classMap[l.type] || 'to';
  if (l.type === 'command') {
    return `<div class="tl"><span class="tp">❯ </span><span class="tc">${escHtml(l.text)}</span></div>`;
  }
  if (l.type === 'prompt') {
    return `<div class="tl"><span class="tp">⟩ </span><span class="ti">${escHtml(l.text)}</span></div>`;
  }
  return `<div class="tl"><span class="${cls}">${escHtml(l.text)}</span></div>`;
}

function renderInputLine() {
  return `<div class="tl tl-input"><span class="tp">❯ </span><input class="term-inline-input" id="term-il" type="text" spellcheck="false" autocomplete="off"><span class="cursor"></span></div>`;
}

function wireTermInput() {
  const inp = document.getElementById('term-il');
  if (!inp) return;
  const inputLine = inp.closest('.tl-input');
  // Auto-size input to content so cursor follows text
  inp.style.width = '1ch';
  inp.oninput = () => { inp.style.width = Math.max(1, inp.value.length) + 'ch'; };
  // Toggle focused class for cursor blink
  inp.onfocus = () => { if (inputLine) inputLine.classList.add('focused'); };
  inp.onblur = () => { if (inputLine) inputLine.classList.remove('focused'); };
  inp.onkeydown = (e) => {
    if (e.key === 'Enter') {
      const msg = inp.value.trim();
      if (!msg || !S.aid) return;
      inp.value = '';
      inp.style.width = '1ch';
      wsSend({ type: 'send_message', agentId: S.aid, message: msg });
    }
  };
  // Focus input when clicking anywhere in terminal output
  const out = document.getElementById('tm-out');
  out.onmousedown = (e) => {
    // Don't steal focus if user is selecting text
    if (e.target.tagName === 'INPUT') return;
    e.preventDefault();
    inp.focus();
  };
}

function appendTermLine(l) {
  const out = document.getElementById('tm-out');
  const inputLine = out.querySelector('.tl-input');
  const inp = document.getElementById('term-il');
  const hadFocus = inp && document.activeElement === inp;
  // Insert new output line before the input line (don't destroy/recreate it)
  if (inputLine) {
    inputLine.insertAdjacentHTML('beforebegin', renderTermLine(l));
  } else {
    out.insertAdjacentHTML('beforeend', renderTermLine(l));
    out.insertAdjacentHTML('beforeend', renderInputLine());
    wireTermInput();
  }
  out.scrollTop = out.scrollHeight;
  // Restore focus if it was on the input
  if (hadFocus) {
    const newInp = document.getElementById('term-il');
    if (newInp) newInp.focus();
  }
}

// ===== RENDER: Profile =====
function rProf() {
  const el = document.getElementById('t-profile');
  const a = S.agents[S.aid];
  if (!a) { el.innerHTML = '<p style="color:var(--text-dim)">Select an agent.</p>'; return; }
  const lv = calcLvl(a.xp), pct = (lv.xp / lv.need * 100).toFixed(0);
  const race = RACES.find(r => r.id === a.race), cls = CLASSES.find(c => c.id === a.cls), gen = GENDERS.find(g => g.id === a.gender);
  const kids = childrenOf(a.id);
  el.innerHTML = `<div class="pc"><div class="pc-port">${portrait(a)}</div><div class="pc-det"><div class="pc-name">${escHtml(a.name)}</div><div class="pc-meta"><span>${race?.l || '?'}</span> · <span>${gen?.l || '?'}</span> · <span style="color:${cls?.c || ''}">${cls?.l || '?'}</span> — ${cls?.d || ''}</div>
  <div style="font-size:14px;color:var(--text-dim);margin-bottom:6px">Quest: ${escHtml(a.task)}</div>
  <div style="display:flex;align-items:center;gap:8px"><span style="color:var(--gold);font-family:'Press Start 2P',cursive;font-size:10px">LV ${lv.l}</span><div class="xp-lg" style="flex:1"><div class="xp-lgf" style="width:${pct}%"></div></div><span style="font-size:14px;color:var(--text-dim)">${lv.xp}/${lv.need} XP</span></div>
  <div style="font-size:13px;color:var(--text-dim);margin-top:4px">Total: ${a.xp} XP · Status: <span style="color:${sColor(a.status)}">${a.status.toUpperCase()}</span></div>
  <div class="pc-sg"><div class="pc-s"><div class="pc-sv">${lv.l}</div><div class="pc-sl">Level</div></div><div class="pc-s"><div class="pc-sv">${a.xp}</div><div class="pc-sl">Total XP</div></div><div class="pc-s"><div class="pc-sv">${kids.length}</div><div class="pc-sl">Sub-Agents</div></div></div>
  <div style="margin-top:10px">${(race?.t || []).map(t => `<span class="trait">${t}</span>`).join(' ')}</div></div></div>
  <div class="cs" style="margin-top:12px"><h3>🎒 AGENT INVENTORY</h3>
  ${(a.inventory || []).length ? (a.inventory || []).map(p => `<div class="cr"><span class="cl" style="flex:1">🎒 ${escHtml(p)}</span><button class="btn-sm" onclick="wsSend({type:'remove_inventory',agentId:'${a.id}',path:'${escHtml(p)}'});setTimeout(rProf,200)" style="font-size:12px;padding:2px 6px;color:var(--crimson);border-color:var(--crimson-dim)">✕</button></div>`).join('') : '<div style="color:var(--text-dim);font-size:14px;padding:6px 0">No items equipped. Use: equip &lt;filepath&gt;</div>'}
  <div style="display:flex;gap:6px;margin-top:8px"><input class="ci" id="inv-add" placeholder="filepath..." style="flex:1;font-size:14px"><button class="btn-sm" id="inv-add-btn" style="font-size:13px">+ EQUIP</button></div></div>
  <div class="cs" style="margin-top:8px"><h3>📦 PARTY INVENTORY (shared)</h3>
  ${(S.partyInventory || []).length ? (S.partyInventory || []).map(p => `<div class="cr"><span class="cl" style="flex:1">📦 ${escHtml(p)}</span><button class="btn-sm" onclick="wsSend({type:'remove_party_inventory',path:'${escHtml(p)}'});setTimeout(rProf,200)" style="font-size:12px;padding:2px 6px;color:var(--crimson);border-color:var(--crimson-dim)">✕</button></div>`).join('') : '<div style="color:var(--text-dim);font-size:14px;padding:6px 0">No shared items. Use: party-equip &lt;filepath&gt;</div>'}
  <div style="display:flex;gap:6px;margin-top:8px"><input class="ci" id="pinv-add" placeholder="filepath..." style="flex:1;font-size:14px"><button class="btn-sm" id="pinv-add-btn" style="font-size:13px">+ PARTY EQUIP</button></div></div>`;

  // Wire inventory add buttons
  setTimeout(() => {
    const invBtn = document.getElementById('inv-add-btn');
    const pinvBtn = document.getElementById('pinv-add-btn');
    if (invBtn) invBtn.onclick = () => {
      const inp = document.getElementById('inv-add');
      const path = inp.value.trim();
      if (path && S.aid) { wsSend({ type: 'add_inventory', agentId: S.aid, path }); inp.value = ''; setTimeout(rProf, 200); }
    };
    if (pinvBtn) pinvBtn.onclick = () => {
      const inp = document.getElementById('pinv-add');
      const path = inp.value.trim();
      if (path) { wsSend({ type: 'add_party_inventory', path }); inp.value = ''; setTimeout(rProf, 200); }
    };
  }, 0);
}

// ===== RENDER: Overseer =====
function rOv() {
  document.getElementById('ov-feed').innerHTML = S.reviews.map(r => {
    const t = r.timestamp ? timeAgo(r.timestamp) : 'just now';
    return `<div class="ri"><div class="rh"><span class="ra">◈ ${escHtml(r.agentName || r.agent || '?')}</span><span class="rt">${t}</span></div><div class="rc">${escHtml(r.commit)}</div><span class="rv ${r.verdict || r.v}">${(r.verdict || r.v) === 'ok' ? '✓ APPROVED' : (r.verdict || r.v) === 'fl' ? '⚠ FLAGGED' : '✕ REJECTED'}</span><span class="rxp">+${r.xp} XP</span><div class="rn">${escHtml(r.note)}</div></div>`;
  }).join('');

  const ok = S.reviews.filter(r => (r.verdict || r.v) === 'ok').length;
  const fl = S.reviews.filter(r => (r.verdict || r.v) === 'fl').length;
  const rj = S.reviews.filter(r => (r.verdict || r.v) === 'rj').length;
  document.getElementById('ov-sum').innerHTML = `<div class="sr"><span class="srl">Reviewed</span><span class="srv">${S.reviews.length}</span></div><div class="sr"><span class="srl">Approved</span><span class="srv" style="color:var(--phosphor)">${ok}</span></div><div class="sr"><span class="srl">Flagged</span><span class="srv" style="color:var(--amber)">${fl}</span></div><div class="sr"><span class="srl">Rejected</span><span class="srv" style="color:var(--crimson)">${rj}</span></div>`;
}

// ===== RENDER: Config =====
function rCfg() {
  document.getElementById('t-config').innerHTML = `
  <div class="cs"><h3>GUILD IDENTITY</h3>
    <div class="cr"><span class="cl">Guild Name</span><input class="ci" id="cf-gn" value="${escHtml(S.config.guildName)}"></div>
    <div class="cr"><span class="cl">Your Display Name</span><input class="ci" id="cf-un" value="${escHtml(S.config.userName)}"></div>
    <div class="cr"><span class="cl">Your Rank Title</span><input class="ci" id="cf-ur" value="${escHtml(S.config.userRank)}"></div></div>
  <div class="cs"><h3>XP SETTINGS</h3>
    <div class="cr"><span class="cl">XP per Approved</span><input class="ci" type="number" id="cf-xa" value="${S.config.xpApprove}" style="width:80px"></div>
    <div class="cr"><span class="cl">XP per Flagged</span><input class="ci" type="number" id="cf-xf" value="${S.config.xpFlag}" style="width:80px"></div>
    <div class="cr"><span class="cl">XP per Rejected</span><input class="ci" type="number" id="cf-xr" value="${S.config.xpReject}" style="width:80px"></div>
    <div class="cr"><span class="cl">XP per Level (base)</span><input class="ci" type="number" id="cf-xl" value="${S.config.xpPerLevel}" style="width:80px"></div>
    <div class="cr"><span class="cl">XP per Turn Complete</span><input class="ci" type="number" id="cf-xt" value="${S.config.xpTurnComplete || 5}" style="width:80px"></div></div>
  <div class="cs"><h3>DISPLAY</h3>
    <div class="cr"><span class="cl">CRT Scanlines</span><input type="checkbox" class="fcb" id="cf-sc" ${S.config.scanlines ? 'checked' : ''} style="width:18px;height:18px"></div></div>
  <div style="margin-top:8px;text-align:right"><button class="btn btn-p" id="b-scfg">SAVE CONFIG</button></div>`;

  document.getElementById('b-scfg').onclick = () => {
    const cfg = {
      guildName: document.getElementById('cf-gn').value,
      userName: document.getElementById('cf-un').value,
      userRank: document.getElementById('cf-ur').value,
      xpApprove: +document.getElementById('cf-xa').value || 25,
      xpFlag: +document.getElementById('cf-xf').value || 10,
      xpReject: +document.getElementById('cf-xr').value || 5,
      xpPerLevel: +document.getElementById('cf-xl').value || 100,
      xpTurnComplete: +document.getElementById('cf-xt').value || 5,
      scanlines: document.getElementById('cf-sc').checked,
    };
    Object.assign(S.config, cfg);
    wsSend({ type: 'update_config', config: cfg });
    applyCfg();
    renderAll();
  };
}

function applyCfg() {
  document.getElementById('h-title').textContent = S.config.guildName;
  document.getElementById('u-name').textContent = S.config.userName;
  document.getElementById('u-rank').textContent = S.config.userRank;
  document.body.style.setProperty('--scanline', S.config.scanlines ? 'rgba(0,255,65,0.03)' : 'transparent');
}

function updStats() {
  const a = agentList().filter(x => (x.location || 'party') === 'party');
  document.getElementById('s-ag').textContent = a.length;
  document.getElementById('s-cm').textContent = S.stats.commits;
  document.getElementById('s-fl').textContent = S.stats.flagged;
  document.getElementById('s-er').textContent = a.filter(x => x.status === 'error').length;
  document.getElementById('s-gxp').textContent = S.stats.totalXp;
}

function renderAll() {
  rList(); rChart(); rOv(); updStats(); applyCfg();
  // Preserve terminal input: only do full rTerm() if input is not focused
  const inp = document.getElementById('term-il');
  if (inp && document.activeElement === inp) {
    // Input has focus — just update the header, don't destroy the input
    rTermHeader(); rProf();
  } else {
    rTerm(); rProf();
  }
}

// ===== TABS =====
document.querySelectorAll('.tab').forEach(tab => tab.onclick = () => {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  tab.classList.add('active');
  S.tab = tab.dataset.tab;
  ['chart', 'terminal', 'profile', 'files', 'config'].forEach(t => {
    const el = document.getElementById('t-' + t);
    if (t === 'terminal') { el.classList.toggle('vis', S.tab === t); el.style.display = S.tab === t ? 'flex' : 'none'; }
    else if (t === 'profile' || t === 'files' || t === 'config') { el.classList.toggle('vis', S.tab === t); el.style.display = S.tab === t ? 'flex' : 'none'; }
    else el.style.display = S.tab === t ? 'flex' : 'none';
  });
  if (S.tab === 'config') rCfg();
  if (S.tab === 'profile') rProf();
  if (S.tab === 'terminal') rTerm();
});

// ===== SUMMON =====
let ss = { race: null, gender: null, cls: null };

function buildGrid(cid, items, key) {
  const g = document.getElementById(cid);
  g.innerHTML = items.map(x => `<div class="copt" data-id="${x.id}"><div class="copt-i">${x.i}</div><div class="copt-l">${x.l}</div></div>`).join('');
  g.querySelectorAll('.copt').forEach(o => o.onclick = () => {
    g.querySelectorAll('.copt').forEach(x => x.classList.remove('sel'));
    o.classList.add('sel');
    ss[key] = o.dataset.id;
    updPrev();
  });
}

function updPrev() {
  const race = RACES.find(r => r.id === ss.race), gen = GENDERS.find(g => g.id === ss.gender), cls = CLASSES.find(c => c.id === ss.cls);
  const nm = document.getElementById('n-name').value || 'Unnamed';
  document.getElementById('pv-i').textContent = race ? race.i : '❓';
  document.getElementById('pv-n').textContent = nm;
  document.getElementById('pv-d').textContent = `${gen?.l || '?'} ${race?.l || '?'} ${cls?.l || '?'} — ${cls?.d || ''}`;
  document.getElementById('pv-t').innerHTML = (race?.t || []).map(t => `<span class="trait">${t}</span>`).join('');
}

document.getElementById('n-name').oninput = updPrev;

document.getElementById('b-rand').onclick = () => {
  const r = pick(RACES), g = pick(GENDERS), c = pick(CLASSES);
  ss = { race: r.id, gender: g.id, cls: c.id };
  document.getElementById('n-name').value = pick(RNAMES);
  ['g-race', 'g-gender', 'g-class'].forEach(id => document.getElementById(id).querySelectorAll('.copt').forEach(o => o.classList.remove('sel')));
  document.querySelector(`#g-race [data-id="${r.id}"]`)?.classList.add('sel');
  document.querySelector(`#g-gender [data-id="${g.id}"]`)?.classList.add('sel');
  document.querySelector(`#g-class [data-id="${c.id}"]`)?.classList.add('sel');
  updPrev();
};

function openSummon() {
  ss = { race: null, gender: null, cls: null };
  document.getElementById('n-name').value = '';
  document.getElementById('n-task').value = '';
  buildGrid('g-race', RACES, 'race');
  buildGrid('g-gender', GENDERS, 'gender');
  buildGrid('g-class', CLASSES, 'cls');
  // Populate parent dropdown
  const ps = document.getElementById('n-parent');
  ps.innerHTML = '<option value="">— None (top-level) —</option>';
  topLevelAgents().forEach(a => ps.innerHTML += `<option value="${a.id}">${escHtml(a.name)}</option>`);
  updPrev();
  document.getElementById('m-summon').classList.add('vis');
  document.getElementById('n-name').focus();
}

document.getElementById('btn-summon').onclick = openSummon;
document.getElementById('btn-party').onclick = () => document.querySelector('[data-tab="chart"]').click();
document.getElementById('user-badge').onclick = () => document.querySelector('[data-tab="config"]').click();
document.getElementById('b-cs').onclick = () => document.getElementById('m-summon').classList.remove('vis');

document.getElementById('b-cf').onclick = () => {
  const nm = document.getElementById('n-name').value.trim();
  if (!nm) return;
  const parentId = document.getElementById('n-parent').value || null;
  wsSend({
    type: 'summon_agent',
    config: {
      name: nm,
      race: ss.race || 'human',
      gender: ss.gender || 'neutral',
      cls: ss.cls || 'warrior',
      task: document.getElementById('n-task').value.trim() || 'Awaiting orders...',
      parentId,
    }
  });
  document.getElementById('m-summon').classList.remove('vis');
};

// ===== RENAME =====
let rnId = null;

function openRn(id) {
  const a = S.agents[id];
  if (!a) return;
  rnId = id;
  document.getElementById('rn-cur').textContent = a.name;
  document.getElementById('rn-inp').value = a.name;
  document.getElementById('m-rename').classList.add('vis');
  document.getElementById('rn-inp').focus();
  document.getElementById('rn-inp').select();
}

document.getElementById('b-cr').onclick = () => document.getElementById('m-rename').classList.remove('vis');
document.getElementById('b-rn').onclick = () => {
  const nm = document.getElementById('rn-inp').value.trim();
  if (!nm || !rnId) return;
  wsSend({ type: 'rename_agent', agentId: rnId, name: nm });
  document.getElementById('m-rename').classList.remove('vis');
};

// ===== TERMINAL BUTTONS =====
document.getElementById('b-banish').onclick = () => {
  if (!S.aid) return;
  const a = S.agents[S.aid];
  if (a && confirm(`Banish ${a.name}?`)) {
    wsSend({ type: 'banish_agent', agentId: S.aid });
  }
};

document.getElementById('b-pause').onclick = () => {
  const a = S.agents[S.aid];
  if (!a) return;
  if (a.status === 'paused') {
    wsSend({ type: 'resume_agent', agentId: S.aid });
  } else {
    wsSend({ type: 'pause_agent', agentId: S.aid });
  }
};

document.getElementById('b-restart').onclick = () => {
  if (S.aid) wsSend({ type: 'restart_agent', agentId: S.aid });
};

document.getElementById('b-toguild').onclick = () => {
  const a = S.agents[S.aid];
  if (!a) return;
  if ((a.location || 'party') === 'party') {
    wsSend({ type: 'move_to_guild', agentId: S.aid });
  } else {
    wsSend({ type: 'move_to_party', agentId: S.aid });
  }
};

// ===== COMMAND BAR =====
document.getElementById('cmd').onkeydown = e => {
  if (e.key !== 'Enter') return;
  const raw = e.target.value.trim();
  const cmd = raw.toLowerCase();
  e.target.value = '';

  if (cmd === 'help') {
    alert(`CODERS GUILD — Commands:\n\n  summon            Open summon dialog\n  status            All agent statuses\n  rename            Rename selected agent\n  banish            Remove selected agent\n  assign <task>     Assign task to selected agent\n  msg <text>        Send message to selected agent\n\n  BROADCAST:\n  all <msg>         Send message to ALL active agents\n  all pause         Pause all running agents\n  all resume        Resume all paused/trapped agents\n\n  INVENTORY:\n  equip <file>      Add file to selected agent's inventory\n  unequip <file>    Remove file from agent's inventory\n  party-equip <f>   Add file to party (shared) inventory\n  party-unequip <f> Remove from party inventory\n  inventory         Show selected agent's inventory\n\n  NAV:\n  war-table / terminal / profile / armoury / config\n  help              This message`);
  } else if (cmd === 'summon') {
    openSummon();
  } else if (cmd === 'war-table' || cmd === 'chart' || cmd === 'party') {
    document.querySelector('[data-tab="chart"]').click();
  } else if (cmd === 'terminal') {
    document.querySelector('[data-tab="terminal"]').click();
  } else if (cmd === 'profile') {
    document.querySelector('[data-tab="profile"]').click();
  } else if (cmd === 'armoury' || cmd === 'files') {
    document.querySelector('[data-tab="files"]').click();
  } else if (cmd === 'config') {
    document.querySelector('[data-tab="config"]').click();
  } else if (cmd === 'rename') {
    if (S.aid) openRn(S.aid);
  } else if (cmd === 'status') {
    const lines = agentList().map(x => {
      const l = calcLvl(x.xp);
      return `  [${x.status.toUpperCase().padEnd(8)}] LV${l.l} ${x.name} — ${x.task}`;
    });
    alert('GUILD STATUS:\n\n' + (lines.length ? lines.join('\n') : '  (no agents)'));
  } else if ((cmd === 'to guild' || cmd === 'move to guild') && S.aid) {
    wsSend({ type: 'move_to_guild', agentId: S.aid });
  } else if ((cmd === 'to party' || cmd === 'recruit') && S.aid) {
    wsSend({ type: 'move_to_party', agentId: S.aid });
  } else if (cmd === 'banish' && S.aid) {
    const a = S.agents[S.aid];
    if (a && confirm(`Banish ${a.name}?`)) {
      wsSend({ type: 'banish_agent', agentId: S.aid });
    }
  } else if (cmd.startsWith('assign ')) {
    const task = raw.slice(7).trim();
    if (task && S.aid) {
      wsSend({ type: 'assign_task', agentId: S.aid, task });
    }
  } else if (cmd.startsWith('msg ')) {
    const msg = raw.slice(4).trim();
    if (msg && S.aid) {
      wsSend({ type: 'send_message', agentId: S.aid, message: msg });
    }
  }
  // === BROADCAST ===
  else if (cmd === 'all pause') {
    wsSend({ type: 'broadcast_pause' });
  } else if (cmd === 'all resume') {
    wsSend({ type: 'broadcast_resume' });
  } else if (cmd.startsWith('all ')) {
    const msg = raw.slice(4).trim();
    if (msg) wsSend({ type: 'broadcast_message', message: msg });
  }
  // === INVENTORY ===
  else if (cmd.startsWith('equip ')) {
    const path = raw.slice(6).trim();
    if (path && S.aid) {
      wsSend({ type: 'add_inventory', agentId: S.aid, path });
    }
  } else if (cmd.startsWith('unequip ')) {
    const path = raw.slice(8).trim();
    if (path && S.aid) {
      wsSend({ type: 'remove_inventory', agentId: S.aid, path });
    }
  } else if (cmd.startsWith('party-equip ')) {
    const path = raw.slice(12).trim();
    if (path) wsSend({ type: 'add_party_inventory', path });
  } else if (cmd.startsWith('party-unequip ')) {
    const path = raw.slice(14).trim();
    if (path) wsSend({ type: 'remove_party_inventory', path });
  } else if (cmd === 'inventory') {
    const a = S.agents[S.aid];
    const agentInv = a ? (a.inventory || []) : [];
    const partyInv = S.partyInventory || [];
    alert(`INVENTORY\n\nParty (shared):\n${partyInv.length ? partyInv.map(p => '  📦 ' + p).join('\n') : '  (empty)'}\n\n${a ? a.name : 'No agent selected'}:\n${agentInv.length ? agentInv.map(p => '  🎒 ' + p).join('\n') : '  (empty)'}`);
  }
};

// ===== AUTO-FOCUS on window activation =====
window.addEventListener('focus', () => {
  if (S.tab === 'terminal' && S.aid) {
    const inp = document.getElementById('term-il');
    if (inp) inp.focus();
  }
});

// ===== INIT =====
renderAll();
wsConnect();
