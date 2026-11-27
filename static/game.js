const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const JOB_SKILLS_UI = {
  novice:  { space: "기본공격", q: "회전베기", e: "검기발사" },
  warrior: { space: "대검강타", q: "대지분쇄", e: "돌진강타" },
  mage:    { space: "마력탄",   q: "파이어볼", e: "메테오" },
  archer:  { space: "빠른화살", q: "멀티샷",   e: "관통사격" },
};

let authMode = "login";
let accessToken = localStorage.getItem("rpg_token") || null;
let myPlayer = null;
let myStats = null;
let myQuests = [];
let myGuild = null;
let myParty = null;
let myBestiary = [];
let guildsList = [];
let pendingPartyInvite = null;
let onlineUsers = [];
let bossStatus = null;
let ws = null;
let currentZone = { id: "town", name: "평화로운 마을 & 초원", theme: "town", safe_x: 180, npcs: [], portals: [], obstacles: [] };
let worldState = { players: [], monsters: [], projectiles: [] };
let floatingTexts = [];
let skillEffects = [];
let levelupEffects = [];
let chatBubbles = {};
let skillCooldowns = { q: 0, e: 0 };
const keys = {};
let lastMove = { dx: 0, dy: 0 };

function updateMuteUI() {
  document.getElementById("muteBtn").textContent = SFX.muted ? "🔇 음소거됨" : "🔊 소리 켜짐";
}
updateMuteUI();

function toggleSound() {
  SFX.toggleMute();
  updateMuteUI();
}

function switchTab(tab) {
  const tabs = ["inv", "town", "market", "social", "book", "rank"];
  tabs.forEach((t) => {
    const cap = t.charAt(0).toUpperCase() + t.slice(1);
    document.getElementById(`tab${cap}`).style.display = t === tab ? "block" : "none";
    document.getElementById(`tabBtn${cap}`).className = t === tab ? "tab-btn" : "tab-btn btn-sub";
  });

  if (tab === "market") refreshMarket();
  if (tab === "social") {
    renderPartyPanel();
    refreshGuilds();
  }
  if (tab === "book") renderBestiary();
  if (tab === "rank") {
    refreshRanking();
    renderOnlineList();
  }
}

function openNpcSection(role) {
  SFX.npc();
  switchTab("town");
  const map = { job: "townJobSection", quest: "townQuestSection", forge: "townForgeSection", shop: "townShopSection" };
  const target = document.getElementById(map[role]);
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function whisperTo(username) {
  const input = document.getElementById("chatInput");
  input.value = `/w ${username} `;
  input.focus();
}

function setAuthMode(mode) {
  authMode = mode;
  document.getElementById("usernameInput").style.display = mode === "signup" ? "inline-block" : "none";
  document.getElementById("authSubmitBtn").textContent = mode === "signup" ? "가입 및 접속" : "접속하기";
  document.getElementById("modeLoginBtn").className = mode === "login" ? "btn-sm" : "btn-sm btn-sub";
  document.getElementById("modeSignupBtn").className = mode === "signup" ? "btn-sm" : "btn-sm btn-sub";
}

async function authFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
  return fetch(url, { ...options, headers });
}

async function submitAuth() {
  SFX.ensureCtx();
  const email = document.getElementById("emailInput").value.trim();
  const password = document.getElementById("passwordInput").value;
  const username = document.getElementById("usernameInput").value.trim();

  const endpoint = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
  const body = authMode === "signup" ? { email, password, username } : { email, password };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "인증 실패");

  accessToken = data.access_token;
  localStorage.setItem("rpg_token", accessToken);
  await startSession(data.player);
}

async function tryAutoLogin() {
  await Promise.all([loadRecipes(), refreshMarket(), refreshRanking(), refreshGuilds()]);
  if (!accessToken) return;

  const res = await authFetch("/api/player/me");
  if (!res.ok) {
    logout(false);
    return;
  }
  const data = await res.json();
  await startSession(data.player);
}

async function startSession(player) {
  myPlayer = player;
  document.getElementById("authBox").style.display = "none";
  document.getElementById("statusBox").style.display = "block";
  document.getElementById("playerName").textContent = `용사 ${myPlayer.username}`;
  document.getElementById("chatMessages").innerHTML = "";

  connectWebSocket();
  await Promise.all([refreshPlayerData(), loadRecipes(), refreshMarket(), refreshRanking(), refreshGuilds()]);
}

function logout(reload = true) {
  localStorage.removeItem("rpg_token");
  accessToken = null;
  myPlayer = null;
  if (ws) {
    ws.close();
    ws = null;
  }
  if (reload) location.reload();
}

function appendChat(channel, sender, text, target = "") {
  const box = document.getElementById("chatMessages");
  const line = document.createElement("div");

  if (channel === "system") {
    line.className = "chat-system";
    line.textContent = text;
  } else if (channel === "global") {
    line.className = "chat-global";
    line.textContent = `[전체] ${sender}: ${text}`;
  } else if (channel === "party") {
    line.className = "chat-party";
    line.textContent = `[파티] ${sender}: ${text}`;
  } else if (channel === "guild") {
    line.className = "chat-guild";
    line.textContent = `[길드] ${sender}: ${text}`;
  } else if (channel === "whisper") {
    line.className = "chat-whisper";
    line.textContent =
      myPlayer && sender === myPlayer.username
        ? `[귓속말 → ${target}] ${text}`
        : `[귓속말 ← ${sender}] ${text}`;
  } else {
    line.className = "chat-zone";
    line.textContent = `[맵] ${sender}: ${text}`;
  }

  box.appendChild(line);
  while (box.children.length > 60) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function sendChat() {
  const input = document.getElementById("chatInput");
  const text = input.value.trim();
  if (!text) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return alert("게임 서버에 접속된 상태여야 채팅이 가능합니다.");
  }
  const channel = document.getElementById("chatChannel").value;
  ws.send(JSON.stringify({ type: "chat", channel, text }));
  input.value = "";
}

function renderOnlineList() {
  document.getElementById("onlineCount").textContent = String(onlineUsers.length);
  const el = document.getElementById("onlineList");
  if (!onlineUsers.length) {
    el.innerHTML = "<div style='font-size:12px;color:#888;'>접속자 없음</div>";
    return;
  }
  el.innerHTML = onlineUsers
    .map((u) => {
      const isMe = myPlayer && u.id === myPlayer.id;
      const gTag = u.guild_name ? `<span style="color:#8ce99a;">&lt;${u.guild_name}&gt;</span> ` : "";
      return `
        <div class="row">
          <div>
            <div>${gTag}<b>Lv.${u.level} [${u.job_name}] ${u.username}</b></div>
            <div style="font-size:10px; color:#adb5bd;">📍 ${u.zone_name}</div>
          </div>
          ${
            isMe
              ? "<span style='color:#69db7c; font-size:11px;'>나</span>"
              : `<div class="btn-group">
                   <button class="btn-sm btn-green" onclick="inviteParty('${u.username}')">파티초대</button>
                   <button class="btn-sm btn-sub" onclick="whisperTo('${u.username}')">귓속말</button>
                 </div>`
          }
        </div>`;
    })
    .join("");
}

