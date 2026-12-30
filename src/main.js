import { CHARACTERS, POWER, calcDamage } from "./constants.js";
import { MAPS } from "./maps.js";
import { CARDS, CARD_IDS, calcStats } from "./cards.js";
import { loadSave, persistSave, levelUpChar, levelUpSkill, pullGacha, applyMatchResult } from "./storage.js";
import { NetManager, findOrCreateAutoMatch } from "./net.js";


const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
let shakeTimer = 0;
let shakePower = 0;
let particles = []; // ガード破壊の破片など

let flashes = []; // マズルフラッシュ用
let petals = Array.from({ length: 18 }, () => ({
  x: Math.random() * canvas.width,
  y: Math.random() * canvas.height,
  vx: -18 - Math.random() * 20,
  vy: 14 + Math.random() * 22,
  size: 2 + Math.random() * 3,
  rot: Math.random() * Math.PI * 2,
  vrot: (Math.random() - 0.5) * 2,
  color: Math.random() < 0.6 ? "rgba(244, 180, 180, 0.45)" : "rgba(212, 166, 74, 0.35)",
}));

let save = loadSave();
let mode = "lobby"; // "lobby" | "battle"

const RULES = [
  { id: "deathmatch", name: "デスマッチ" },
  { id: "kills", name: "キル数勝負" },
  { id: "zone", name: "陣地占領" },
];

// 試合状態
let isOnline = false;
let netSyncTimer = 0;
const netStatusEl = document.getElementById("net-status");
let match = null;
let player = null;
let cpu = null;
let projectiles = [];
let slashes = [];
let mines = [];
let grenades = [];
let floats = [];

const keys = {};
const mouse = { x: canvas.width / 2, y: canvas.height / 2, down: false, clicked: false };

function triggerShake(power = 8, duration = 0.22) {
  shakePower = power;
  shakeTimer = duration;
}

function spawnParticles(x, y, color, count = 14) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 90 + Math.random() * 190;
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.45, color });
  }
}

function getRankBadge(rp) {
  if (rp >= 400) return { label: `師範・マスター (${rp} RP)`, cls: "master" };
  if (rp >= 250) return { label: `金・ゴールド (${rp} RP)`, cls: "gold" };
  if (rp >= 150) return { label: `銀・シルバー (${rp} RP)`, cls: "silver" };
  return { label: `銅・ブロンズ (${rp} RP)`, cls: "" };
}
// ---------- ロビーUI ----------
const elLobby = document.getElementById("lobby");
const elBattle = document.getElementById("battle");
const elResult = document.getElementById("result-modal");
const elSlot0 = document.getElementById("slot0");
const elSlot1 = document.getElementById("slot1");


function renderLobby() {
  document.getElementById("username-input").value = save.username;
  document.getElementById("rp-text").textContent = save.rp;
  document.getElementById("gacha-count").textContent = save.gachaCount;
  document.getElementById("exp-mat").textContent = save.items.expMat;
  document.getElementById("skill-mat").textContent = save.items.skillMat;

  const charId = save.selectedChar;
  document.querySelectorAll("[data-char]").forEach((b) => {
    b.classList.toggle("active", b.dataset.char === charId);
  });

  const chSave = save.chars[charId];
  const st = calcStats(charId, chSave.level, chSave.skillLevel, chSave.slots);
  document.getElementById("char-stats").innerHTML = `
    <b>${CHARACTERS[charId].name}</b><br/>
    キャラLv: <b>${chSave.level} / 100</b> スキルLv: <b>${chSave.skillLevel} / 5</b><br/>
    開幕HP: <b>${st.openingHp}</b>（ガード耐久: ${Math.round(st.openingHp * 0.5)}）<br/>
    開幕AT: <b>${st.openingAt}</b> 移動速度: <b>${Math.round(st.speed)}</b>
  `;

  // スロット選択肢
  [elSlot0, elSlot1].forEach((sel, idx) => {
    sel.innerHTML = `<option value="">-- なし --</option>`;
    for (const id of CARD_IDS) {
      const count = save.ownedCards[id] || 0;
      if (count <= 0 && chSave.slots[idx] !== id) continue;
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = `${CARDS[id].name} (${CARDS[id].desc}) [所持:${count}]`;
      if (chSave.slots[idx] === id) opt.selected = true;
      sel.appendChild(opt);
    }
  });

  document.getElementById("synergy-text").textContent = st.synergy
    ? `シナジー発動: 【${st.synergy.name}】 ${st.synergy.desc}`
    : "シナジー: なし";
  const rb = getRankBadge(save.rp);
  const badgeEl = document.getElementById("rank-badge");
  if (badgeEl) { badgeEl.textContent = rb.label; badgeEl.className = `rank-badge ${rb.cls}`; }
  const homeChar = document.getElementById("home-char-name");
  if (homeChar) homeChar.textContent = `出陣キャラ: ${CHARACTERS[save.selectedChar].name}`;

  const synBox = document.getElementById("synergy-text");
  if (synBox) synBox.classList.toggle("active", Boolean(st.synergy));
}
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.add("hidden"));
    btn.classList.add("active");
    document.querySelector(`[data-pane="${btn.dataset.tab}"]`).classList.remove("hidden");
  });
});
function getMyProfile() {
  const ch = save.chars[save.selectedChar];
  return {
    username: save.username,
    charId: save.selectedChar,
    level: ch.level,
    skillLevel: ch.skillLevel,
    slots: ch.slots,
  };
}


