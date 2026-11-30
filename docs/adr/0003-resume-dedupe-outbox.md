# ADR-003 — Resume, dedupe ve çevrimdışı kuyruk

- **Durum:** Kabul edildi
- **Tarih:** 2026-11-30

## Bağlam

M2'de fanout Redis Pub/Sub ile yapılıyor; teslimat **at-most-once**. WebSocket
bağlantısı deploy, ağ kopması veya mobil arka plana geçişte düşebilir. Bu
durumda:

1. Bağlantı yokken gönderilen mesajlar istemciye hiç ulaşmayabilir (canlılık
   kaybı; kalıcı veri Postgres'te duruyor).
2. İstemci "gönderdim" sandığı bir mesajı yeniden gönderirse çift kayıt
   oluşabilir.
3. Kullanıcı çevrimdışıyken yazdığı mesajı kaybedebilir.

## Karar

### 1. Resume: `after_seq` ile geçmişten tamamlama

`ready` frame'i her konuşma için sunucudaki `lastSeq`'i taşır. İstemci, bellekte
yüklü her konuşma için kendi bildiği en büyük `seq` ile bunu karşılaştırır.
Fark varsa:

```
GET /api/conversations/:id/messages?device_id=…&after_seq=<bilinen>&limit=100
```

sayfa sayfa (en fazla 10 sayfa) eksik aralığı çeker ve `mergeMessages` ile
`seq` sırasına sokar. Protokole yeni bir frame eklenmedi; mevcut HTTP yolu
kullanıldı.

Neden REST, neden WS frame'i değil:

- Aynı kod yolu ilk yükleme (`before_seq`) ve resume (`after_seq`) için ortak.
- Nginx arkasındaki HTTP yolu zaten test edilmiş ve yetki kontrolü var.
- WS üzerinden sayfalama yapmak, bağlantı koptuğunda yarım kalan akışı
  yönetmeyi gerektirir.

### 2. Dedupe: `(conversation_id, client_msg_id)` unique

İstemci her mesaja bir UUID üretir. Sunucu `appendMessage` içinde önce bu
anahtarla kaydı arar:

- Varsa **yeni seq üretmez**, mevcut mesajı yalnızca gönderene döner
  (`duplicate: true`).
- Yoksa konuşmanın `last_seq`'ini transaction içinde artırıp mesajı yazar.

Eşzamanlı iki deneme unique index'i ihlal ederse (`23505`) transaction geri
alınır; kazanan transaction commit ettiği için mevcut satır okunup yine
`duplicate: true` dönülür. Böylece retry'lar idempotenttir.

### 3. Outbox: ack gelene kadar `localStorage`

Gönderilen her mesaj `chat.outbox` altında `{conversationId, clientId, body,
at}` olarak tutulur. `msg` frame'i aynı `client_msg_id` ile gelince (ack)
kuyruktan düşer. Bağlantı yokken gönderim başarısız olursa mesaj kuyrukta
kalır; bir sonraki `ready` sonrası tekrar gönderilir. Yeniden gönderim
dedupe sayesinde güvenlidir.

Kuyruk sayfa yenilemesinde de korunur; `ready` geldiğinde bekleyen mesajlar
"gönderiliyor…" balonu olarak yeniden gösterilir.

### 4. Yeniden bağlanma gecikmesi

Sunucu kapanırken `reconnect` frame'inde `delay_ms` gönderir (deploy için
1500 ms). İstemci üstel geri çekilme (1s → 2s → … → 15s + jitter) ile bu
değerin büyüğünü kullanır.

## Sonuçlar

- Pub/Sub'ın at-most-once olması artık veri kaybına yol açmıyor: mesaj
  Postgres'te, istemci resume ile tamamlıyor. Canlılık gecikmesi bağlantı
  kurulunca kapanıyor.
- Aynı mesajın birden çok kez gönderilmesi güvenli; çift kayıt yok.
- Outbox cihaz başına (`localStorage`) çalışır; farklı sekmede açılan oturum
  aynı kuyruğu paylaşır (aynı origin). Çoklu cihaz senkronizasyonu kapsam
  dışı.
- Resume yalnızca bellekte yüklü konuşmalar için çalışır. Yüklenmemiş bir
  konuşma açıldığında zaten `before_seq` ile en güncel sayfa gelir.
- Konuşma başına resume en fazla 10×100 mesaj çeker; daha büyük farklarda
  kullanıcı "daha eski mesajlar" ile veya sayfa yenileyerek tamamlar. Bu,
  bağlantı uzun süre kapalıysa oluşabilecek büyük boşluklarda bilinçli bir
  sınırdır.
- Outbox'taki bir mesajın konuşması silinirse gönderim `forbidden` döner ve
  mesaj kuyrukta kalır. Konuşma silme özelliği olmadığı için şu an erişilemez
  bir durum.

## Alternatifler

- **WS üzerinden `resume` frame'i**: Sayfalama ve yarım kalan akış yönetimi
  ekler; HTTP ile aynı işi daha karmaşık yapar.
- **Seq ACK protokolü (her mesaja ack)**: Daha güçlü teslim garantisi verir
  ama bağlantı başına ek durum ve gecikme getirir; `client_msg_id` + REST
  resume aynı sonucu daha az mekanizmayla sağlıyor.
- **Kuyruğu IndexedDB'de tutmak**: Büyük hacimler için doğru, ancak mesaj
  başına birkaç KB'lık metin için `localStorage` yeterli.
