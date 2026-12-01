# Değişiklik günlüğü

Bu proje [Semantic Versioning](https://semver.org/lang/tr/) kullanır.

## [0.4.0] — 2026-12-01

### Eklendi

- **M4 — Etkileşim**: `typing` frame'i (istemci 1.5 sn throttle, alıcıda 3 sn
  TTL), başlıkta "… yazıyor" göstergesi.
- Konuşma özetlerine `reads` (kullanıcı → okunan `seq`) eklendi; mesaj
  balonlarında `okundu` / `N kişi okundu` / `iletildi` etiketi.
- Aktif olmayan konuşmalar için toast bildirimleri (5 sn otomatik kapanma,
  tıklayınca konuşmayı açma) ve sekme başlığında okunmamış sayacı.

### Notlar

- Bildirimler yalnızca sekme açıkken çalışır; Web Push / e-posta yoktur.

## [0.3.0] — 2026-11-30

### Eklendi

- **M0 — İskelet**: Nginx + tek gateway, ham WebSocket protokolü (`hello`,
  `chat`, `read`, `ping`), canlılık kontrolü ve otomatik yeniden bağlanma.
- **M1 — Kalıcılık**: Postgres + Drizzle şeması, SQL migration runner,
  konuşma/DM modeli, konuşma başına atomik `seq`, geçmiş sayfalama, hafif
  kimlik (cihaz UUID'si).
- **M2 — Ölçek**: 3 gateway instance'ı, Redis Pub/Sub fanout, instance'lar
  arası birleşik presence, `least_conn` dağıtımı, sticky session gerektirmeyen
  tasarım, DB + Redis sağlık kontrolleri.
- **M3 — Dayanıklılık**: `after_seq` ile resume, `client_msg_id` ile
  idempotent gönderim (unique index + yarış koşulu yönetimi),
  `localStorage` outbox ve çevrimdışı kuyruk, sunucu ipuçlu üstel backoff.
- Açık tema arayüzü: iki panelli masaüstü düzeni, mobil çekmece, arama,
  okunmamış rozetleri, profil adı düzenleme.
- Doğrulama script'leri: `smoke.ps1`, `verify-m3.mjs`, `cleanup-tests.sql`.
- Mimari karar kayıtları: ADR-001 (Terraform ertelendi), ADR-002 (Redis
  fanout, sticky session yok), ADR-003 (resume, dedupe, outbox).

### Notlar

- Kimlik doğrulama yoktur; proje demo/lab amaçlıdır.
- `infra/.env` repoya dahil edilmez.