const net = new NetManager({
  onStatus: (msg) => { netStatusEl.textContent = msg; },
  onMatchReady: (role, enemyProfile) => {
    isOnline = true;
    if (role === "host") {
      const rule = RULES[Math.floor(Math.random() * RULES.length)];
      const map = MAPS[Math.floor(Math.random() * MAPS.length)];
      net.send({ type: "init", rule, map, enemyProfile: getMyProfile() });
      startMatch({ online: true, role, enemyProfile, rule, map });
    }
  },
  onData: (msg) => {
    if (msg.type === "init" && mode === "lobby") {
      isOnline = true;
      startMatch({ online: true, role: "guest", enemyProfile: msg.enemyProfile, rule: msg.rule, map: msg.map });
    } else if (msg.type === "state" && cpu) {
      cpu.x = msg.x;
      cpu.y = msg.y;
      cpu.angle = msg.angle;
      cpu.hp = msg.hp;
      cpu.guardActive = msg.guardActive;
      cpu.guardBroken = msg.guardBroken;
    } else if (msg.type === "shoot" && cpu) {
      tryAttack(cpu, player, true);
    } else if (msg.type === "sk1" && cpu) {
      useSkill1(cpu, player);
    } else if (msg.type === "sk2" && cpu) {
      useSkill2(cpu, player);
    } else if (msg.type === "result") {
      finishMatch(!msg.isWinner, "相手が試合を終了しました");
    }
  },
  onDisconnect: () => {
    if (mode === "battle" && isOnline) {
      finishMatch(true, "相手が切断しました（不戦勝）");
    }
  },
});

document.getElementById("btn-create-room").addEventListener("click", () => {
  const code = document.getElementById("room-code-input").value.trim() || "1234";
  net.createRoom(code, getMyProfile());
});
document.getElementById("btn-join-room").addEventListener("click", () => {
  const code = document.getElementById("room-code-input").value.trim() || "1234";
  net.joinRoom(code, getMyProfile());
});
document.getElementById("btn-auto-match").addEventListener("click", () => {
  findOrCreateAutoMatch(net, getMyProfile(), (msg) => { netStatusEl.textContent = msg; });
});

document.getElementById("username-input").addEventListener("change", (e) => {
  save.username = e.target.value.trim() || "Player";
  persistSave(save);
});
document.querySelectorAll("[data-char]").forEach((btn) => {
  btn.addEventListener("click", () => {
    save.selectedChar = btn.dataset.char;
    persistSave(save);
    renderLobby();
  });
});
document.getElementById("btn-lvup").addEventListener("click", () => {
  if (levelUpChar(save, save.selectedChar)) renderLobby();
});
document.getElementById("btn-sklvup").addEventListener("click", () => {
  if (levelUpSkill(save, save.selectedChar)) renderLobby();
});
document.getElementById("btn-gacha").addEventListener("click", () => {
  const id = pullGacha(save);
  const cardEl = document.getElementById("gacha-card");
  const groupClass = { "攻": "atk", "体": "hp", "防": "def", "技": "sk", "足": "spd", "反": "rev" };
  if (cardEl) {
    cardEl.className = `gacha-card card-chip ${groupClass[CARDS[id].group] || ""}`;
    cardEl.textContent = `【${CARDS[id].name}】 ${CARDS[id].desc}`;
    void cardEl.offsetWidth; // アニメーション再再生
    cardEl.classList.add("flip");
  }
  document.getElementById("gacha-log").textContent = `ガチャ結果: 【${CARDS[id].name}】 ${CARDS[id].desc} を獲得！`;
  renderLobby();
});
[elSlot0, elSlot1].forEach((sel, idx) => {
  sel.addEventListener("change", () => {
    save.chars[save.selectedChar].slots[idx] = sel.value || null;
    persistSave(save);
    renderLobby();
  });
});
document.getElementById("btn-start-cpu").addEventListener("click", startMatch);
document.getElementById("btn-quit").addEventListener("click", () => finishMatch(false, "リタイア"));
document.getElementById("btn-back-lobby").addEventListener("click", () => {
  elResult.classList.add("hidden");
  elBattle.classList.add("hidden");
  elLobby.classList.remove("hidden");
  mode = "lobby";
  renderLobby();
});

