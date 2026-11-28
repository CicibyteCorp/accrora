# Accrora uygulama imajı (API + web). Derleme bu imajda YAPILMAZ: bağlam, testleri ve derlemesi sınırlı
# konteynerde geçmiş ~/accrora/ci/<ad> dizinidir (scripts/remote-test.sh); burada yalnız kopyalanır.
# Yol /work: Next.js derleme çıktısı derlendiği yolu bekler.
FROM node:24-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /work
COPY . /work
USER 1000:1000
