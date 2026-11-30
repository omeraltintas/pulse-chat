# ADR-002 — Redis Pub/Sub fanout, sticky session yok

- **Durum:** Kabul edildi
- **Tarih:** 2026-11-27

## Bağlam

WebSocket bağlantısı tek bir gateway instance'ına düşer ve orada yaşar.
Kullanıcılar farklı instance'lara bağlanabilir. Bir odadaki mesajın, odaya üye
olan **tüm** bağlantılara — hangi instance'ta olurlarsa olsunlar — ulaşması
gerekir. Nginx arkasında 3 gateway var.

## Karar

1. Mesaj önce Postgres'e yazılır (kalıcı, sıralı).
2. Gateway, frame'i `chat:conv:<conversationId>` kanalına yayınlar.
3. Tüm instance'lar bu kanala abonedir; kendi yerel odasına broadcast eder.
4. DM oluşturma gibi kullanıcıya özel olaylar `chat:user:<userId>` kanalına
   gider; her instance kendi bağlı kullanıcısını kontrol eder.
5. Presence, her instance'ın kendi kullanıcı listesini `chat:presence`
   kanalına periyodik (10 sn) yayınlaması ve birleştirmesiyle hesaplanır.

**Sticky session kullanılmıyor.** Nginx `least_conn` ile dağıtır; WS upgrade
sonrası bağlantı zaten tek instance'a sabitlenir.

## Gerekçe

- Sunucu tarafında bağlantıya özel oturum durumu yok: kimlik `hello` ile
  doğrulanıyor, oda üyeliği DB'den türetiliyor, her instance aynı Postgres'i
  okuyor.
- Sticky (`ip_hash`) ölçeklemeyi bozar: aynı NAT arkasındaki kullanıcılar tek
  instance'a yığılır, instance ölünce o kullanıcılar tamamen düşer.
- Pub/Sub, instance sayısını bağlantı sayısından bağımsız kılar; yeni instance
  eklendiğinde kod değişmez.

## Sonuçlar

- Redis, sistemin kritik bağımlılığıdır: kullanılamıyorsa `/healthz` 503 döner
  ve yeni trafik sağlıklı instance'lara yönlenir; ancak fanout çalışmaz.
- Pub/Sub teslimatı **at-most-once**'dır. Instance, mesajı yayınladıktan hemen
  sonra çökerse diğer instance'lar o frame'i kaçırabilir. Kalıcı geçmiş
  Postgres'ten yüklendiği için veri kaybı olmaz; yalnızca anlık canlılık
  etkilenir. M3'te seq tabanlı resume ile kapatılacak.
- Presence, 10 sn'lik snapshot'lar + 35 sn TTL ile yakınsar; anlık değil
  "eninde sonunda doğru" (eventually consistent).
- Instance'lar compose'da `gateway1..3` olarak sabit. Dinamik ölçekleme için
  Nginx'in DNS/keşif katmanı veya bir ingress gerekir.

## Alternatifler

- **`ip_hash` / sticky cookie**: Yukarıdaki ölçekleme ve hata toleransı
  sorunları nedeniyle reddedildi.
- **Socket.IO + Redis adapter**: Aynı işi yapar ama özel protokol, ek
  bağımlılık ve istemci kütüphanesi getirir. Ham WS + kendi protokolümüz daha
  şeffaf.
- **Postgres `LISTEN/NOTIFY`**: Ek bileşen gerektirmez ama payload boyutu
  sınırlı, bağlantı yönetimi ayrı ve Redis kadar esnek değil. Redis zaten
  presence ve ileride rate limit için de kullanılacak.