// ---------- エンティティ生成 ----------
function createFighter(charId, level, skillLevel, slots, x, y, isCpu) {
  const c = CHARACTERS[charId];
  const st = calcStats(charId, level, skillLevel, slots);
  return {
    isCpu,
    charId,
    level,
    skillLevel,
    hitFlash: 0,
    x, y,
    r: 18,
    angle: isCpu ? Math.PI : 0,
    stats: st,
    hp: st.openingHp,
    guardHp: Math.round(st.openingHp * 0.5),
    guardMaxHp: Math.round(st.openingHp * 0.5),
    guardActive: false,
    guardBroken: false,
    ammo: c.weapon.magSize,
    reloadTimer: 0,
    fireTimer: 0,
    sk1Timer: 0,
    sk2Timer: 0,
    dashTimer: 0,
    dashVx: 0,
    dashVy: 0,
    subWeapon: "pistol",
    // CPU用
    aiStrafeDir: 1,
    aiSwitchTimer: 1.5,
  };
}

function startMatch(opts = null) {
  isOnline = Boolean(opts?.online);
  const rule = opts?.rule || RULES[Math.floor(Math.random() * RULES.length)];
  const map = opts?.map || MAPS[Math.floor(Math.random() * MAPS.length)];
  match = { rule, map, timeLeft: 300, playerKills: 0, cpuKills: 0, playerZone: 0, cpuZone: 0 };

  const pSave = save.chars[save.selectedChar];
  const isGuest = opts?.role === "guest";
  player = createFighter(
    save.selectedChar, pSave.level, pSave.skillLevel, pSave.slots,
    isGuest ? canvas.width - 100 : 100, canvas.height / 2, false
  );

  if (isOnline && opts.enemyProfile) {
    const ep = opts.enemyProfile;
    cpu = createFighter(
      ep.charId, ep.level, ep.skillLevel, ep.slots,
      isGuest ? 100 : canvas.width - 100, canvas.height / 2, true
    );
  } else {
    const charIds = ["A", "B", "C"];
    const cpuChar = charIds[Math.floor(Math.random() * charIds.length)];
    const cpuLv = Math.max(1, Math.min(100, pSave.level + Math.floor(Math.random() * 11 - 5)));
    const cpuSkLv = 1 + Math.floor(Math.random() * 5);
    const cpuSlots = [
      CARD_IDS[Math.floor(Math.random() * CARD_IDS.length)],
      CARD_IDS[Math.floor(Math.random() * CARD_IDS.length)],
    ];
    cpu = createFighter(cpuChar, cpuLv, cpuSkLv, cpuSlots, canvas.width - 100, canvas.height / 2, true);
  }

  projectiles = []; slashes = []; mines = []; grenades = []; floats = [];
  document.getElementById("rule-text").textContent = `ルール: ${rule.name}`;
  document.getElementById("map-text").textContent = `マップ: ${map.name}`;
  elLobby.classList.add("hidden");
  elBattle.classList.remove("hidden");
  mode = "battle";
}

function finishMatch(isWin, reason) {
  if (mode !== "battle") return;
  mode = "lobby";
  applyMatchResult(save, isWin);
  document.getElementById("result-title").textContent = isWin ? "VICTORY!" : "DEFEAT...";
  document.getElementById("result-detail").textContent =
    `${reason} ／ RP ${isWin ? "+10" : "-5"}（現在RP: ${save.rp}）`;
  elResult.classList.remove("hidden");
}

