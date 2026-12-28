// PeerJS（CDNで読み込んだ window.Peer を使用）による 1v1 通信
// ホストが試合ルール・マップを決定し、ゲストへ送信する構成

export class NetManager {
  constructor({ onStatus, onMatchReady, onData, onDisconnect }) {
    this.onStatus = onStatus;
    this.onMatchReady = onMatchReady;
    this.onData = onData;
    this.onDisconnect = onDisconnect;
    this.peer = null;
    this.conn = null;
    this.role = null; // "host" | "guest"
    this.roomId = null;
  }

  cleanup() {
    if (this.conn) { try { this.conn.close(); } catch {} this.conn = null; }
    if (this.peer) { try { this.peer.destroy(); } catch {} this.peer = null; }
    this.role = null;
    this.roomId = null;
  }

  // 合言葉でルーム作成（ホスト側）
  createRoom(roomCode, myProfile) {
    this.cleanup();
    this.role = "host";
    const id = `brawl1v1-${roomCode.trim()}`;
    this.roomId = id;
    this.onStatus(`ルーム「${roomCode}」で待機中...`);

    this.peer = new window.Peer(id);
    this.peer.on("open", () => {
      this.onStatus(`ルーム「${roomCode}」を作成しました。相手の参加を待っています...`);
    });
    this.peer.on("connection", (conn) => {
      this.conn = conn;
      this.setupConn(myProfile);
    });
    this.peer.on("error", (err) => {
      this.onStatus(`通信エラー: ${err.type}`);
    });
  }

  // 合言葉でルーム参加（ゲスト側）
  joinRoom(roomCode, myProfile) {
    this.cleanup();
    this.role = "guest";
    const targetId = `brawl1v1-${roomCode.trim()}`;
    this.roomId = targetId;
    this.onStatus(`ルーム「${roomCode}」へ接続中...`);

    this.peer = new window.Peer();
    this.peer.on("open", () => {
      this.conn = this.peer.connect(targetId, { reliable: true });
      this.setupConn(myProfile);
    });
    this.peer.on("error", (err) => {
      this.onStatus(`接続エラー: ${err.type}`);
    });
  }

  setupConn(myProfile) {
    this.conn.on("open", () => {
      this.onStatus("接続完了！対戦データを交換しています...");
      this.send({ type: "hello", profile: myProfile });
    });
    this.conn.on("data", (msg) => {
      if (msg.type === "hello") {
        this.onMatchReady(this.role, msg.profile);
      } else {
        this.onData(msg);
      }
    });
    this.conn.on("close", () => {
      this.onStatus("相手との接続が切れました");
      this.onDisconnect();
    });
    this.conn.on("error", () => {
      this.onDisconnect();
    });
  }

  send(data) {
    if (this.conn && this.conn.open) {
      this.conn.send(data);
    }
  }
}

// ---------- Firebase Realtime Database 簡易自動マッチング ----------
// ※使う場合は Firebase コンソールで Realtime Database を作成し、
//   下の FIREBASE_DB_URL に自分のデータベースURLを入れてください。
export const FIREBASE_DB_URL = "https://first-onlinegame-default-rtdb.firebaseio.com"; // 例: "https://your-project-default-rtdb.firebaseio.com"

export async function findOrCreateAutoMatch(net, myProfile, onStatus) {
  if (!FIREBASE_DB_URL) {
    onStatus("自動マッチを使うには src/net.js の FIREBASE_DB_URL を設定してください");
    return;
  }
  onStatus("マッチング相手を検索中...");
  try {
    const queueUrl = `${FIREBASE_DB_URL}/queue.json`;
    const res = await fetch(queueUrl);
    const data = await res.json();

    if (data) {
      const keys = Object.keys(data);
      if (keys.length > 0) {
        const entryKey = keys[0];
        const roomCode = data[entryKey].roomCode;
        // キューから削除してゲストとして参加
        await fetch(`${FIREBASE_DB_URL}/queue/${entryKey}.json`, { method: "DELETE" });
        net.joinRoom(roomCode, myProfile);
        return;
      }
    }

    // 待機者がいなければ自分のルームを作ってキューに登録
    const roomCode = Math.random().toString(36).slice(2, 8);
    await fetch(queueUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomCode, createdAt: Date.now() }),
    });
    net.createRoom(roomCode, myProfile);
  } catch (e) {
    onStatus("マッチング通信に失敗しました。ルーム作成対戦をお試しください。");
  }
}
