/**
 * M3 doğrulama: dedupe + resume (after_seq) + okundu/unread.
 *
 * Çalıştırma (VM'de stack ayaktayken, Windows'tan):
 *   node scripts/verify-m3.mjs
 *
 * Not: `m3-*` adlı test kullanıcıları ve mesajları oluşturur.
 * Temizlik için `scripts/cleanup-tests.sql`.
 */
const base = "http://192.168.56.10:8080";
const wsUrl = "ws://192.168.56.10:8080/ws";
const stamp = Date.now();

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function connect(name, device) {
  const socket = new WebSocket(wsUrl);
  const frames = [];
  const waiters = [];

  socket.addEventListener("message", (event) => {
    const frame = JSON.parse(event.data);
    frames.push(frame);
    for (const waiter of [...waiters]) {
      if (waiter.predicate(frame)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(frame);
      }
    }
  });

  function waitFor(predicate, label, timeoutMs = 10000) {
    const existing = frames.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve };
      waiters.push(waiter);
      setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) {
          waiters.splice(index, 1);
          reject(new Error(`timeout: ${label}`));
        }
      }, timeoutMs);
    });
  }

  const ready = new Promise((resolve, reject) => {
    socket.onopen = () =>
      socket.send(JSON.stringify({ v: 1, t: "hello", device_id: device, name }));
    socket.onerror = () => reject(new Error(`ws error: ${name}`));
    const timer = setTimeout(() => reject(new Error(`ready timeout: ${name}`)), 15000);
    waitFor((frame) => frame.t === "ready" || frame.t === "error", "ready").then(
      (frame) => {
        clearTimeout(timer);
        if (frame.t === "error") reject(new Error(`${frame.code}: ${frame.message}`));
        else resolve(frame);
      },
    );
  });

  return { name, device, socket, ready, waitFor, frames };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`OK: ${message}`);
}

const deviceA = crypto.randomUUID();
const deviceB = crypto.randomUUID();
const a = connect(`m3-A-${stamp}`, deviceA);

const framesA = [];
a.socket.addEventListener("message", (event) => framesA.push(JSON.parse(event.data)));

const readyA = await a.ready;
const lobbyA = readyA.conversations.find((conversation) => conversation.kind === "lobby");
assert(Boolean(lobbyA), `A lobby'ye katildi (${readyA.instance_id})`);

const b = connect(`m3-B-${stamp}`, deviceB);
const readyB = await b.ready;
const lobbyB = readyB.conversations.find((conversation) => conversation.kind === "lobby");
const bSince = lobbyB.lastSeq;
console.log(`bilgi: B baslangic seq = ${bSince}, instance = ${readyB.instance_id}`);

// B'yi cevrimdisi birak.
b.socket.close();
await wait(300);

// 1) Dedupe: ayni client_msg_id iki kez gonderilir.
const clientId = crypto.randomUUID();
const bodies = [];
const ack = (frame) =>
  frame.t === "msg" && frame.client_msg_id === clientId;

const firstAck = a.waitFor(ack, "ilk gonderim ack");
a.socket.send(
  JSON.stringify({
    v: 1,
    t: "chat",
    conversation_id: lobbyA.id,
    client_msg_id: clientId,
    body: `m3-dedupe-${stamp}`,
  }),
);
const ack1 = await firstAck;
bodies.push(ack1);

const secondAck = a.waitFor(ack, "tekrar gonderim ack");
a.socket.send(
  JSON.stringify({
    v: 1,
    t: "chat",
    conversation_id: lobbyA.id,
    client_msg_id: clientId,
    body: `m3-dedupe-${stamp}`,
  }),
);
const ack2 = await secondAck;
bodies.push(ack2);

assert(ack1.id === ack2.id, "tekrar gonderim ayni mesaj id'sini dondurdu");
assert(ack1.seq === ack2.seq, `tekrar gonderim ayni seq'i dondurdu (${ack1.seq})`);
assert(ack1.body === ack2.body, "tekrar gonderim ayni govdeyi dondurdu");

// 2) B cevrimdisiyken yeni mesaj.
const resumeBody = `m3-resume-${stamp}`;
const resumeAck = a.waitFor(
  (frame) => frame.t === "msg" && frame.body === resumeBody,
  "resume mesaji ack",
);
a.socket.send(
  JSON.stringify({
    v: 1,
    t: "chat",
    conversation_id: lobbyA.id,
    client_msg_id: crypto.randomUUID(),
    body: resumeBody,
  }),
);
const sent = await resumeAck;
console.log(`bilgi: cevrimdisi B icin mesaj seq ${sent.seq}`);

// 3) B yeniden baglanir: ready unread + resume REST.
const b2 = connect(`m3-B-${stamp}`, deviceB);
const readyB2 = await b2.ready;
const lobbyB2 = readyB2.conversations.find((conversation) => conversation.kind === "lobby");

assert(
  lobbyB2.lastSeq === sent.seq,
  `B ready son seq'i gordu (${lobbyB2.lastSeq})`,
);
assert(
  lobbyB2.unread === 2,
  `B cevrimdisiyken gelen 2 mesaji okunmamis gordu (unread=${lobbyB2.unread})`,
);

const resumeUrl =
  `${base}/api/conversations/${lobbyA.id}/messages?device_id=${deviceB}` +
  `&after_seq=${bSince}&limit=100`;
const resumeResponse = await fetch(resumeUrl);
const resumeData = await resumeResponse.json();
const afterSeqBodies = resumeData.messages.map((message) => message.body);

assert(
  afterSeqBodies.includes(`m3-dedupe-${stamp}`),
  "after_seq dedupe mesajini getirdi",
);
assert(afterSeqBodies.includes(resumeBody), "after_seq kacirilan mesaji getirdi");
assert(
  afterSeqBodies.filter((body) => body === `m3-dedupe-${stamp}`).length === 1,
  "gecmiste dedupe mesaji tek kayit",
);

// 4) B okundu isaretler; bir sonraki ready unread = 0 olmali.
b2.socket.send(
  JSON.stringify({
    v: 1,
    t: "read",
    conversation_id: lobbyA.id,
    seq: sent.seq,
  }),
);
await wait(400);
b2.socket.close();

const b3 = connect(`m3-B-${stamp}`, deviceB);
const readyB3 = await b3.ready;
const lobbyB3 = readyB3.conversations.find((conversation) => conversation.kind === "lobby");
assert(lobbyB3.unread === 0, "okundu isaretinden sonra unread = 0");

a.socket.close();
b3.socket.close();
await wait(200);
console.log("M3 protokol testleri gecti");