// ---------- 入力 ----------
window.addEventListener("keydown", (e) => {
  if (mode !== "battle") return;
  const k = e.key.toLowerCase();
  if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) e.preventDefault();
  if (!keys[k]) {
    if (k === " ") mouse.clicked = true;
    if (k === "r") useSkill1(player, cpu);
    if (k === "q") useSkill2(player, cpu);
    if (k === "e" && player.charId === "B") {
      player.subWeapon = player.subWeapon === "pistol" ? "dagger" : "pistol";
      addFloat(player.x, player.y - 34, player.subWeapon === "pistol" ? "拳銃" : "短剣", "#ecc94b");
    }
  }
  keys[k] = true;
});
window.addEventListener("keyup", (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener("mousemove", (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = e.clientX - rect.left;
  mouse.y = e.clientY - rect.top;
});
canvas.addEventListener("mousedown", (e) => { if (e.button === 0) { mouse.down = true; mouse.clicked = true; } });
window.addEventListener("mouseup", (e) => { if (e.button === 0) mouse.down = false; });

// ---------- ヘルパー ----------
function getEffectiveAt(f) {
  let at = f.stats.openingAt;
  if (f.hp <= f.stats.openingHp * 0.2) {
    at = Math.round(at * (1 + f.stats.lowHpAtBonus) * f.stats.lowHpSynergyMult);
  }
  return at;
}

function rectCircleCollide(rx, ry, rw, rh, cx, cy, cr) {
  const nx = Math.max(rx, Math.min(cx, rx + rw));
  const ny = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - nx, dy = cy - ny;
  return dx * dx + dy * dy < cr * cr;
}

function moveWithWalls(entity, dx, dy) {
  const walls = match.map.walls;
  entity.x = Math.max(entity.r, Math.min(canvas.width - entity.r, entity.x + dx));
  for (const w of walls) {
    if (rectCircleCollide(w.x, w.y, w.w, w.h, entity.x, entity.y, entity.r)) { entity.x -= dx; break; }
  }
  entity.y = Math.max(entity.r, Math.min(canvas.height - entity.r, entity.y + dy));
  for (const w of walls) {
    if (rectCircleCollide(w.x, w.y, w.w, w.h, entity.x, entity.y, entity.r)) { entity.y -= dy; break; }
  }
}

function addFloat(x, y, text, color = "#fff") {
  floats.push({ x, y, text, color, life: 0.85 });
}

function applyDamage(target, attacker, rawAmount, color = "#ffd166") {
  const amount = Math.round(rawAmount * target.stats.dmgTakenMult);
  if (target.guardActive && !target.guardBroken) {
    target.guardHp -= amount;
    addFloat(target.x, target.y - 26, `GUARD -${amount}`, "#63b3ed");
    if (target.guardHp <= 0) {
      target.guardHp = 0;
      target.guardBroken = true;
      triggerShake(10, 0.25);
      spawnParticles(target.x, target.y, "#63b3ed", 18);
      target.guardActive = false;
      addFloat(target.x, target.y - 44, "BREAK!", "#fc8181");
    }
    return;
  }
  target.hp = Math.max(0, target.hp - amount);
  target.hitFlash = 0.09;
  addFloat(target.x, target.y - 24, `-${amount}`, color);

  if (target.hp === 0) {
    if (match.rule.id === "deathmatch") {
      finishMatch(target.isCpu, target.isCpu ? "CPUを撃破！" : "撃破された…");
    } else {
      if (target.isCpu) match.playerKills++;
      else match.cpuKills++;
      target.hp = target.stats.openingHp;
      target.x = target.isCpu ? canvas.width - 100 : 100;
      target.y = canvas.height / 2;
      addFloat(target.x, target.y - 30, "RESPAWN", "#a0aec0");
    }
  }
}

function spawnBullet(x, y, angle, speed, damage, owner, pierce = false, r = 5, color = "#fff", extra = {}) {
  projectiles.push({
    x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    startX: x, startY: y, damage, owner, pierce, hit: false, r, color, life: 2.0,
    trail: [{ x, y }],
    ...extra,
  });
  // マズルフラッシュ（銃口の光）
  if (!extra.isCrescent) {
    flashes.push({
      x: x + Math.cos(angle) * 20,
      y: y + Math.sin(angle) * 20,
      r: 12,
      life: 0.07,
      color,
    });
  }
}

function tryAttack(f, enemy, wantShoot) {
  const c = CHARACTERS[f.charId];
  const w = c.weapon;
  if (!wantShoot || f.fireTimer > 0 || f.reloadTimer > 0) return;

  const isDagger = f.charId === "B" && f.subWeapon === "dagger";

  // 短剣時は弾薬を消費せず、リロードもしない
  if (!isDagger && w.magSize !== Infinity) {
    if (f.ammo <= 0) { f.reloadTimer = w.reloadTime; return; }
    f.ammo--;
    if (f.ammo === 0) f.reloadTimer = w.reloadTime;
  }
  f.fireTimer = isDagger ? 0.28 : w.fireRate;
  const at = getEffectiveAt(f);

  if (f.charId === "A") {
    const range = 85; // ← Type A（刀）のリーチはここで調整
    slashes.push({ x: f.x, y: f.y, angle: f.angle, range, life: 0.14 });
    if (Math.hypot(enemy.x - f.x, enemy.y - f.y) <= range + enemy.r) {
      let diff = Math.abs(Math.atan2(enemy.y - f.y, enemy.x - f.x) - f.angle);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < Math.PI / 2.2) applyDamage(enemy, f, calcDamage(at, 1.0));
    }
  } else if (f.charId === "B") {
    if (isDagger) {
      const range = 55; // ← Type B（短剣）のリーチはここで調整
      slashes.push({ x: f.x, y: f.y, angle: f.angle, range, life: 0.12 });
      if (Math.hypot(enemy.x - f.x, enemy.y - f.y) <= range + enemy.r) {
        let diff = Math.abs(Math.atan2(enemy.y - f.y, enemy.x - f.x) - f.angle);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        if (diff < Math.PI / 2.4) applyDamage(enemy, f, calcDamage(at, 1.15), "#faf089");
      }
    } else {
      spawnBullet(f.x, f.y, f.angle, 680, calcDamage(at, 1.0), f.isCpu ? "cpu" : "player", false, 5, "#ecc94b");
    }
  } else {
    const spread = (Math.random() - 0.5) * 0.08;
    spawnBullet(f.x, f.y, f.angle + spread, 720, calcDamage(at, 0.7), f.isCpu ? "cpu" : "player", false, 4, "#4fd1c5");
  }
}

function useSkill1(f, enemy) {
  if (f.sk1Timer > 0) return;
  f.sk1Timer = f.stats.sk1Cd;
  const dmg = Math.round(calcDamage(getEffectiveAt(f), f.charId === "B" ? POWER.LARGE : POWER.MEDIUM) * f.stats.skillDmgMult);
  if (f.charId === "A") {
    f.dashTimer = 0.2;
    f.dashVx = Math.cos(f.angle) * 650;
    f.dashVy = Math.sin(f.angle) * 650;
    spawnBullet(f.x, f.y, f.angle, 560, dmg, f.isCpu ? "cpu" : "player", false, 8, "#f56565");
  } else if (f.charId === "B") {
    f.x = Math.max(f.r, Math.min(canvas.width - f.r, enemy.x - Math.cos(enemy.angle) * 52));
    f.y = Math.max(f.r, Math.min(canvas.height - f.r, enemy.y - Math.sin(enemy.angle) * 52));
    slashes.push({ x: f.x, y: f.y, angle: Math.atan2(enemy.y - f.y, enemy.x - f.x), range: 64, life: 0.2 });
    applyDamage(enemy, f, dmg, "#ff6b6b");
  } else {
    mines.push({ x: f.x, y: f.y, r: 24, damage: dmg, owner: f.isCpu ? "cpu" : "player", armTimer: 0.6 });
  }
  if (isOnline && !f.isCpu) net.send({ type: "sk1" });
}

function useSkill2(f, enemy) {
  if (f.sk2Timer > 0) return;
  f.sk2Timer = f.stats.sk2Cd;
  const dmg = Math.round(calcDamage(getEffectiveAt(f), f.charId === "A" ? POWER.LARGE : POWER.MEDIUM) * f.stats.skillDmgMult);
  if (f.charId === "A") {
    // 貫通する大きな三日月斬撃を1発飛ばす
    spawnBullet(f.x, f.y, f.angle, 560, dmg, f.isCpu ? "cpu" : "player", true, 34, "#f56565", {
      isCrescent: true,
      angle: f.angle,
      life: 1.4,
    });
  } else if (f.charId === "B") {
    const w = CHARACTERS[f.charId].weapon;
    const used = Math.max(1, f.ammo);
    f.ammo = 0; f.reloadTimer = w.reloadTime;
    spawnBullet(f.x, f.y, f.angle, 820, Math.round(dmg * (used / w.magSize)), f.isCpu ? "cpu" : "player", false, 10, "#faf089", { distanceBonus: true });
  } else {
    grenades.push({ x: f.x, y: f.y, tx: f.isCpu ? enemy.x : mouse.x, ty: f.isCpu ? enemy.y : mouse.y, t: 0, duration: 0.65, damage: dmg, blastR: 85, owner: f.isCpu ? "cpu" : "player" });
  }
  if (isOnline && !f.isCpu) net.send({ type: "sk2" });
}

// ---------- 更新 ----------
let lastTime = performance.now();
function update(dt) {
  if (mode !== "battle") return;

  match.timeLeft -= dt;
  if (match.timeLeft <= 0) {
    match.timeLeft = 0;
    if (match.rule.id === "kills") finishMatch(match.playerKills >= match.cpuKills, "タイムアップ！");
    else if (match.rule.id === "zone") finishMatch(match.playerZone >= match.cpuZone, "タイムアップ！");
    else finishMatch(player.hp >= cpu.hp, "タイムアップ！");
    return;
  }

  // 陣地占領スコア
  if (match.rule.id === "zone") {
    const z = match.map.zone;
    if (Math.hypot(player.x - z.x, player.y - z.y) <= z.r) match.playerZone += dt * 4;
    if (Math.hypot(cpu.x - z.x, cpu.y - z.y) <= z.r) match.cpuZone += dt * 4;
    if (match.playerZone >= 100) return finishMatch(true, "陣地を100%占領！");
    if (match.cpuZone >= 100) return finishMatch(false, "CPUに陣地を占領された…");
  }

  // プレイヤー
  player.angle = Math.atan2(mouse.y - player.y, mouse.x - player.x);
  player.guardActive = Boolean(keys["shift"]) && !player.guardBroken;
  if (player.dashTimer > 0) {
    player.dashTimer -= dt;
    moveWithWalls(player, player.dashVx * dt, player.dashVy * dt);
  } else {
    let mx = 0, my = 0;
    if (keys["w"]) my -= 1;
    if (keys["s"]) my += 1;
    if (keys["a"]) mx -= 1;
    if (keys["d"]) mx += 1;
    if (mx || my) {
      const len = Math.hypot(mx, my);
      const sp = player.stats.speed * (player.guardActive ? 0.5 : 1.0);
      moveWithWalls(player, (mx / len) * sp * dt, (my / len) * sp * dt);
    }
  }
  const pw = CHARACTERS[player.charId].weapon;
  tryAttack(player, cpu, pw.auto ? (mouse.down || keys[" "]) : mouse.clicked);
  mouse.clicked = false;

  // CPU AI（人の動きに似せて間合い管理・ストレイフ・スキル使用）
  if (!isOnline) {
    cpu.angle = Math.atan2(player.y - cpu.y, player.x - cpu.x);
    cpu.aiSwitchTimer -= dt;
    if (cpu.aiSwitchTimer <= 0) { cpu.aiSwitchTimer = 1.2 + Math.random() * 1.5; cpu.aiStrafeDir *= -1; }
    const dist = Math.hypot(player.x - cpu.x, player.y - cpu.y);
    const idealDist = cpu.charId === "A" ? 80 : cpu.charId === "B" ? 240 : 340;
    let cmx = Math.cos(cpu.angle + Math.PI / 2) * cpu.aiStrafeDir * 0.7;
    let cmy = Math.sin(cpu.angle + Math.PI / 2) * cpu.aiStrafeDir * 0.7;
    if (dist > idealDist + 30) { cmx += Math.cos(cpu.angle); cmy += Math.sin(cpu.angle); }
    else if (dist < idealDist - 40) { cmx -= Math.cos(cpu.angle); cmy -= Math.sin(cpu.angle); }
    const clen = Math.hypot(cmx, cmy) || 1;
    moveWithWalls(cpu, (cmx / clen) * cpu.stats.speed * 0.85 * dt, (cmy / clen) * cpu.stats.speed * 0.85 * dt);
    if (Math.random() < 0.015) useSkill1(cpu, player);
    if (Math.random() < 0.01) useSkill2(cpu, player);
    if (dist < 480) tryAttack(cpu, player, Math.random() < (CHARACTERS[cpu.charId].weapon.auto ? 0.6 : 0.12));
  } else {
    netSyncTimer += dt;
    if (netSyncTimer >= 0.05) {
      netSyncTimer = 0;
      net.send({
        type: "state",
        x: player.x,
        y: player.y,
        angle: player.angle,
        hp: player.hp,
        guardActive: player.guardActive,
        guardBroken: player.guardBroken,
      });
    }
  }
  // タイマー更新
  [player, cpu].forEach((f) => {
    if (f.fireTimer > 0) f.fireTimer -= dt;
    if (f.sk1Timer > 0) f.sk1Timer = Math.max(0, f.sk1Timer - dt);
    if (f.sk2Timer > 0) f.sk2Timer = Math.max(0, f.sk2Timer - dt);
    if (f.reloadTimer > 0) {
      f.reloadTimer -= dt;
      if (f.reloadTimer <= 0) f.ammo = CHARACTERS[f.charId].weapon.magSize;
    }
  });
  // 被弾フラッシュ減衰
  [player, cpu].forEach((f) => {
    if (f.hitFlash > 0) f.hitFlash = Math.max(0, f.hitFlash - dt);
  });

  // マズルフラッシュ更新
  for (let i = flashes.length - 1; i >= 0; i--) {
    flashes[i].life -= dt;
    if (flashes[i].life <= 0) flashes.splice(i, 1);
  }

  // 環境エフェクト（花びら・火の粉）
  for (const pt of petals) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.rot += pt.vrot * dt;
    if (pt.x < -10) pt.x = canvas.width + 10;
    if (pt.y > canvas.height + 10) { pt.y = -10; pt.x = Math.random() * canvas.width; }
  }

  // 弾更新
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
    p.trail.push({ x: p.x, y: p.y });
    if (p.trail.length > 5) p.trail.shift();
    let rem = p.life <= 0 || p.x < 0 || p.x > canvas.width || p.y < 0 || p.y > canvas.height;
    if (!rem && !p.pierce) {
      for (const w of match.map.walls) {
        if (rectCircleCollide(w.x, w.y, w.w, w.h, p.x, p.y, p.r)) { rem = true; break; }
      }
    }
    const target = p.owner === "player" ? cpu : player;
    const attacker = p.owner === "player" ? player : cpu;
    if (!rem && !p.hit && Math.hypot(p.x - target.x, p.y - target.y) <= p.r + target.r) {
      let dmg = p.damage;
      if (p.distanceBonus) dmg = Math.round(dmg * (1 + Math.min(1.5, Math.hypot(p.x - p.startX, p.y - p.startY) / 350)));
      applyDamage(target, attacker, dmg);
      p.hit = true;
      if (!p.pierce) rem = true;
    }
    if (rem) projectiles.splice(i, 1);
  }

  for (let i = mines.length - 1; i >= 0; i--) {
    const m = mines[i];
    if (m.armTimer > 0) { m.armTimer -= dt; continue; }
    const target = m.owner === "player" ? cpu : player;
    if (Math.hypot(m.x - target.x, m.y - target.y) <= m.r + target.r) {
      applyDamage(target, m.owner === "player" ? player : cpu, m.damage);
      mines.splice(i, 1);
    }
  }
  for (let i = grenades.length - 1; i >= 0; i--) {
    const g = grenades[i]; g.t += dt;
    if (g.t >= g.duration) {
      const target = g.owner === "player" ? cpu : player;
      if (Math.hypot(g.tx - target.x, g.ty - target.y) <= g.blastR + target.r) {
        applyDamage(target, g.owner === "player" ? player : cpu, g.damage);
      }
      slashes.push({ x: g.tx, y: g.ty, angle: 0, range: g.blastR, life: 0.25, isCircle: true });
      grenades.splice(i, 1);
    }
  }
  for (let i = slashes.length - 1; i >= 0; i--) { slashes[i].life -= dt; if (slashes[i].life <= 0) slashes.splice(i, 1); }
  for (let i = floats.length - 1; i >= 0; i--) { floats[i].y -= 35 * dt; floats[i].life -= dt; if (floats[i].life <= 0) floats.splice(i, 1); }

  if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.life -= dt;
    if (pt.life <= 0) particles.splice(i, 1);
  }
  updateHud();
}

