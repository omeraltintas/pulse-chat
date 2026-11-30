<#
.SYNOPSIS
  Windows'tan uçtan uca duman testi: HTTP + WebSocket + kalıcılık.

.DESCRIPTION
  /healthz ve /version uçlarını kontrol eder, ardından iki WS istemcisi açıp
  birinin gönderdiği mesajın diğerine ulaştığını ve REST geçmişine yazıldığını
  doğrular.

.EXAMPLE
  .\scripts\smoke.ps1
  .\scripts\smoke.ps1 -BaseUrl http://192.168.56.10:8080
#>
[CmdletBinding()]
param(
  [string]$BaseUrl = "http://192.168.56.10:8080"
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

Write-Host "==> HTTP" -ForegroundColor Cyan
$health = Invoke-RestMethod "$BaseUrl/healthz"
$version = Invoke-RestMethod "$BaseUrl/version"
$health | ConvertTo-Json -Compress | Write-Host
$version | ConvertTo-Json -Compress | Write-Host

Write-Host "==> WebSocket + kalıcılık" -ForegroundColor Cyan
$wsUrl = $BaseUrl -replace '^http', 'ws'
$tmpScript = Join-Path $env:TEMP "chat-smoke.mjs"
$script = @"
const base = '$BaseUrl';
const url = '$wsUrl/ws';
const stamp = Date.now();
const nameA = 'smoke-A-' + stamp;
const nameB = 'smoke-B-' + stamp;
const deviceA = crypto.randomUUID();
const deviceB = crypto.randomUUID();
const body = 'ping-' + crypto.randomUUID().slice(0, 8);
const timeout = setTimeout(() => { console.error('TIMEOUT'); process.exit(1); }, 10000);

function connect(name, device) {
  const ws = new WebSocket(url);
  const ready = new Promise((resolve, reject) => {
    ws.onopen = () => ws.send(JSON.stringify({ v: 1, t: 'hello', device_id: device, name }));
    ws.onerror = () => reject(new Error('ws baglanti hatasi'));
    const onMessage = (event) => {
      const frame = JSON.parse(event.data);
      if (frame.t === 'ready') {
        ws.removeEventListener('message', onMessage);
        resolve(frame);
      }
      if (frame.t === 'error') {
        ws.removeEventListener('message', onMessage);
        reject(new Error('sunucu hatasi: ' + frame.code + ' ' + frame.message));
      }
    };
    ws.addEventListener('message', onMessage);
  });
  return { ws, ready };
}

(async () => {
  const a = connect(nameA, deviceA);
  const b = connect(nameB, deviceB);
  const [readyA, readyB] = await Promise.all([a.ready, b.ready]);

  const lobby = readyA.conversations.find((c) => c.kind === 'lobby');
  if (!lobby) throw new Error('lobby bulunamadi');
  if (!readyB.conversations.some((c) => c.id === lobby.id)) {
    throw new Error('ikinci istemci lobby uyesi degil');
  }

  const delivered = new Promise((resolve) => {
    b.ws.addEventListener('message', (event) => {
      const frame = JSON.parse(event.data);
      if (frame.t === 'msg' && frame.body === body && frame.sender.name === nameA) {
        resolve(frame);
      }
    });
  });

  a.ws.send(JSON.stringify({
    v: 1,
    t: 'chat',
    conversation_id: lobby.id,
    client_msg_id: crypto.randomUUID(),
    body,
  }));

  const received = await delivered;
  console.log('OK: mesaj A -> B ulasti (seq ' + received.seq + ')');

  const response = await fetch(
    base + '/api/conversations/' + lobby.id + '/messages?device_id=' + deviceB,
  );
  if (!response.ok) throw new Error('gecmis istegi basarisiz: ' + response.status);
  const history = await response.json();
  const persisted = history.messages.some(
    (message) => message.body === body && message.id === received.id,
  );
  if (!persisted) throw new Error('mesaj REST gecmisinde yok');

  console.log('OK: mesaj Postgres gecmisinde (toplam ' + history.messages.length + ' kayit)');
  clearTimeout(timeout);
  // process.exit kullanmiyoruz: Windows'ta acik WS handle'i ile cikmak
  // libuv assertion'i tetikliyor. Soketleri kapatip dogal cikisi bekliyoruz.
  a.ws.close();
  b.ws.close();
})().catch((error) => {
  console.error('FAIL: ' + error.message);
  process.exit(1);
});
"@
$script | Set-Content -Path $tmpScript -Encoding utf8
node $tmpScript
$code = $LASTEXITCODE
if ([System.IO.File]::Exists($tmpScript)) { [System.IO.File]::Delete($tmpScript) }
if ($code -ne 0) { throw "smoke test başarısız" }
