# Pulse

**Redis Pub/Sub ile ölçeklenen, Postgres kalıcılıklı gerçek zamanlı sohbet.**

![version](https://img.shields.io/badge/version-0.4.0-blue)
![node](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-12-F69220?logo=pnpm&logoColor=white)
![react](https://img.shields.io/badge/react-19-61DAFB?logo=react&logoColor=black)
![docker](https://img.shields.io/badge/docker%20compose-v5-2496ED?logo=docker&logoColor=white)

Pulse, tek bir VM üzerinde **birden çok gateway instance'ı** ile çalışan bir
sohbet uygulaması. Amaç yalnızca "çalışan bir sohbet" değil; yatay ölçekleme,
instance'lar arası fanout, yeniden bağlanma ve veri kaybı olmadan mesaj
tamamlama davranışını gerçek bir dağıtık sistem üzerinde göstermek.

![Pulse masaüstü görünümü](docs/screenshots/desktop.png)

## Özellikler

- **Lobby + birebir DM** (hafif kimlik: cihaz UUID'si, şifre yok).
- **3 gateway instance'ı** Nginx `least_conn` arkasında; sticky session yok.
- **Redis Pub/Sub fanout**: kullanıcılar farklı instance'larda olsa da mesaj
  ve DM olayları herkese ulaşır.
- **Birleşik presence**: instance başına 10 sn'lik snapshot + 35 sn TTL.
- **Postgres geçmişi**: konuşma başına atomik `seq`, sayfalama, okunmamış sayacı.
- **Dayanıklılık**: `after_seq` ile resume, `client_msg_id` ile dedupe,
  `localStorage` outbox (çevrimdışı kuyruk), üstel geri çekilme.
- **Etkileşim**: canlı "yazıyor…" göstergesi, okundu bilgisi, aktif olmayan
  konuşmalar için toast bildirimi ve sekme başlığında okunmamış sayacı.
- **Açık tema arayüzü**: iki panelli masaüstü düzeni, mobilde çekmece.

## Mimari

```
tarayıcı ──HTTP/WS──> nginx (least_conn)
                        ├── gateway1 ─┐
                        ├── gateway2 ─┼── Redis Pub/Sub (fanout + presence)
                        └── gateway3 ─┘        │
                              │                └── chat:conv:<id>
                              │                    chat:user:<id>
                              └── Postgres (mesaj geçmişi, konuşma başına seq)
```

| Bileşen | Görev |
|---|---|
| **Nginx** | Statik SPA + `/api` + `/ws` upgrade proxy, `least_conn` |
| **Gateway** | Fastify + `ws`; mesajı DB'ye yazar, Redis kanalına yayınlar |
| **Redis** | Pub/Sub fanout, instance'lar arası presence (kalıcılık kapalı) |
| **Postgres** | Kullanıcı, konuşma, üyelik, mesaj; `seq` transaction içinde üretilir |

Bir mesajın yolculuğu:

1. İstemci `chat` frame'ini `client_msg_id` ile gönderir.
2. Gateway aynı `client_msg_id` daha önce geldiyse **yeni kayıt açmaz**,
   mevcut mesajı döner (idempotent).
3. Yeni mesajsa `conversations.last_seq + 1` ile Postgres'e yazılır.
4. Frame `chat:conv:<id>` kanalına yayınlanır; tüm instance'lar kendi
   odalarındaki bağlantılara dağıtır.

Tasarım kararları: [`docs/adr`](docs/adr)

## Hızlı başlangıç

### Gereksinimler

- Docker + Docker Compose çalışan bir Linux VM (Ubuntu 24.04 test edildi).
- Geliştirme makinesinde **Node 24+**, **pnpm 12+** ve SSH erişimi.
- Deploy script'i PowerShell ile yazıldı (Windows PowerShell 5.1 / PowerShell 7).

### 1. Bağımlılıklar

```powershell
pnpm install
pnpm -r build
```

### 2. Ortam dosyası

```powershell
Copy-Item infra\.env.example infra\.env
```

`infra/.env` içinde en az şunları kendi ortamına göre düzenle:

```dotenv
CHAT_BIND_ADDR=192.168.56.10        # Nginx'in VM'de dinleyeceği adres
PUBLIC_ORIGIN=http://192.168.56.10:8080
POSTGRES_PASSWORD=degistir-beni
```

> `infra/.env` **repoya girmez** (`.gitignore`). Örnek dosyadaki `chat/chat`
> yalnızca lab içindir; internete açık bir ortamda kullanma.

### 3. Deploy

```powershell
.\scripts\dev-deploy.ps1 -Remote <ssh-host>
```

Script kaynakları arşivleyip VM'e gönderir, imajları derler, migration'ı
çalıştırır ve `docker compose up -d --remove-orphans` ile ayağa kaldırır.

Arayüz: `http://<vm-ip>:8080`

Diğer komutlar:

```powershell
.\scripts\dev-logs.ps1            # tüm loglar
.\scripts\dev-logs.ps1 gateway1   # tek servis
.\scripts\smoke.ps1               # HTTP + WS + Postgres kalıcılık testi
node .\scripts\verify-m3.mjs      # dedupe + resume + unread
```

Testler `smoke-*`, `m3-*` gibi geçici kullanıcı/mesaj bırakır:

```powershell
scp .\scripts\cleanup-tests.sql <ssh-host>:~/
ssh <ssh-host> "docker exec -i chat-postgres psql -U chat -d chat -f - < ~/cleanup-tests.sql"
```

### Mobil

Kenar çubuğu küçük ekranlarda çekmeceye dönüşür:

<img src="docs/screenshots/mobile.png" alt="Mobil çekmece" width="320" />

## Ölçek doğrulaması (M2)

Tek VM'de üç gateway ile:

| Kontrol | Sonuç |
|---|---|
| HTTP dağılımı (`/version` × 12) | gw1=4, gw2=4, gw3=4 (`least_conn`) |
| 9 WS istemcisi, birleşik presence | 9 kullanıcı, üç instance birleşti |
| gw1 → gw2 / gw1 → gw3 mesajı | her ikisi de ulaştı (Redis fanout) |
| Kalıcılık | mesaj Postgres geçmişinde, `seq` konuşma başına artıyor |
| Yeni üye okunmamış sayacı | `unread: 0` (geçmiş okunmuş kabul edilir) |
| `/healthz` (her instance) | `db: ok`, `redis: ok` |

Neden sticky session yok: sunucu tarafında bağlantıya özel oturum durumu
tutulmuyor; kimlik `hello` ile doğrulanıyor, oda üyeliği DB'den türetiliyor.
Ayrıntı: [ADR-002](docs/adr/0002-redis-fanout.md).

## Dayanıklılık (M3)

- **Resume**: `ready` frame'i konuşma başına `lastSeq` taşır. İstemci kendi
  bildiği en yüksek `seq` ile karşılaştırır, eksik aralığı
  `GET /api/conversations/:id/messages?after_seq=…` ile sayfa sayfa çeker.
- **Dedupe**: `(conversation_id, client_msg_id)` unique; tekrar gönderim yeni
  `seq` üretmez. Eşzamanlı çakışmada (`23505`) mevcut satır döndürülür.
- **Outbox**: ack (`msg`) gelene kadar mesaj `localStorage`'da tutulur;
  `ready` sonrası yeniden gönderilir, sayfa yenilemesinde korunur.
- **Backoff**: üstel geri çekilme + sunucunun `reconnect.delay_ms` değeri.

| Kontrol | Sonuç |
|---|---|
| Aynı `client_msg_id` iki kez | aynı `id` ve `seq`, DB'de tek kayıt |
| Çevrimdışıyken gelen mesaj | yeniden bağlanınca resume ile geldi |
| Çevrimdışı gönderim | kuyruğa alındı, `ready` sonrası tek kez teslim |
| `after_seq` + unread | kaçırılanlar geldi, okundu sonrası `unread: 0` |

Ayrıntı: [ADR-003](docs/adr/0003-resume-dedupe-outbox.md)

## Etkileşim (M4)

- **Yazıyor**: istemci `typing` frame'ini 1.5 sn'de bir yollar; alıcı 3 sn
  boyunca başlıkta "… yazıyor" görür, kendi frame'ini filtreler.
- **Okundu**: her konuşma özeti `reads` (kullanıcı → okunan `seq`) taşır.
  En son gönderilen mesajın altında DM'de `okundu`, lobby'de `N kişi okundu`
  görünür; kimse okumadıysa `iletildi`.
- **Bildirim**: aktif olmayan bir konuşmaya mesaj gelince toast çıkar
  (5 sn sonra kendiliğinden kapanır), tıklayınca konuşma açılır. Sekme
  başlığı `(N) Pulse` olarak okunmamış sayısını gösterir.

| Kontrol | Sonuç |
|---|---|
| A yazarken B'nin başlığı | "A yazıyor…" göründü |
| Lobby'ye yazılan mesaj | `1 kişi okundu` etiketi |
| DM'de karşı taraf okuyunca | `okundu` etiketi |
| Aktif olmayan DM mesajı | toast + `(1) Pulse` başlığı |
| Toast'a tıklama | DM açıldı, sayaç sıfırlandı |

## Protokol (v1)

Tek bir `v` alanıyla sürümlenen, zod ile doğrulanan JSON frame'leri.
Tek kaynak: [`packages/protocol`](packages/protocol/src/index.ts).

| Yön | Frame | Amaç |
|---|---|---|
| C→S | `hello` | `device_id` + `name`; `ready` ile yanıtlanır |
| C→S | `chat` | `conversation_id`, `client_msg_id`, `body` |
| C→S | `read` | Konuşmadaki okunan `seq` |
| C→S | `typing` | Konuşmada yazıyor göstergesi |
| C→S | `ping` | Uygulama seviyesi canlılık |
| S→C | `ready` | Kullanıcı, konuşmalar, presence, `instance_id` |
| S→C | `msg` | Kalıcı mesaj (id, seq, gönderen, zaman) |
| S→C | `presence` | Birleşik çevrimiçi liste |
| S→C | `conversation` | Yeni/güncel DM özeti |
| S→C | `read` | Okundu bilgisi yayını |
| S→C | `typing` | Yazıyor yayını (gönderen dahil, istemci filtreler) |
| S→C | `error` / `reconnect` | Hata kodu / yeniden bağlanma ipucu |

## Proje yapısı

```
apps/
  gateway/            Fastify HTTP API + WebSocket + Redis fanout
  web/                Vite + React 19 + Tailwind 4 SPA
packages/
  protocol/           zod şemaları + tel protokolü tipleri
  db/                 Drizzle şeması, SQL migration, Store
infra/
  compose.yml         Redis + Postgres + migrate + gateway1..3 + nginx
  nginx.conf          upstream + WS upgrade + /api proxy
  .env.example        ortam değişkenleri örneği
docs/
  adr/                mimari karar kayıtları
  screenshots/        README görselleri
scripts/              deploy, log, smoke, doğrulama, temizlik
```

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `CHAT_BIND_ADDR` | `192.168.56.10` | Nginx'in host üzerinde dinleyeceği adres |
| `PUBLIC_ORIGIN` | `http://192.168.56.10:8080` | WS Origin doğrulaması; boşsa kapalı |
| `POSTGRES_USER` / `PASSWORD` / `DB` | `chat` | Postgres kimliği |
| `LOG_LEVEL` | `info` | Gateway log seviyesi |
| `GIT_SHA` | `dev` | `/version` üzerinden imaj etiketi |

## Yol haritası

- [x] **M0** iskelet: nginx + tek gateway + WS
- [x] **M1** kalıcılık: Postgres, migration, konuşma/DM modeli, hafif kimlik
- [x] **M2** ölçek: 3 gateway, Redis Pub/Sub fanout, birleşik presence
- [x] **M3** dayanıklılık: resume, dedupe, çevrimdışı kuyruk
- [x] **M4** etkileşim: typing, okundu bilgisi, bildirimler

- [ ] **M5** gözlemlenebilirlik: Prometheus/Grafana
- [ ] **M6** CI/CD: GitHub Actions + SSH deploy
- [ ] **M7** kaos: instance/Redis düşürme, yeniden bağlanma

## Güvenlik ve sınırlar

> **Bu proje bir laboratuvar/demo çalışmasıdır, üretim için değildir.**
> Kimlik doğrulama yoktur; `device_id` istemci tarafından üretilir ve taklit
> edilebilir. Rate limit, mesaj moderasyonu ve TLS sonlandırma yoktur.
> İnternete açık bir ortamda kullanmayın.

- Rate limit / flood koruması yok (M7 öncesi eklenecek).
- Redis Pub/Sub "at-most-once": anlık canlılık kaybolabilir; istemci
  `after_seq` ile eksikleri tamamlar.
- Outbox cihaz başına `localStorage`'da; çoklu cihaz senkronizasyonu yok.
- Instance listesi compose'da sabit (`gateway1..3`); dinamik ölçekleme için
  servis keşfi/ingress gerekir.
- Terraform bu aşamada bilinçli olarak ertelendi: [ADR-001](docs/adr/0001-terraform-ertelendi.md).
