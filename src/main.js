import { CHARACTERS, POWER, calcDamage } from "./constants.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

// マップ上の壁
const walls = [
  { x: 260, y: 120, w: 40, h: 160 },
  { x: 660, y: 260, w: 40, h: 160 },
  { x: 420, y: 240, w: 120, h: 40 },
];

// 入力状態
const keys = {};
const mouse = { x: canvas.width / 2, y: canvas.height / 2, down: false, clicked: false };

// ゲーム内オブジェクト
let projectiles = [];
let slashes = [];
let mines = [];
let grenades = [];
let floats = []; // ダメージ表記

// プレイヤー生成
function createPlayer(charId) {
  const c = CHARACTERS[charId];
  const openingHp = c.maxHp;
  const openingAt = c.at;
  return {
    charId,
    x: 140,
    y: canvas.height / 2,
    r: 18,
    angle: 0,
    openingHp,
    openingAt,
    hp: openingHp,
    // ガード：開幕HPの50%耐久。破壊されたらその試合中再使用不可
    guardHp: Math.round(openingHp * 0.5),
    guardMaxHp: Math.round(openingHp * 0.5),
    guardActive: false,
    guardBroken: false,
    // 武器
    ammo: c.weapon.magSize,
    reloadTimer: 0,
    fireTimer: 0,
    // スキルCT
    sk1Timer: 0,
    sk2Timer: 0,
    // 突進用
    dashTimer: 0,
    dashVx: 0,
    dashVy: 0,
  };
}

// テスト用ダミー敵
function createDummy() {
  return {
    x: 780,
    y: canvas.height / 2,
    r: 20,
    hp: 3000,
    maxHp: 3000,
    angle: Math.PI,
    shootTimer: 2.0, // たまに弾を撃ってガードテストできるようにする
  };
}

let player = createPlayer("A");
let dummy = createDummy();

// ---------- 入力イベント ----------
window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
    e.preventDefault();
  }
  if (!keys[k]) {
    if (k === " ") mouse.clicked = true;
    if (k === "r") useSkill1();
    if (k === "q") useSkill2();
  }
  keys[k] = true;
});
window.addEventListener("keyup", (e) => {
  keys[e.key.toLowerCase()] = false;
});
canvas.addEventListener("mousemove", (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = e.clientX - rect.left;
  mouse.y = e.clientY - rect.top;
});
canvas.addEventListener("mousedown", (e) => {
  if (e.button === 0) {
    mouse.down = true;
    mouse.clicked = true;
  }
});
window.addEventListener("mouseup", (e) => {
  if (e.button === 0) mouse.down = false;
});

// キャラ切替UI
document.querySelectorAll("[data-char]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-char]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    player = createPlayer(btn.dataset.char);
    clearEntities();
  });
});
document.getElementById("btn-reset").addEventListener("click", () => {
  player = createPlayer(player.charId);
  dummy = createDummy();
  clearEntities();
});
function clearEntities() {
  projectiles = [];
  slashes = [];
  mines = [];
  grenades = [];
  floats = [];
}

// ---------- 当たり判定ヘルパー ----------
function rectCircleCollide(rx, ry, rw, rh, cx, cy, cr) {
  const nx = Math.max(rx, Math.min(cx, rx + rw));
  const ny = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < cr * cr;
}

function moveWithWalls(entity, dx, dy) {
  entity.x = Math.max(entity.r, Math.min(canvas.width - entity.r, entity.x + dx));
  for (const w of walls) {
    if (rectCircleCollide(w.x, w.y, w.w, w.h, entity.x, entity.y, entity.r)) {
      entity.x -= dx;
      break;
    }
  }
  entity.y = Math.max(entity.r, Math.min(canvas.height - entity.r, entity.y + dy));
  for (const w of walls) {
    if (rectCircleCollide(w.x, w.y, w.w, w.h, entity.x, entity.y, entity.r)) {
      entity.y -= dy;
      break;
    }
  }
}

function addFloat(x, y, text, color = "#fff") {
  floats.push({ x, y, text, color, life: 0.9 });
}

function damageDummy(amount, color = "#ffd166") {
  dummy.hp = Math.max(0, dummy.hp - amount);
  addFloat(dummy.x + (Math.random() - 0.5) * 20, dummy.y - 24, `-${amount}`, color);
  if (dummy.hp === 0) {
    setTimeout(() => { dummy.hp = dummy.maxHp; }, 1000);
  }
}