function updateHud() {
  const m = Math.floor(match.timeLeft / 60);
  const s = Math.floor(match.timeLeft % 60);
  document.getElementById("timer-text").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  document.getElementById("score-text").textContent = match.rule.id === "zone"
    ? `YOU ${Math.floor(match.playerZone)}% - ${Math.floor(match.cpuZone)}% CPU`
    : `YOU ${match.playerKills} - ${match.cpuKills} CPU`;

  document.getElementById("hp-bar").style.width = `${(player.hp / player.stats.openingHp) * 100}%`;
  document.getElementById("hp-text").textContent = `${player.hp} / ${player.stats.openingHp}`;
  document.getElementById("guard-bar").style.width = `${(player.guardHp / player.guardMaxHp) * 100}%`;
  document.getElementById("guard-text").textContent = player.guardBroken ? "破壊済み" : `${player.guardHp} / ${player.guardMaxHp}`;

  const w = CHARACTERS[player.charId].weapon;
  document.getElementById("ammo-text").textContent = w.magSize === Infinity ? "∞" : player.reloadTimer > 0 ? `RL ${player.reloadTimer.toFixed(1)}s` : `${player.ammo}/${w.magSize}`;
  document.getElementById("sk1-text").textContent = player.sk1Timer > 0 ? `${player.sk1Timer.toFixed(1)}s` : "READY";
  document.getElementById("sk2-text").textContent = player.sk2Timer > 0 ? `${player.sk2Timer.toFixed(1)}s` : "READY";
  const sk1Deg = Math.round((player.sk1Timer / player.stats.sk1Cd) * 360);
  const sk2Deg = Math.round((player.sk2Timer / player.stats.sk2Cd) * 360);
  document.getElementById("sk1-orb").style.setProperty("--cd-deg", `${sk1Deg}deg`);
  document.getElementById("sk2-orb").style.setProperty("--cd-deg", `${sk2Deg}deg`);
}