function connectWebSocket() {
  if (ws) ws.close();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(accessToken)}`);

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "zone_info") {
      currentZone = msg.zone;
      bossStatus = null;
      floatingTexts = [];
      skillEffects = [];
      levelupEffects = [];
      chatBubbles = {};
      if (msg.portal) SFX.portal();
    } else if (msg.type === "state") {
      worldState.players = msg.players;
      worldState.monsters = msg.monsters;
      worldState.projectiles = msg.projectiles || [];
      bossStatus = msg.boss_status || null;
    } else if (msg.type === "online_list") {
      onlineUsers = msg.users || [];
      renderOnlineList();
    } else if (msg.type === "party_update") {
      myParty = msg.party;
      renderPartyPanel();
    } else if (msg.type === "party_invite") {
      pendingPartyInvite = msg;
      SFX.npc();
      appendChat("system", "시스템", `🤝 [${msg.from_username}]님이 파티에 초대했습니다! (🤝 파티/길드 탭에서 수락)`);
      renderPartyPanel();
    } else if (msg.type === "market_sold") {
      SFX.loot();
      appendChat("system", "시스템", msg.text);
      const logEl = document.getElementById("systemLog");
      logEl.textContent = msg.text;
      setTimeout(() => { if (logEl.textContent === msg.text) logEl.textContent = ""; }, 5000);
      refreshPlayerData();
      refreshMarket();
    } else if (msg.type === "hit") {
      const color = msg.target === "player" ? "#ffa8a8" : msg.crit ? "#ffd43b" : "#ff6b6b";
      const txt = msg.crit ? `💥 -${msg.dmg}!` : `-${msg.dmg}`;
      floatingTexts.push({ x: msg.x, y: msg.y - 26, text: txt, color, life: msg.crit ? 48 : 36, big: !!msg.crit });
      SFX.hit();
    } else if (msg.type === "heal") {
      floatingTexts.push({ x: msg.x, y: msg.y - 30, text: `+${msg.amount} HP`, color: "#69db7c", life: 45 });
      SFX.heal();
    } else if (msg.type === "loot") {
      floatingTexts.push({ x: msg.x, y: msg.y - 38, text: msg.text, color: "#ffd43b", life: 60 });
      SFX.loot();
      refreshPlayerData();
    } else if (msg.type === "quest_update") {
      refreshPlayerData();
    } else if (msg.type === "skill_cd") {
      skillCooldowns[msg.skill] = performance.now() + msg.cd * 1000;
    } else if (msg.type === "skill_fx") {
      if (msg.skill === "q") {
        skillEffects.push({ x: msg.x, y: msg.y, radius: 20, maxRadius: 115, life: 18, maxLife: 18, color: "255, 212, 59" });
        SFX.skillQ();
      } else if (msg.skill === "q_warrior") {
        skillEffects.push({ x: msg.x, y: msg.y, radius: 24, maxRadius: 140, life: 22, maxLife: 22, color: "255, 107, 107" });
        SFX.skillQ();
      } else if (msg.skill === "dash") {
        skillEffects.push({ x: msg.x, y: msg.y, radius: 15, maxRadius: 95, life: 16, maxLife: 16, color: "255, 169, 77" });
        SFX.skillQ();
      } else if (msg.skill === "fireball_boom") {
        skillEffects.push({ x: msg.x, y: msg.y, radius: 16, maxRadius: msg.r || 95, life: 20, maxLife: 20, color: "255, 146, 43" });
        SFX.hit();
      } else if (msg.skill === "meteor") {
        skillEffects.push({ x: msg.x, y: msg.y, radius: 18, maxRadius: 135, life: 28, maxLife: 28, color: "250, 82, 82" });
        SFX.enhanceFail();
      } else if (msg.skill === "e") {
        SFX.skillE();
      }
    } else if (msg.type === "levelup") {
      levelupEffects.push({ x: msg.x, y: msg.y, life: 65, maxLife: 65 });
      floatingTexts.push({ x: msg.x, y: msg.y - 52, text: `LEVEL UP! Lv.${msg.level}`, color: "#ffd43b", life: 75 });
      if (myPlayer && msg.player_id === myPlayer.id) SFX.levelup();
      refreshPlayerData();
      refreshRanking();
    } else if (msg.type === "chat") {
      appendChat(msg.channel, msg.sender, msg.text, msg.target || "");
      if (msg.channel === "zone" && msg.sender_id) {
        chatBubbles[msg.sender_id] = { text: msg.text, expiresAt: performance.now() + 4000 };
      }
    } else if (msg.type === "system") {
      const logEl = document.getElementById("systemLog");
      logEl.textContent = msg.text;
      appendChat("system", "시스템", msg.text);
      setTimeout(() => { if (logEl.textContent === msg.text) logEl.textContent = ""; }, 4500);
    }
  };

  ws.onclose = (e) => {
    if (e.code === 4000) {
      alert("다른 창에서 동일 계정으로 접속하여 연결이 종료되었습니다.");
      logout(true);
    }
  };
}

async function refreshPlayerData() {
  if (!accessToken) return;
  const res = await authFetch("/api/player/me");
  if (!res.ok) return;
  const data = await res.json();
  const { player, stats, inventory, quests, guild, bestiary } = data;
  myPlayer = player;
  myStats = stats;
  myQuests = quests || [];
  myGuild = guild || null;
  myBestiary = bestiary || [];

  document.getElementById("playerLvBadge").textContent = `Lv.${stats.level}`;
  document.getElementById("playerJobBadge").textContent = stats.job_name;
  document.getElementById("playerGold").textContent = `${player.gold.toLocaleString()} G`;
  document.getElementById("statsDisplay").innerHTML =
    `공격력: <b>${stats.atk}</b> | 체력: <b>${stats.max_hp}</b> | 이속: <b>${Math.round(stats.speed)}</b> | 치명: <b>${Math.round(stats.crit_chance * 100)}%</b>`;

  const wPlus = stats.weapon_plus > 0 ? `+${stats.weapon_plus} ` : "";
  const aPlus = stats.armor_plus > 0 ? `+${stats.armor_plus} ` : "";
  const wName = stats.weapon_info ? `${wPlus}${stats.weapon_info.name} (ATK+${stats.weapon_info.atk_bonus + stats.weapon_plus * 4})` : `없음 (+${stats.weapon_plus}강)`;
  const aName = stats.armor_info ? `${aPlus}${stats.armor_info.name} (HP+${stats.armor_info.hp_bonus + stats.armor_plus * 25})` : `없음 (+${stats.armor_plus}강)`;

  document.getElementById("equipDisplay").innerHTML = `
    <div class="row">
      <span>🗡️ 무기: ${wName}</span>
      ${stats.equipped_weapon ? `<button class="btn-sm btn-sub" onclick="unequip('weapon')">해제</button>` : ""}
    </div>
    <div class="row">
      <span>🛡️ 방어구: ${aName}</span>
      ${stats.equipped_armor ? `<button class="btn-sm btn-sub" onclick="unequip('armor')">해제</button>` : ""}
    </div>
  `;

  const invEl = document.getElementById("inventoryList");
  const sellEl = document.getElementById("shopSellList");
  if (!inventory.length) {
    invEl.innerHTML = "<div style='font-size:12px;color:#888;'>비어 있음</div>";
    sellEl.innerHTML = "<div style='font-size:12px;color:#888;'>판매할 아이템이 없습니다.</div>";
  } else {
    invEl.innerHTML = inventory
      .map((entry) => {
        const it = entry.items;
        let actionBtn = "";
        if (it.type === "equipment") actionBtn = `<button class="btn-sm btn-green" onclick="equip('${entry.item_id}')">장착</button>`;
        else if (it.type === "consumable") actionBtn = `<button class="btn-sm btn-green" onclick="useItem('${entry.item_id}')">사용</button>`;
        return `
          <div class="row">
            <div>
              <span><b>${it.name}</b> x${entry.quantity}</span>
              ${it.type === "equipment" ? `<div style="font-size:10px;color:#adb5bd;">${it.description}</div>` : ""}
            </div>
            <div class="btn-group">
              ${actionBtn}
              <button class="btn-sm" onclick="listOnMarket('${entry.item_id}', '${it.name}', ${entry.quantity})">거래소</button>
            </div>
          </div>`;
      })
      .join("");

    sellEl.innerHTML = inventory
      .map((entry) => {
        const it = entry.items;
        return `
          <div class="row">
            <span>${it.name} x${entry.quantity} <span style="color:#ffd43b;">(개당 ${it.sell_price}G)</span></span>
            <button class="btn-sm btn-sub" onclick="shopSell('${entry.item_id}', '${it.name}', ${entry.quantity})">팔기</button>
          </div>`;
      })
      .join("");
  }

  renderJobPanel(stats);
  renderForgePanel(stats);
  renderQuestPanel(myQuests);
  renderGuildPanel();
  renderBestiary();
}

// --- 전직 UI ---
function renderJobPanel(stats) {
  const el = document.getElementById("jobPanel");
  const isNovice = stats.job === "novice";
  const costLabel = isNovice ? "무료 (첫 전직)" : "300 G (재전직)";
  const jobs = [
    { id: "warrior", name: "🛡️ 전사", desc: "체력+30%, 피해감소20% | 대지분쇄 / 돌진강타" },
    { id: "mage",    name: "🔮 마법사", desc: "공격+25%, 원거리 평타 | 파이어볼 / 메테오" },
    { id: "archer",  name: "🏹 궁수", desc: "이속+55, 치명35% | 멀티샷 / 관통백스텝" },
  ];

  const header = `<div style="font-size:11px; color:${stats.level >= 5 ? "#69db7c" : "#ffa8a8"}; margin-bottom:6px;">
    현재 직업: <b>${stats.job_name}</b> | ${stats.level >= 5 ? `전직 가능 (${costLabel})` : "Lv.5 달성 시 전직 가능!"}
  </div>`;

  el.innerHTML =
    header +
    jobs
      .map((j) => {
        const isCurrent = stats.job === j.id;
        return `
          <div class="row">
            <div>
              <div><b>${j.name}</b></div>
              <div style="font-size:10px; color:#adb5bd;">${j.desc}</div>
            </div>
            ${
              isCurrent
                ? "<span style='color:#69db7c; font-size:11px;'>선택됨</span>"
                : `<button class="btn-sm btn-purple" onclick="advanceJob('${j.id}', '${j.name}')">${isNovice ? "전직" : "변경"}</button>`
            }
          </div>`;
      })
      .join("");
}

async function advanceJob(jobId, jobTitle) {
  const isNovice = myStats && myStats.job === "novice";
  const msg = isNovice ? `[${jobTitle}]로 전직하시겠습니까? (무료)` : `300G를 사용해 [${jobTitle}]로 재전직하시겠습니까?`;
  if (!confirm(msg)) return;

  const res = await authFetch("/api/job/change", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ job: jobId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "전직 실패");
  SFX.levelup();
  alert(`🎊 [${data.job_name}] 전직을 완료했습니다!`);
  await Promise.all([refreshPlayerData(), refreshRanking()]);
}

// --- 파티 UI & 제어 ---
function createParty() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: "party", action: "create" }));
}

function inviteParty(targetUsername) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const name = targetUsername || document.getElementById("partyInviteInput")?.value.trim();
  if (!name) return alert("초대할 유저의 닉네임을 입력하세요.");
  ws.send(JSON.stringify({ type: "party", action: "invite", target_username: name }));
  const inp = document.getElementById("partyInviteInput");
  if (inp) inp.value = "";
}

function acceptPartyInvite() {
  if (!pendingPartyInvite || !ws) return;
  ws.send(JSON.stringify({ type: "party", action: "accept", party_id: pendingPartyInvite.party_id }));
  pendingPartyInvite = null;
  renderPartyPanel();
}

function declinePartyInvite() {
  pendingPartyInvite = null;
  renderPartyPanel();
}

function leaveParty() {
  if (!ws) return;
  ws.send(JSON.stringify({ type: "party", action: "leave" }));
}

function renderPartyPanel() {
  const invArea = document.getElementById("partyInviteArea");
  if (pendingPartyInvite) {
    invArea.innerHTML = `
      <div class="invite-banner">
        <span>🤝 <b>${pendingPartyInvite.from_username}</b>님의 파티 초대</span>
        <div class="btn-group">
          <button class="btn-sm btn-green" onclick="acceptPartyInvite()">수락</button>
          <button class="btn-sm btn-danger" onclick="declinePartyInvite()">거절</button>
        </div>
      </div>`;
  } else {
    invArea.innerHTML = "";
  }

  const el = document.getElementById("partyPanel");
  if (!myPlayer) {
    el.innerHTML = "<div style='font-size:12px;color:#888;'>접속 후 이용 가능</div>";
    return;
  }
  if (!myParty) {
    el.innerHTML = `
      <div style="font-size:12px; color:#adb5bd; margin-bottom:6px;">소속된 파티가 없습니다. (최대 4인)</div>
      <button class="btn-sm btn-green" onclick="createParty()">+ 새 파티 만들기</button>
    `;
    return;
  }

  const membersHtml = myParty.members
    .map((m) => {
      const crown = m.id === myParty.leader_id ? "👑 " : "";
      return `
        <div class="row">
          <div>
            <b>${crown}Lv.${m.level} [${m.job_name}] ${m.username}</b>
            <div style="font-size:10px; color:#adb5bd;">📍 ${m.zone_name}</div>
          </div>
          <span style="color:#69db7c; font-size:11px;">HP ${m.hp}/${m.max_hp}</span>
        </div>`;
    })
    .join("");

  el.innerHTML = `
    <div style="display:flex; gap:4px; margin-bottom:6px;">
      <input id="partyInviteInput" placeholder="초대할 닉네임..." style="flex:1; font-size:12px; padding:4px 6px;" />
      <button class="btn-sm" onclick="inviteParty()">초대</button>
      <button class="btn-sm btn-danger" onclick="leaveParty()">탈퇴</button>
    </div>
    ${membersHtml}
  `;
}

// --- 길드 UI & 제어 ---
async function refreshGuilds() {
  const res = await fetch("/api/guilds");
  guildsList = await res.json();
  renderGuildPanel();
}

async function createGuild() {
  const name = document.getElementById("guildCreateInput")?.value.trim();
  if (!name) return alert("길드 이름을 입력하세요.");
  const res = await authFetch("/api/guild/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "길드 창설 실패");
  SFX.levelup();
  await Promise.all([refreshPlayerData(), refreshGuilds()]);
}

async function joinGuild(guildId) {
  const res = await authFetch("/api/guild/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ guild_id: guildId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "가입 실패");
  SFX.npc();
  await Promise.all([refreshPlayerData(), refreshGuilds()]);
}

async function leaveGuild() {
  if (!confirm("정말 길드에서 탈퇴하시겠습니까?")) return;
  const res = await authFetch("/api/guild/leave", { method: "POST" });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "탈퇴 실패");
  await Promise.all([refreshPlayerData(), refreshGuilds()]);
}

async function editGuildNotice() {
  const notice = prompt("새 길드 공지를 입력하세요:", myGuild?.notice || "");
  if (!notice) return;
  const res = await authFetch("/api/guild/notice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ notice }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "수정 실패");
  await refreshPlayerData();
}

function renderGuildPanel() {
  const el = document.getElementById("guildPanel");
  if (!myPlayer) {
    el.innerHTML = "<div style='font-size:12px;color:#888;'>접속 후 이용 가능</div>";
    return;
  }

  if (myGuild) {
    const isLeader = myPlayer.guild_role === "leader";
    const membersHtml = (myGuild.members || [])
      .map((m) => {
        const tag = m.guild_role === "leader" ? "👑 " : "";
        return `<div class="row"><span>${tag}<b>Lv.${m.level}</b> ${m.username}</span></div>`;
      })
      .join("");

    el.innerHTML = `
      <div class="stat-line">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <b style="color:#8ce99a; font-size:13px;">&lt;${myGuild.name}&gt; (${(myGuild.members || []).length}/20)</b>
          <button class="btn-sm btn-danger" onclick="leaveGuild()">탈퇴</button>
        </div>
        <div style="margin-top:4px; color:#ced4da;">📢 ${myGuild.notice}
          ${isLeader ? `<button class="btn-sm btn-sub" style="margin-left:4px;" onclick="editGuildNotice()">수정</button>` : ""}
        </div>
      </div>
      ${membersHtml}
    `;
    return;
  }

  const listHtml = guildsList.length
    ? guildsList
        .map(
          (g) => `
          <div class="row">
            <div>
              <b>&lt;${g.name}&gt;</b> (${g.member_count}/20명)
              <div style="font-size:10px;color:#adb5bd;">${g.notice}</div>
            </div>
            <button class="btn-sm btn-green" onclick="joinGuild('${g.id}')">가입</button>
          </div>`
        )
        .join("")
    : "<div style='font-size:12px;color:#888;'>생성된 길드가 없습니다.</div>";

  el.innerHTML = `
    <div style="display:flex; gap:4px; margin-bottom:8px;">
      <input id="guildCreateInput" placeholder="새 길드명 (300G)" style="flex:1; font-size:12px; padding:4px 6px;" maxlength="12" />
      <button class="btn-sm btn-gold" onclick="createGuild()">창설</button>
    </div>
    ${listHtml}
  `;
}

function renderBestiary() {
  const el = document.getElementById("bestiaryList");
  const countEl = document.getElementById("bookCount");
  if (!myBestiary.length) {
    el.innerHTML = "<div style='font-size:12px;color:#888;'>접속 후 표시됩니다.</div>";
    return;
  }

  const unlockedCount = myBestiary.filter((b) => b.unlocked).length;
  countEl.textContent = `해금: ${unlockedCount}/${myBestiary.length}`;

  el.innerHTML = myBestiary
    .map((b) => {
      const spriteCanvas = SPRITES[b.type] ? SPRITES[b.type][0] : SPRITES.slime[0];
      const iconUrl = spriteCanvas.toDataURL();
      const filterCss = b.unlocked ? "" : "filter: brightness(0.15);";
      return `
        <div class="row" style="align-items:flex-start; padding:7px 0;">
          <img src="${iconUrl}" style="width:34px; height:34px; object-fit:contain; image-rendering:pixelated; ${filterCss}" />
          <div style="flex:1;">
            <div>
              <b>${b.unlocked ? b.name : "???"}</b>
              <span style="font-size:11px; color:#ffd43b;">(처치: ${b.kills}회)</span>
            </div>
            <div style="font-size:11px; color:#adb5bd;">📍 ${b.zone_label}</div>
            <div style="font-size:11px; color:#ced4da;">HP: ${b.hp} | ATK: ${b.atk} | EXP: ${b.exp}</div>
            <div style="font-size:11px; color:#8ce99a;">드랍: ${b.drops_label}</div>
          </div>
        </div>`;
    })
    .join("");
}

function renderForgePanel(stats) {
  const forgeEl = document.getElementById("forgePanel");
  const renderSlot = (slot, label, plus, equipped, costCfg, bonusDesc) => {
    if (!equipped) return `<div class="row"><span>${label}: 장착된 장비 없음</span></div>`;
    if (!costCfg) return `<div class="row"><span><b>${label} +${plus}강</b> (${bonusDesc})</span><span style="color:#ffd43b;">최고 단계!</span></div>`;
    const coreTxt = costCfg.core > 0 ? ` + 골렘핵 ${costCfg.core}` : "";
    return `
      <div class="row">
        <div>
          <div><b>${label} (+${plus} → +${plus + 1}강)</b> <span style="color:#69db7c;">(${Math.round(costCfg.rate * 100)}%)</span></div>
          <div style="font-size:11px;color:#adb5bd;">비용: ${costCfg.gold}G + 철광석 ${costCfg.ore}${coreTxt}</div>
        </div>
        <button class="btn-sm btn-gold" onclick="enhance('${slot}')">강화</button>
      </div>`;
  };

  forgeEl.innerHTML =
    renderSlot("weapon", "🗡️ 무기", stats.weapon_plus, stats.equipped_weapon, stats.next_weapon_enhance, "ATK+4/강") +
    renderSlot("armor", "🛡️ 방어구", stats.armor_plus, stats.equipped_armor, stats.next_armor_enhance, "HP+25/강");
}

function renderQuestPanel(quests) {
  const qEl = document.getElementById("questList");
  qEl.innerHTML = quests
    .map((q) => {
      let btn = `<button class="btn-sm" onclick="acceptQuest('${q.id}')">수락</button>`;
      let statusTxt = `<span style="color:#adb5bd;">수주 가능 (완료 ${q.completed_count}회)</span>`;
      if (q.status === "active") {
        if (q.progress >= q.target_count) {
          btn = `<button class="btn-sm btn-gold" onclick="claimQuest('${q.id}')">보상받기</button>`;
          statusTxt = `<span style="color:#ffd43b;">목표 달성! (${q.progress}/${q.target_count})</span>`;
        } else {
          btn = `<span style="font-size:11px;color:#74c0fc;">진행중 (${q.progress}/${q.target_count})</span>`;
          statusTxt = `<span style="color:#74c0fc;">${q.target_name} 사냥 중</span>`;
        }
      }
      return `
        <div class="row">
          <div>
            <div><b>${q.title}</b> (${q.target_name} ${q.target_count}마리)</div>
            <div style="font-size:11px;color:#8ce99a;">보상: ${q.reward_text} | ${statusTxt}</div>
          </div>
          ${btn}
        </div>`;
    })
    .join("");
}

async function shopBuy(itemId) {
  const res = await authFetch("/api/shop/buy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item_id: itemId, quantity: 1 }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "구매 실패");
  SFX.loot();
  await refreshPlayerData();
}

async function shopSell(itemId, name, maxQty) {
  const qty = parseInt(prompt(`${name} 몇 개를 상점에 팔까요? (최대 ${maxQty})`, String(maxQty)));
  if (!qty || qty <= 0) return;
  const res = await authFetch("/api/shop/sell", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item_id: itemId, quantity: qty }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "판매 실패");
  SFX.loot();
  await refreshPlayerData();
}

async function enhance(slot) {
  const res = await authFetch("/api/enhance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slot }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "강화 실패");

  if (data.success) {
    SFX.enhanceOk();
    alert(`✨ 강화 성공! +${data.new_plus}강이 되었습니다!`);
  } else {
    SFX.enhanceFail();
    alert(`💥 강화에 실패했습니다... (현재 +${data.new_plus}강 유지)`);
  }
  await refreshPlayerData();
}

async function acceptQuest(questId) {
  const res = await authFetch("/api/quest/accept", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quest_id: questId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "퀘스트 수락 실패");
  SFX.npc();
  await refreshPlayerData();
}

async function claimQuest(questId) {
  const res = await authFetch("/api/quest/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quest_id: questId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "보상 수령 실패");
  SFX.loot();
  await Promise.all([refreshPlayerData(), refreshRanking()]);
}

async function loadRecipes() {
  const res = await fetch("/api/recipes");
  const recipes = await res.json();
  const el = document.getElementById("recipeList");
  el.innerHTML = recipes
    .map((r) => {
      const ingText = r.ingredients.map((i) => `${i.name} ${i.qty}`).join(" + ");
      return `
        <div class="row">
          <div>
            <div><b>${r.result_item.name}</b> <span style="font-size:10px;color:#adb5bd;">(${r.result_item.description})</span></div>
            <div style="font-size:11px;color:#8ce99a;">재료: ${ingText}</div>
          </div>
          <button class="btn-sm" onclick="craft('${r.id}')">제작</button>
        </div>`;
    })
    .join("");
}

async function refreshRanking() {
  const res = await fetch("/api/ranking");
  const list = await res.json();
  const el = document.getElementById("rankingList");
  if (!list.length) {
    el.innerHTML = "<div style='font-size:12px;color:#888;'>데이터가 없습니다.</div>";
    return;
  }
  el.innerHTML = list
    .map((r, idx) => {
      const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `${idx + 1}.`;
      const isMe = myPlayer && r.username === myPlayer.username;
      return `
        <div class="row" style="${isMe ? "background:rgba(76,110,245,0.18); padding:5px 6px; border-radius:4px;" : ""}">
          <span><b>${medal} Lv.${r.level} [${r.job_name}]</b> ${r.username}</span>
          <span style="color:#ffd43b;">${r.gold.toLocaleString()} G</span>
        </div>`;
    })
    .join("");
}

async function craft(recipeId) {
  if (!myPlayer) return alert("로그인 후 이용해주세요.");
  const res = await authFetch("/api/craft", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipe_id: recipeId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "제작 실패");
  SFX.loot();
  await refreshPlayerData();
}

async function equip(itemId) {
  const res = await authFetch("/api/equip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item_id: itemId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "장착 실패");
  await refreshPlayerData();
}

async function unequip(slot) {
  const res = await authFetch("/api/unequip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slot }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "해제 실패");
  await refreshPlayerData();
}

async function useItem(itemId) {
  if (!myPlayer) return;
  const res = await authFetch("/api/use", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item_id: itemId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "사용 실패");
  await refreshPlayerData();
}

async function listOnMarket(itemId, itemName, maxQty) {
  const qty = parseInt(prompt(`${itemName} 몇 개를 판매할까요? (최대 ${maxQty})`, "1"));
  if (!qty || qty <= 0) return;
  const price = parseInt(prompt("총 판매 가격(Gold)을 입력하세요:", "50"));
  if (!price || price <= 0) return;

  const res = await authFetch("/api/market/list", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item_id: itemId, quantity: qty, total_price: price }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "등록 실패");
  await Promise.all([refreshPlayerData(), refreshMarket()]);
}

async function refreshMarket() {
  const q = document.getElementById("marketSearch")?.value || "";
  const itemType = document.getElementById("marketTypeFilter")?.value || "";
  const res = await fetch(`/api/market?q=${encodeURIComponent(q)}&item_type=${encodeURIComponent(itemType)}`);
  const listings = await res.json();
  const marketEl = document.getElementById("marketList");

  if (!listings.length) {
    marketEl.innerHTML = "<div style='font-size:12px;color:#888;'>조건에 맞는 매물이 없습니다.</div>";
    return;
  }

  marketEl.innerHTML = listings
    .map((m) => {
      const isMine = myPlayer && m.seller_id === myPlayer.id;
      return `
      <div class="row">
        <div>
          <div><b>${m.items.name}</b> x${m.quantity} <span style="color:#ffd43b;">(${m.total_price}G)</span></div>
          <div style="font-size:11px; color:#adb5bd;">판매자: ${m.players.username}</div>
        </div>
        ${
          isMine
            ? `<button class="btn-sm btn-danger" onclick="cancelMarket('${m.id}')">등록취소</button>`
            : `<button class="btn-sm" onclick="buyMarket('${m.id}')">구매</button>`
        }
      </div>`;
    })
    .join("");
}

async function buyMarket(listingId) {
  if (!myPlayer) return alert("로그인 후 구매할 수 있습니다.");
  const res = await authFetch("/api/market/buy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ listing_id: listingId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "구매 실패");
  SFX.loot();
  await Promise.all([refreshPlayerData(), refreshMarket()]);
}

async function cancelMarket(listingId) {
  if (!myPlayer) return;
  const res = await authFetch("/api/market/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ listing_id: listingId }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.detail || "취소 실패");
  await Promise.all([refreshPlayerData(), refreshMarket()]);
}

canvas.addEventListener("click", (e) => {
  if (!myPlayer || !currentZone.npcs) return;
  const rect = canvas.getBoundingClientRect();
  const cx = (e.clientX - rect.left) * (canvas.width / rect.width);
  const cy = (e.clientY - rect.top) * (canvas.height / rect.height);
  for (const npc of currentZone.npcs) {
    if (Math.hypot(cx - npc.x, cy - npc.y) <= 28) {
      openNpcSection(npc.role);
      break;
    }
  }
});

function sendMoveIfChanged() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  let dx = 0, dy = 0;
  if (keys["ArrowLeft"] || keys["KeyA"]) dx -= 1;
  if (keys["ArrowRight"] || keys["KeyD"]) dx += 1;
  if (keys["ArrowUp"] || keys["KeyW"]) dy -= 1;
  if (keys["ArrowDown"] || keys["KeyS"]) dy += 1;

  if (dx !== lastMove.dx || dy !== lastMove.dy) {
    lastMove = { dx, dy };
    ws.send(JSON.stringify({ type: "move", dx, dy }));
  }
}

window.addEventListener("keydown", (e) => {
  SFX.ensureCtx();
  const active = document.activeElement;
  const chatInput = document.getElementById("chatInput");

  if (e.code === "Enter") {
    if (active === chatInput) {
      e.preventDefault();
      sendChat();
      chatInput.blur();
      return;
    } else if (active.tagName !== "INPUT" && myPlayer) {
      e.preventDefault();
      chatInput.focus();
      return;
    }
  }

  if (active.tagName === "INPUT" || active.tagName === "SELECT") return;

  keys[e.code] = true;
  if (e.code === "Space") {
    e.preventDefault();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "attack" }));
      SFX.attack();
    }
  } else if (e.code === "KeyQ") {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "skill", skill: "q" }));
  } else if (e.code === "KeyE") {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "skill", skill: "e" }));
  } else if (e.code === "KeyF") {
    const me = myPlayer ? worldState.players.find((p) => p.id === myPlayer.id) : null;
    if (me && currentZone.npcs) {
      for (const npc of currentZone.npcs) {
        if (Math.hypot(me.x - npc.x, me.y - npc.y) <= 65) {
          openNpcSection(npc.role);
          break;
        }
      }
    }
  } else if (e.code === "Digit1") {
    useItem("hp_potion");
  }
  sendMoveIfChanged();
});

window.addEventListener("keyup", (e) => {
  keys[e.code] = false;
  sendMoveIfChanged();
});

function drawBackground(nowMs) {
  const theme = currentZone.theme;
  if (theme === "abyss") ctx.fillStyle = "#2b1619";
  else if (theme === "mine") ctx.fillStyle = "#242633";
  else if (theme === "ruins") ctx.fillStyle = "#211c2b";
  else ctx.fillStyle = "#263b2b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "rgba(255,255,255,0.04)";
  for (let x = 0; x < canvas.width; x += 40) {
    for (let y = 0; y < canvas.height; y += 40) {
      ctx.strokeRect(x, y, 40, 40);
      if ((x / 40 + y / 40) % 3 === 0) {
        ctx.fillStyle =
          theme === "abyss"
            ? "rgba(255,107,107,0.08)"
            : theme === "town"
            ? "rgba(105,219,124,0.05)"
            : "rgba(255,255,255,0.025)";
        ctx.fillRect(x + 8, y + 8, 6, 6);
      }
    }
  }

  if (currentZone.safe_x > 0) {
    ctx.fillStyle = "rgba(116, 192, 252, 0.1)";
    ctx.fillRect(0, 0, currentZone.safe_x, canvas.height);
    ctx.strokeStyle = "rgba(116, 192, 252, 0.45)";
    ctx.setLineDash([6, 6]);
    ctx.beginPath(); ctx.moveTo(currentZone.safe_x, 0); ctx.lineTo(currentZone.safe_x, canvas.height); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(165, 216, 255, 0.7)";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("마을 (안전지대)", currentZone.safe_x / 2, 72);
  }

  const angle = nowMs * 0.003;
  for (const pt of currentZone.portals) {
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(angle);
    ctx.strokeStyle = "#cc5de8";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 1.5); ctx.stroke();
    ctx.rotate(-angle * 2);
    ctx.strokeStyle = "#74c0fc";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 1.5); ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "rgba(204, 93, 232, 0.2)";
    ctx.beginPath(); ctx.arc(pt.x, pt.y, 20, 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "#e599f7";
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(pt.label, pt.x, pt.y - 30);
  }
}

function drawShadow(x, y, rx, ry) {
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.ellipse(x, y + 12, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawBottomHud(nowMs) {
  const me = myPlayer ? worldState.players.find((p) => p.id === myPlayer.id) : null;
  if (!me) return;

  ctx.fillStyle = "rgba(18, 20, 26, 0.82)";
  ctx.fillRect(0, canvas.height - 46, canvas.width, 46);
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath(); ctx.moveTo(0, canvas.height - 46); ctx.lineTo(canvas.width, canvas.height - 46); ctx.stroke();

  ctx.fillStyle = "#f08c00";
  ctx.fillRect(12, canvas.height - 36, 56, 26);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 13px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`Lv.${me.level}`, 40, canvas.height - 18);

  const hpRatio = Math.max(0, Math.min(1, me.hp / me.max_hp));
  ctx.fillStyle = "#2b2e3b";
  ctx.fillRect(78, canvas.height - 36, 170, 12);
  ctx.fillStyle = "#fa5252";
  ctx.fillRect(78, canvas.height - 36, 170 * hpRatio, 12);
  ctx.fillStyle = "#fff";
  ctx.font = "10px sans-serif";
  ctx.fillText(`HP ${Math.max(0, Math.round(me.hp))} / ${me.max_hp}`, 163, canvas.height - 26);

  const expRatio = Math.max(0, Math.min(1, me.exp / me.next_exp));
  ctx.fillStyle = "#2b2e3b";
  ctx.fillRect(78, canvas.height - 20, 170, 10);
  ctx.fillStyle = "#fcc419";
  ctx.fillRect(78, canvas.height - 20, 170 * expRatio, 10);
  ctx.fillStyle = "#fff";
  ctx.font = "9px sans-serif";
  ctx.fillText(`EXP ${me.exp} / ${me.next_exp} (${Math.floor(expRatio * 100)}%)`, 163, canvas.height - 12);

  const ui = JOB_SKILLS_UI[me.job] || JOB_SKILLS_UI.novice;
  const slots = [
    { key: "Space", label: ui.space, cdLeft: 0, color: "#495057" },
    { key: "Q", label: ui.q, cdLeft: Math.max(0, (skillCooldowns.q - nowMs) / 1000), color: "#e67700" },
    { key: "E", label: ui.e, cdLeft: Math.max(0, (skillCooldowns.e - nowMs) / 1000), color: "#1971c2" },
    { key: "1", label: "체력물약", cdLeft: 0, color: "#2b8a3e" },
  ];

  let sx = 280;
  for (const s of slots) {
    ctx.fillStyle = s.cdLeft > 0 ? "#212529" : s.color;
    ctx.fillRect(sx, canvas.height - 38, 110, 30);
    ctx.strokeStyle = "#868e96";
    ctx.strokeRect(sx, canvas.height - 38, 110, 30);

    ctx.fillStyle = "#fff";
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    if (s.cdLeft > 0) {
      ctx.fillStyle = "#ffa94d";
      ctx.fillText(`[${s.key}] ${s.cdLeft.toFixed(1)}초`, sx + 55, canvas.height - 19);
    } else {
      ctx.fillText(`[${s.key}] ${s.label}`, sx + 55, canvas.height - 19);
    }
    sx += 122;
  }
}

function drawTopHud() {
  ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
  ctx.fillRect(10, 10, 260, 42);
  ctx.fillStyle = "#ffd43b";
  ctx.font = "bold 12px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`📍 ${currentZone.name} (${worldState.players.length}명)`, 18, 27);

  const mapOrder = [
    { id: "town", label: "마을" },
    { id: "mine", label: "철광산" },
    { id: "ruins", label: "유적지" },
    { id: "abyss", label: "용암동굴" },
  ];
  let mx = 18;
  ctx.font = "10px sans-serif";
  mapOrder.forEach((m, idx) => {
    ctx.fillStyle = currentZone.id === m.id ? "#69db7c" : "#868e96";
    ctx.fillText(m.label, mx, 44);
    mx += ctx.measureText(m.label).width + 3;
    if (idx < mapOrder.length - 1) {
      ctx.fillStyle = "#495057";
      ctx.fillText("↔", mx, 44);
      mx += 13;
    }
  });

  if (bossStatus) {
    ctx.fillStyle = "rgba(40, 10, 50, 0.78)";
    ctx.fillRect(300, 10, 200, 26);
    ctx.strokeStyle = bossStatus.alive ? "#f06595" : "#868e96";
    ctx.strokeRect(300, 10, 200, 26);
    ctx.fillStyle = bossStatus.alive ? "#ffd43b" : "#ced4da";
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    const msg = bossStatus.alive ? `👑 ${bossStatus.name} 출현 중!` : `⏳ 보스 부활까지 ${bossStatus.respawn_in}초`;
    ctx.fillText(msg, 400, 27);
  }

  const active = myQuests.filter((q) => q.status === "active");
  if (!active.length) return;

  const h = 22 + active.length * 16;
  ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
  ctx.fillRect(canvas.width - 200, 10, 190, h);
  ctx.fillStyle = "#b197fc";
  ctx.font = "bold 11px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("📜 진행 중인 퀘스트", canvas.width - 192, 25);

  active.forEach((q, idx) => {
    const done = q.progress >= q.target_count;
    ctx.fillStyle = done ? "#ffd43b" : "#dee2e6";
    ctx.font = "11px sans-serif";
    const status = done ? "완료!" : `${q.progress}/${q.target_count}`;
    ctx.fillText(`• ${q.title} (${status})`, canvas.width - 192, 42 + idx * 16);
  });
}

function drawPlayerWeaponAndHat(p, sprite, nowMs) {
  const job = p.job || "novice";
  const dir = p.facing === "left" ? -1 : 1;

  // 1. 직업별 모자/장식
  if (job === "mage") {
    ctx.fillStyle = "#5f3dc4";
    ctx.beginPath();
    ctx.moveTo(p.x - 14, p.y - 14);
    ctx.lineTo(p.x + 14, p.y - 14);
    ctx.lineTo(p.x, p.y - 31);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffd43b";
    ctx.fillRect(p.x - 15, p.y - 16, 30, 3);
  } else if (job === "archer") {
    ctx.fillStyle = "#2b8a3e";
    ctx.fillRect(p.x - 11, p.y - 20, 22, 5);
    ctx.fillStyle = "#69db7c";
    ctx.fillRect(p.x - dir * 8, p.y - 27, 4, 8);
  } else if (job === "warrior") {
    ctx.fillStyle = "#adb5bd";
    ctx.fillRect(p.x - 11, p.y - 20, 22, 4);
    ctx.fillStyle = "#fa5252";
    ctx.fillRect(p.x - 2, p.y - 26, 5, 7);
  }

  // 2. 직업별 무기 (마법사 지팡이 / 궁수 활 / 전사 대검)
  let swingAngle = p.attack_anim > 0 ? dir * 1.3 : dir * 0.25;
  if (p.spin_anim > 0) swingAngle = nowMs * 0.03;

  ctx.save();
  ctx.translate(p.x + (p.spin_anim > 0 ? 0 : dir * 13), p.y + 3);
  ctx.rotate(swingAngle);

  if (job === "mage") {
    ctx.fillStyle = "#845ef7";
    ctx.fillRect(-1.5, -24, 3, 26);
    ctx.fillStyle = "#74c0fc";
    ctx.beginPath();
    ctx.arc(0, -26, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (job === "archer") {
    ctx.strokeStyle = "#d97706";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, -8, 12, -1.2, 1.2);
    ctx.stroke();
    ctx.strokeStyle = "#e9ecef";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(4, -19);
    ctx.lineTo(4, 3);
    ctx.stroke();
  } else if (p.equipped_weapon) {
    const plus = p.weapon_plus || 0;
    if (plus >= 3 || p.equipped_weapon === "flame_sword") {
      ctx.shadowColor =
        p.equipped_weapon === "flame_sword"
          ? "#ff6b6b"
          : plus >= 7
          ? "#ffd43b"
          : plus >= 5
          ? "#da77f2"
          : "#74c0fc";
      ctx.shadowBlur = 10;
    }
    const wWidth = job === "warrior" ? 6 : 4;
    ctx.fillStyle =
      p.equipped_weapon === "flame_sword"
        ? "#ff922b"
        : p.equipped_weapon === "iron_sword"
        ? "#e7f5ff"
        : "#63e6be";
    ctx.fillRect(-wWidth / 2, -26, wWidth, 26);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffd43b";
    ctx.fillRect(-6, -3, 12, 3);
  } else {
    ctx.fillStyle = "#adb5bd";
    ctx.fillRect(-1.5, -14, 3, 14);
    ctx.fillStyle = "#868e96";
    ctx.fillRect(-3.5, -2, 7, 2);
  }
  ctx.restore();
}

function render(nowMs = 0) {
  ctx.imageSmoothingEnabled = false;
  drawBackground(nowMs);

  const animFrame = Math.floor(nowMs / 220) % 2;
  const walkFrame = Math.floor(nowMs / 140) % 2;
  const me = myPlayer ? worldState.players.find((p) => p.id === myPlayer.id) : null;

  for (let i = skillEffects.length - 1; i >= 0; i--) {
    const fx = skillEffects[i];
    const progress = 1 - fx.life / fx.maxLife;
    const r = fx.radius + (fx.maxRadius - fx.radius) * progress;
    ctx.strokeStyle = `rgba(${fx.color || "255, 212, 59"}, ${1 - progress})`;
    ctx.lineWidth = 6 * (1 - progress) + 1;
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
    fx.life -= 1;
    if (fx.life <= 0) skillEffects.splice(i, 1);
  }

  for (let i = levelupEffects.length - 1; i >= 0; i--) {
    const lv = levelupEffects[i];
    const alpha = lv.life / lv.maxLife;
    ctx.fillStyle = `rgba(255, 212, 59, ${alpha * 0.45})`;
    ctx.fillRect(lv.x - 22, lv.y - 110, 44, 125);
    lv.life -= 1;
    if (lv.life <= 0) levelupEffects.splice(i, 1);
  }

  const drawList = [];
  for (const ob of currentZone.obstacles) drawList.push({ kind: "obstacle", y: ob.y, data: ob });
  for (const npc of currentZone.npcs || []) drawList.push({ kind: "npc", y: npc.y, data: npc });
  for (const m of worldState.monsters) drawList.push({ kind: "monster", y: m.y, data: m });
  for (const p of worldState.players) drawList.push({ kind: "player", y: p.y, data: p });
  drawList.sort((a, b) => a.y - b.y);

  for (const item of drawList) {
    if (item.kind === "obstacle") {
      const ob = item.data;
      const sprite = SPRITES.obstacles[ob.type];
      drawShadow(ob.x, ob.y + 4, 18, 7);
      if (sprite) ctx.drawImage(sprite, ob.x - sprite.width / 2, ob.y - sprite.height / 2 - 4);
    } else if (item.kind === "npc") {
      const npc = item.data;
      const sprite = SPRITES.npcs[npc.id];
      drawShadow(npc.x, npc.y + 4, 14, 6);
      if (sprite) ctx.drawImage(sprite, npc.x - sprite.width / 2, npc.y - sprite.height / 2);

      ctx.fillStyle = "#ffe066";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(npc.name, npc.x, npc.y - 24);

      if (me && Math.hypot(me.x - npc.x, me.y - npc.y) <= 65) {
        ctx.fillStyle = "#69db7c";
        ctx.font = "bold 11px sans-serif";
        ctx.fillText("[F] 대화", npc.x, npc.y - 38);
      }
    } else if (item.kind === "monster") {
      const m = item.data;
      const frames = SPRITES[m.type] || SPRITES.slime;
      const sprite = frames[animFrame];
      const isBoss = m.type === "ancient_golem" || m.type === "lava_dragon";

      drawShadow(m.x, m.y, isBoss ? 24 : 15, isBoss ? 9 : 6);

      ctx.save();
      ctx.translate(m.x, m.y);
      if (m.facing === "left") ctx.scale(-1, 1);
      ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
      ctx.restore();

      const hpRatio = Math.max(0, m.hp / m.max_hp);
      const barW = isBoss ? 54 : 36;
      const topY = m.y - sprite.height / 2 - 10;
      ctx.fillStyle = "#000";
      ctx.fillRect(m.x - barW / 2, topY, barW, 5);
      ctx.fillStyle = isBoss ? "#f06595" : "#51cf66";
      ctx.fillRect(m.x - barW / 2, topY, barW * hpRatio, 5);

      ctx.fillStyle = isBoss ? "#ffd43b" : "#fff";
      ctx.font = isBoss ? "bold 11px sans-serif" : "11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(m.name, m.x, m.y + sprite.height / 2 + 12);
    } else if (item.kind === "player") {
      const p = item.data;
      const isMe = myPlayer && p.id === myPlayer.id;
      const isPartyMate = !isMe && myParty && p.party_id === myParty.id;
      const isMoving = Math.abs(p.dx) > 0.01 || Math.abs(p.dy) > 0.01;
      const armorKey = p.equipped_armor && SPRITES.player[p.equipped_armor] ? p.equipped_armor : "default";
      const set = SPRITES.player[armorKey];
      const sprite = isMoving ? (walkFrame === 0 ? set.walk1 : set.walk2) : set.idle;

      drawShadow(p.x, p.y + 4, 14, 6);

      if (p.attack_anim > 0 && p.job !== "mage" && p.job !== "archer") {
        const dir = p.facing === "left" ? -1 : 1;
        const slashR = p.job === "warrior" ? 60 : 48;
        ctx.strokeStyle = p.job === "warrior" ? "rgba(255, 107, 107, 0.8)" : "rgba(255, 212, 59, 0.75)";
        ctx.lineWidth = p.job === "warrior" ? 5 : 4;
        ctx.beginPath();
        if (dir === 1) ctx.arc(p.x + 8, p.y, slashR, -0.9, 0.9);
        else ctx.arc(p.x - 8, p.y, slashR, Math.PI - 0.9, Math.PI + 0.9);
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.facing === "left") ctx.scale(-1, 1);
      ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
      ctx.restore();

      drawPlayerWeaponAndHat(p, sprite, nowMs);

      const hpRatio = Math.max(0, p.hp / p.max_hp);
      const topY = p.y - sprite.height / 2 - 14;
      ctx.fillStyle = "#000";
      ctx.fillRect(p.x - 16, topY, 32, 4);
      ctx.fillStyle = isMe || isPartyMate ? "#40c057" : "#74c0fc";
      ctx.fillRect(p.x - 16, topY, 32 * hpRatio, 4);

      ctx.fillStyle = isMe ? "#ffd43b" : isPartyMate ? "#63e6be" : "#fff";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`Lv.${p.level} [${p.job_name}] ${p.username}`, p.x, topY - 5);

      if (p.guild_name) {
        ctx.fillStyle = "#8ce99a";
        ctx.font = "10px sans-serif";
        ctx.fillText(`<${p.guild_name}>`, p.x, topY - 17);
      }

      const bubble = chatBubbles[p.id];
      if (bubble && nowMs < bubble.expiresAt) {
        ctx.font = "11px sans-serif";
        const textW = ctx.measureText(bubble.text).width;
        const bw = Math.min(200, textW + 14);
        const bx = p.x - bw / 2;
        const by = topY - (p.guild_name ? 46 : 38);
        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.fillRect(bx, by, bw, 20);
        ctx.strokeStyle = "#343a40";
        ctx.strokeRect(bx, by, bw, 20);
        ctx.fillStyle = "#1a1c23";
        ctx.fillText(bubble.text, p.x, by + 14, 190);
      }
    }
  }

  // 직업별 투사체 렌더링
  for (const pr of worldState.projectiles) {
    const angle = Math.atan2(pr.vy, pr.vx);
    ctx.save();
    ctx.translate(pr.x, pr.y);
    ctx.rotate(angle);
    if (pr.kind === "magic_bolt") {
      ctx.fillStyle = "#b197fc";
      ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#e5dbff";
      ctx.beginPath(); ctx.arc(2, 0, 3, 0, Math.PI * 2); ctx.fill();
    } else if (pr.kind === "fireball") {
      ctx.fillStyle = "#fa5252";
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ffd43b";
      ctx.beginPath(); ctx.arc(2, 0, 5, 0, Math.PI * 2); ctx.fill();
    } else if (pr.kind === "arrow" || pr.kind === "pierce_arrow") {
      ctx.fillStyle = pr.kind === "pierce_arrow" ? "#ffd43b" : "#f8f9fa";
      ctx.fillRect(-10, -1.5, 20, pr.kind === "pierce_arrow" ? 4 : 2.5);
      ctx.fillStyle = pr.kind === "pierce_arrow" ? "#ff922b" : "#74c0fc";
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(6, -4); ctx.lineTo(6, 4); ctx.closePath(); ctx.fill();
    } else {
      ctx.strokeStyle = "#74c0fc";
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(-4, 0, 14, -0.9, 0.9); ctx.stroke();
    }
    ctx.restore();
  }

  for (let i = floatingTexts.length - 1; i >= 0; i--) {
    const ft = floatingTexts[i];
    ctx.fillStyle = ft.color;
    ctx.font = ft.big ? "bold 16px sans-serif" : "bold 13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(ft.text, ft.x, ft.y);
    ft.y -= 0.7;
    ft.life -= 1;
    if (ft.life <= 0) floatingTexts.splice(i, 1);
  }

  drawTopHud();
  drawBottomHud(nowMs);
  requestAnimationFrame(render);
}

tryAutoLogin();
requestAnimationFrame(render);