function damagePlayer(amount) {
  if (player.guardActive && !player.guardBroken) {
    player.guardHp -= amount;
    addFloat(player.x, player.y - 26, `GUARD -${amount}`, "#63b3ed");
    if (player.guardHp <= 0) {
      player.guardHp = 0;
      player.guardBroken = true;
      player.guardActive = false;
      addFloat(player.x, player.y - 44, "GUARD BREAK!", "#fc8181");
    }
    return;
  }
  player.hp = Math.max(0, player.hp - amount);
  addFloat(player.x, player.y - 26, `-${amount}`, "#fc8181");
  if (player.hp === 0) {
    player.hp = player.openingHp; // テスト用に自動復帰
  }
}

// ---------- 通常攻撃 ----------
function tryAttack() {
  const c = CHARACTERS[player.charId];
  const w = c.weapon;
  if (player.fireTimer > 0 || player.reloadTimer > 0) return;

  const canShoot = w.auto ? (mouse.down || keys[" "]) : mouse.clicked;
  if (!canShoot) return;

  if (w.magSize !== Infinity) {
    if (player.ammo <= 0) {
      player.reloadTimer = w.reloadTime;
      return;
    }
    player.ammo--;
    if (player.ammo === 0) {
      player.reloadTimer = w.reloadTime;
    }
  }
  player.fireTimer = w.fireRate;

  if (player.charId === "A") {
    // 刀：近接斬撃（小）
    const range = 70;
    slashes.push({ x: player.x, y: player.y, angle: player.angle, range, life: 0.14 });
    const dist = Math.hypot(dummy.x - player.x, dummy.y - player.y);
    if (dist <= range + dummy.r) {
      const angTo = Math.atan2(dummy.y - player.y, dummy.x - player.x);
      let diff = Math.abs(angTo - player.angle);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < Math.PI / 2.2) {
        damageDummy(calcDamage(player.openingAt, 1.0));
      }
    }
  } else if (player.charId === "B") {
    // 拳銃：単発弾
    spawnBullet(player.x, player.y, player.angle, 680, calcDamage(player.openingAt, 1.0), "player", false, 5, "#ecc94b");
  } else if (player.charId === "C") {
    // LMG：フルオート弾
    const spread = (Math.random() - 0.5) * 0.08;
    spawnBullet(player.x, player.y, player.angle + spread, 720, calcDamage(player.openingAt, 0.7), "player", false, 4, "#4fd1c5");
  }
}

function spawnBullet(x, y, angle, speed, damage, owner, pierce = false, r = 5, color = "#fff", extra = {}) {
  projectiles.push({
    x, y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    startX: x,
    startY: y,
    damage,
    owner,
    pierce,
    hitIds: new Set(),
    r,
    color,
    life: 2.0,
    ...extra,
  });
}

// ---------- スキル1 (R) ----------
function useSkill1() {
  const c = CHARACTERS[player.charId];
  if (player.sk1Timer > 0) return;
  player.sk1Timer = c.sk1Cd;

  if (player.charId === "A") {
    // Type A Sk-1: 前方突進＋敵を撃つ（中）
    player.dashTimer = 0.2;
    player.dashVx = Math.cos(player.angle) * 650;
    player.dashVy = Math.sin(player.angle) * 650;
    spawnBullet(player.x, player.y, player.angle, 560, calcDamage(player.openingAt, POWER.MEDIUM), "player", false, 8, "#f56565");
  } else if (player.charId === "B") {
    // Type B Sk-1: 相手の後ろにテレポート＋一撃（大）
    const behindX = dummy.x - Math.cos(dummy.angle) * 52;
    const behindY = dummy.y - Math.sin(dummy.angle) * 52;
    player.x = Math.max(player.r, Math.min(canvas.width - player.r, behindX));
    player.y = Math.max(player.r, Math.min(canvas.height - player.r, behindY));
    slashes.push({ x: player.x, y: player.y, angle: Math.atan2(dummy.y - player.y, dummy.x - player.x), range: 64, life: 0.2 });
    damageDummy(calcDamage(player.openingAt, POWER.LARGE), "#ff6b6b");
  } else if (player.charId === "C") {
    // Type C Sk-1: 地雷設置（中）
    mines.push({ x: player.x, y: player.y, r: 24, damage: calcDamage(player.openingAt, POWER.MEDIUM), armTimer: 0.6 });
    addFloat(player.x, player.y - 24, "地雷設置", "#4fd1c5");
  }
}

