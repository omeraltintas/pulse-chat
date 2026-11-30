# ADR-001 — Terraform'u erteleyen karar

- **Durum:** Kabul edildi
- **Tarih:** 2026-11-26

## Bağlam

Proje tek bir Ubuntu VM'de (`devops-lab-01`) çalışıyor. VM zaten mevcut,
Docker 29 ve Compose v5 kurulu; aynı makinede başka lab stack'leri de var.
Altyapı tarafında istenen şey "tekrarlanabilir ve açıklanabilir" bir kurulum.

## Karar

Bu aşamada Terraform kullanmıyoruz. Altyapı **Docker Compose** ile tanımlı;
kurulum adımları `README.md` ve deploy script'lerinde.

## Gerekçe

1. Tek VM ve tek ortam var; Terraform'un sağladığı çoklu ortam/Drift yönetimi
   şu an kullanılmıyor.
2. Compose zaten idempotent: `up -d` tekrar çalıştırılabilir.
3. VM sağlama (provisioning) bu projenin kapsamı dışında; VM kullanıcı
   tarafından başlatılıyor.
4. Erken eklenen Terraform, Docker imaj build'i ve uygulama yaşam döngüsünü
   ikiye bölerdi (Terraform + Compose) ve hata ayıklamayı zorlaştırırdı.

## Sonuçlar

- Ortam sayısı artarsa (staging/prod) veya VM'ler çoğalırsa Terraform'a geçiş
  için kapı açık.
- O noktada hedef: `terraform` ile VM/ağ/volume, Compose ile uygulama; ya da
  Kubernetes'e geçiş.
- Bu karar M6 (CI/CD) sonrası yeniden değerlendirilecek.

## Alternatifler

- **Terraform + cloud-init**: Tek VM için aşırı; state yönetimi ve provider
  kurulumu ek yük.
- **Ansible**: Compose'un yaptığı işi tekrar eder; imaj sürümleri yine
  Compose'da kalır.