function drawFighter(f) {
  // 1. 足元の影（ドロップシャドウ）
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.beginPath();
  ctx.ellipse(f.x, f.y + 10, f.r * 0.95, f.r * 0.55, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. 陣営リング（自分：金、敵：朱）
  ctx.beginPath();
  ctx.arc(f.x, f.y, f.r + 5, 0, Math.PI * 2);
  ctx.strokeStyle = f.isCpu ? "rgba(201, 58, 43, 0.55)" : "rgba(212, 166, 74, 0.65)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(f.angle);

  // 3. 武器シルエット
  ctx.fillStyle = "#e2e8f0";
  if (f.charId === "A") {
    // 刀
    ctx.fillRect(10, -2, 24, 4);
    ctx.fillStyle = "#d4a64a";
    ctx.fillRect(10, -6, 3, 12); // 鍔
  } else if (f.charId === "B") {
    if (f.subWeapon === "dagger") {
      // 短剣
      ctx.fillRect(12, -2, 15, 4);
    } else {
      // 拳銃
      ctx.fillStyle = "#cbd5e0";
      ctx.fillRect(10, -3, 14, 6);
    }
  } else {
    // LMG
    ctx.fillStyle = "#a0aec0";
    ctx.fillRect(8, -5, 22, 10);
    ctx.fillStyle = "#2d3748";
    ctx.fillRect(14, -7, 8, 14);
  }

  // 4. キャラ本体（被弾時は真っ白にフラッシュ）
  ctx.fillStyle = f.hitFlash > 0 ? "#ffffff" : CHARACTERS[f.charId].color;
  ctx.beginPath();
  ctx.arc(0, 0, f.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#141311";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // ガードリング
  if (f.guardActive) {
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r + 9, 0, Math.PI * 2);
    ctx.strokeStyle = "#63b3ed";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  // 頭上HP・ガード・弾薬ゲージ
  ctx.fillStyle = "#141311";
  ctx.fillRect(f.x - 22, f.y - 30, 44, 5);
  ctx.fillStyle = f.isCpu ? "#f56565" : "#48bb78";
  ctx.fillRect(f.x - 22, f.y - 30, 44 * (f.hp / f.stats.openingHp), 5);
  if (!f.guardBroken) {
    ctx.fillStyle = "#141311";
    ctx.fillRect(f.x - 22, f.y - 24, 44, 3);
    ctx.fillStyle = "#63b3ed";
    ctx.fillRect(f.x - 22, f.y - 24, 44 * (f.guardHp / f.guardMaxHp), 3);
  }
  if (!f.isCpu) {
    const mag = CHARACTERS[f.charId].weapon.magSize;
    if (mag !== Infinity && mag <= 12) {
      const segW = 44 / mag;
      for (let i = 0; i < mag; i++) {
        ctx.fillStyle = i < f.ammo ? "#d4a64a" : "#2b2620";
        ctx.fillRect(f.x - 22 + i * segW, f.y - 36, segW - 1, 3);
      }
    }
  }
}

function draw() {
  if (mode !== "battle") return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // 和風石畳グリッド
  ctx.fillStyle = "#1f1c18";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "rgba(212, 166, 74, 0.07)";
  ctx.lineWidth = 1;
  for (let x = 0; x < canvas.width; x += 48) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += 48) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); ctx.stroke();
  }
  ctx.save();
  if (shakeTimer > 0) {
    ctx.translate((Math.random() - 0.5) * shakePower * 2, (Math.random() - 0.5) * shakePower * 2);
  }

  if (match.rule.id === "zone") {
    const z = match.map.zone;
    const inZone = Math.hypot(player.x - z.x, player.y - z.y) <= z.r;
    ctx.beginPath(); ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
    ctx.fillStyle = inZone ? "rgba(212, 166, 74, 0.28)" : "rgba(212, 166, 74, 0.12)";
    ctx.fill();
    ctx.strokeStyle = inZone ? "#f6e05e" : "#d4a64a";
    ctx.lineWidth = inZone ? 4 : 2;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  ctx.fillStyle = "#4a5568";
  for (const w of match.map.walls) {
    // 床に落ちる影
    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.fillRect(w.x + 6, w.y + 8, w.w, w.h);
    // 壁の側面（厚み）
    ctx.fillStyle = "#2b241d";
    ctx.fillRect(w.x, w.y, w.w, w.h);
    // 天面
    ctx.fillStyle = "#463c31";
    ctx.fillRect(w.x, w.y, w.w, w.h - 6);
    ctx.strokeStyle = "#6e5f4d";
    ctx.strokeRect(w.x, w.y, w.w, w.h - 6);
  }
  for (const m of mines) {
    ctx.beginPath(); ctx.arc(m.x, m.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = m.armTimer > 0 ? "#718096" : "#e53e3e"; ctx.fill();
  }
  for (const g of grenades) {
    const p = g.t / g.duration;
    ctx.beginPath(); ctx.arc(g.tx, g.ty, g.blastR, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(79, 209, 197, 0.35)"; ctx.stroke();
    ctx.beginPath(); ctx.arc(g.x + (g.tx - g.x) * p, g.y + (g.ty - g.y) * p - Math.sin(p * Math.PI) * 55, 7, 0, Math.PI * 2);
    ctx.fillStyle = "#38b2ac"; ctx.fill();
  }
  drawFighter(cpu);
  drawFighter(player);
  for (const s of slashes) {
    ctx.fillStyle = s.isCircle ? "rgba(79, 209, 197, 0.35)" : "rgba(255,255,255,0.35)";
    ctx.beginPath();
    if (s.isCircle) ctx.arc(s.x, s.y, s.range, 0, Math.PI * 2);
    else { ctx.moveTo(s.x, s.y); ctx.arc(s.x, s.y, s.range, s.angle - 0.65, s.angle + 0.65); ctx.closePath(); }
    ctx.fill();
  }
  for (const p of projectiles) {
    // 残像（トレイル）
    if (p.trail && p.trail.length > 1) {
      ctx.beginPath();
      ctx.moveTo(p.trail[0].x, p.trail[0].y);
      for (const t of p.trail) ctx.lineTo(t.x, t.y);
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = p.r * 0.9;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
    }

    // 本体（三日月 or 通常の弾）
    if (p.isCrescent) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.arc(0, 0, p.r, -Math.PI * 0.42, Math.PI * 0.42);
      ctx.strokeStyle = "#fff5f5";
      ctx.lineWidth = 10;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.font = "bold 14px sans-serif"; ctx.textAlign = "center";
  for (const f of floats) { ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y); }
    for (const pt of particles) {
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = Math.max(0, pt.life * 2);
      ctx.fillRect(pt.x, pt.y, 4, 4);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

renderLobby();
function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