// ---------- スキル2 (Q) ----------
function useSkill2() {
  const c = CHARACTERS[player.charId];
  if (player.sk2Timer > 0) return;
  player.sk2Timer = c.sk2Cd;

  if (player.charId === "A") {
    // Type A Sk-2: 貫通する攻撃を3本飛ばす（大）
    [-0.22, 0, 0.22].forEach((offset) => {
      spawnBullet(player.x, player.y, player.angle + offset, 620, calcDamage(player.openingAt, POWER.LARGE), "player", true, 9, "#fc8181");
    });
  } else if (player.charId === "B") {
    // Type B Sk-2: 1マガジン全消費の渾身の一発（距離で威力増大）
    const w = c.weapon;
    const usedAmmo = Math.max(1, player.ammo);
    player.ammo = 0;
    player.reloadTimer = w.reloadTime;
    const baseDmg = calcDamage(player.openingAt, POWER.MEDIUM) * (usedAmmo / w.magSize);
    spawnBullet(player.x, player.y, player.angle, 820, Math.round(baseDmg), "player", false, 10, "#faf089", {
      distanceBonus: true,
    });
  } else if (player.charId === "C") {
    // Type C Sk-2: グレネード投擲（中）
    const tx = Math.max(30, Math.min(canvas.width - 30, mouse.x));
    const ty = Math.max(30, Math.min(canvas.height - 30, mouse.y));
    grenades.push({
      x: player.x, y: player.y,
      tx, ty,
      t: 0, duration: 0.65,
      damage: calcDamage(player.openingAt, POWER.MEDIUM),
      blastR: 85,
    });
  }
}

// ---------- 更新ループ ----------
let lastTime = performance.now();
function update(dt) {
  const c = CHARACTERS[player.charId];

  // 照準
  player.angle = Math.atan2(mouse.y - player.y, mouse.x - player.x);

  // ガード（Shift押下中、破壊されていなければ有効）
  player.guardActive = Boolean(keys["shift"]) && !player.guardBroken;

  // 移動
  if (player.dashTimer > 0) {
    player.dashTimer -= dt;
    moveWithWalls(player, player.dashVx * dt, player.dashVy * dt);
  } else {
    let mx = 0, my = 0;
    if (keys["w"]) my -= 1;
    if (keys["s"]) my += 1;
    if (keys["a"]) mx -= 1;
    if (keys["d"]) mx += 1;
    if (mx !== 0 || my !== 0) {
      const len = Math.hypot(mx, my);
      const speedMult = player.guardActive ? 0.5 : 1.0;
      moveWithWalls(player, (mx / len) * c.speed * speedMult * dt, (my / len) * c.speed * speedMult * dt);
    }
  }

  // タイマー類
  if (player.fireTimer > 0) player.fireTimer -= dt;
  if (player.sk1Timer > 0) player.sk1Timer = Math.max(0, player.sk1Timer - dt);
  if (player.sk2Timer > 0) player.sk2Timer = Math.max(0, player.sk2Timer - dt);
  if (player.reloadTimer > 0) {
    player.reloadTimer -= dt;
    if (player.reloadTimer <= 0) {
      player.ammo = c.weapon.magSize;
    }
  }

  // 攻撃
  tryAttack();
  mouse.clicked = false;

  // ダミーの反撃（ガードテスト用）
  dummy.angle = Math.atan2(player.y - dummy.y, player.x - dummy.x);
  dummy.shootTimer -= dt;
  if (dummy.shootTimer <= 0) {
    dummy.shootTimer = 2.5;
    spawnBullet(dummy.x, dummy.y, dummy.angle, 320, 120, "dummy", false, 6, "#a0aec0");
  }

  // 弾更新
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;

    let remove = p.life <= 0 || p.x < 0 || p.x > canvas.width || p.y < 0 || p.y > canvas.height;
    if (!remove && !p.pierce) {
      for (const w of walls) {
        if (rectCircleCollide(w.x, w.y, w.w, w.h, p.x, p.y, p.r)) {
          remove = true;
          break;
        }
      }
    }
    if (!remove && p.owner === "player" && !p.hitIds.has("dummy")) {
      if (Math.hypot(p.x - dummy.x, p.y - dummy.y) <= p.r + dummy.r) {
        let dmg = p.damage;
        if (p.distanceBonus) {
          const dist = Math.hypot(p.x - p.startX, p.y - p.startY);
          dmg = Math.round(dmg * (1 + Math.min(1.5, dist / 350)));
        }
        damageDummy(dmg, p.distanceBonus ? "#faf089" : "#ffd166");
        p.hitIds.add("dummy");
        if (!p.pierce) remove = true;
      }
    }
    if (!remove && p.owner === "dummy") {
      if (Math.hypot(p.x - player.x, p.y - player.y) <= p.r + player.r) {
        damagePlayer(p.damage);
        remove = true;
      }
    }
    if (remove) projectiles.splice(i, 1);
  }

  // 斬撃エフェクト
  for (let i = slashes.length - 1; i >= 0; i--) {
    slashes[i].life -= dt;
    if (slashes[i].life <= 0) slashes.splice(i, 1);
  }

  // 地雷
  for (let i = mines.length - 1; i >= 0; i--) {
    const m = mines[i];
    if (m.armTimer > 0) m.armTimer -= dt;
    else if (Math.hypot(m.x - dummy.x, m.y - dummy.y) <= m.r + dummy.r) {
      damageDummy(m.damage, "#4fd1c5");
      mines.splice(i, 1);
    }
  }

  // グレネード
  for (let i = grenades.length - 1; i >= 0; i--) {
    const g = grenades[i];
    g.t += dt;
    if (g.t >= g.duration) {
      if (Math.hypot(g.tx - dummy.x, g.ty - dummy.y) <= g.blastR + dummy.r) {
        damageDummy(g.damage, "#4fd1c5");
      }
      slashes.push({ x: g.tx, y: g.ty, angle: 0, range: g.blastR, life: 0.25, isCircle: true });
      grenades.splice(i, 1);
    }
  }

  // ダメージ表記
  for (let i = floats.length - 1; i >= 0; i--) {
    floats[i].y -= 35 * dt;
    floats[i].life -= dt;
    if (floats[i].life <= 0) floats.splice(i, 1);
  }

  updateHud();
}

function updateHud() {
  const c = CHARACTERS[player.charId];
  document.getElementById("hp-bar").style.width = `${(player.hp / player.openingHp) * 100}%`;
  document.getElementById("hp-text").textContent = `${player.hp} / ${player.openingHp}`;

  document.getElementById("guard-bar").style.width = `${(player.guardHp / player.guardMaxHp) * 100}%`;
  document.getElementById("guard-text").textContent = player.guardBroken
    ? "破壊済み（再使用不可）"
    : `${player.guardHp} / ${player.guardMaxHp}`;

  const ammoEl = document.getElementById("ammo-text");
  if (c.weapon.magSize === Infinity) ammoEl.textContent = "∞";
  else if (player.reloadTimer > 0) ammoEl.textContent = `リロード ${player.reloadTimer.toFixed(1)}s`;
  else ammoEl.textContent = `${player.ammo} / ${c.weapon.magSize}`;

  document.getElementById("sk1-text").textContent = player.sk1Timer > 0 ? `${player.sk1Timer.toFixed(1)}s` : "READY";
  document.getElementById("sk2-text").textContent = player.sk2Timer > 0 ? `${player.sk2Timer.toFixed(1)}s` : "READY";
}

// ---------- 描画 ----------
function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // 壁
  ctx.fillStyle = "#4a5568";
  for (const w of walls) ctx.fillRect(w.x, w.y, w.w, w.h);

  // 地雷
  for (const m of mines) {
    ctx.beginPath();
    ctx.arc(m.x, m.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = m.armTimer > 0 ? "#718096" : "#e53e3e";
    ctx.fill();
  }

  // グレネード
  for (const g of grenades) {
    const p = g.t / g.duration;
    const x = g.x + (g.tx - g.x) * p;
    const y = g.y + (g.ty - g.y) * p - Math.sin(p * Math.PI) * 55;
    ctx.beginPath();
    ctx.arc(g.tx, g.ty, g.blastR, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(79, 209, 197, 0.35)";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fillStyle = "#38b2ac";
    ctx.fill();
  }

  // ダミー
  ctx.fillStyle = "#718096";
  ctx.beginPath();
  ctx.arc(dummy.x, dummy.y, dummy.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1a202c";
  ctx.fillRect(dummy.x - 24, dummy.y - 34, 48, 6);
  ctx.fillStyle = "#f56565";
  ctx.fillRect(dummy.x - 24, dummy.y - 34, 48 * (dummy.hp / dummy.maxHp), 6);

  // プレイヤー
  const c = CHARACTERS[player.charId];
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.rotate(player.angle);
  ctx.fillStyle = c.color;
  ctx.beginPath();
  ctx.arc(0, 0, player.r, 0, Math.PI * 2);
  ctx.fill();
  // 向きインジケータ
  ctx.fillStyle = "#fff";
  ctx.fillRect(8, -3, 14, 6);
  ctx.restore();

  // ガードリング
  if (player.guardActive) {
    ctx.beginPath();
    ctx.arc(player.x, player.y, player.r + 8, 0, Math.PI * 2);
    ctx.strokeStyle = "#63b3ed";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  // 斬撃・爆発
  for (const s of slashes) {
    ctx.fillStyle = s.isCircle ? "rgba(79, 209, 197, 0.35)" : "rgba(255, 255, 255, 0.35)";
    ctx.beginPath();
    if (s.isCircle) {
      ctx.arc(s.x, s.y, s.range, 0, Math.PI * 2);
    } else {
      ctx.moveTo(s.x, s.y);
      ctx.arc(s.x, s.y, s.range, s.angle - 0.65, s.angle + 0.65);
      ctx.closePath();
    }
    ctx.fill();
  }

  // 弾
  for (const p of projectiles) {
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // ダメージ表記
  ctx.font = "bold 14px sans-serif";
  ctx.textAlign = "center";
  for (const f of floats) {
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
}

function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
