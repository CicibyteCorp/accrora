import { EMAIL_VERIFICATION_TTL_SECONDS } from '@accrora/core';
// Tanıtım sitesi metinleri — Türkçe (DECISIONS K80). Yalnız kodda doğrulanmış özellikler (features.ts, K81).
// Fiyat, sertifika/uyumluluk, e-belge, vergi beyanı veya banka bağlantısı iddiası yoktur (site.test.ts denetler).
import { company } from './company.ts';
import type { SiteContent } from './types.ts';

const c = company;

/** Doğrulama bağlantısının gösterilen süresi: belirtecin gerçek ömrüyle aynı sabit (K114). */
const VERIFY_HOURS = EMAIL_VERIFICATION_TTL_SECONDS / 3600;

export const tr: SiteContent = {
  common: {
    updatedLabel: 'Son güncelleme',
    version: 'Sürüm 1',
    onThisPage: 'Bu sayfada',
    sample: 'Örnek veri',
    footerText: 'Küçük işletmeler ve onlarla çalışan muhasebeciler için çevrim içi defter tutma.',
    kickers: { features: 'Bugün çalışanlar', about: 'Accrora', contact: 'Bize ulaşın', legal: 'Yasal' },
  },
  auth: {
    signUp: { title: 'İlk defterinizi bugün açın', ticks: ['Hazır hesap planı şablonları', 'PDF fatura ve temel mali raporlar', 'Ekip, roller ve onay'] },
    signIn: { title: 'Defteriniz kaldığınız yerde', ticks: ['İki adımlı doğrulama desteği', 'Açık oturumlarınızı görün ve kapatın', 'Türkçe ve İngilizce arayüz'] },
    password: { title: 'Hesabınıza güvenle dönün', ticks: ['Sıfırlama bağlantısı yalnız e-posta adresinize gider', 'Bağlantı 30 dakika geçerlidir', 'Sıfırlama tüm oturumları kapatır'] },
    verify: {
      title: 'E-postanızı parolanızla onaylayın',
      ticks: [
        'Kayıtta seçtiğiniz parolayı girerek e-posta adresinizi onaylayın',
        `Bağlantı ${VERIFY_HOURS} saat geçerlidir ve bir kez kullanılır`,
        'Bu hesabı siz açmadıysanız onaylamayın; adres sizinse "Parolanızı mı unuttunuz?" yolunu kullanın',
      ],
    },
  },
  home: {
    title: 'Küçük işletmeler için güvenilir defter tutma',
    description:
      'Accrora; çift taraflı defter, onaylı yevmiye, dönem kilidi, satış ve tedarikçi faturaları, yaşlandırma ve temel mali raporları tek yerde toplayan çevrim içi ön muhasebe uygulamasıdır.',
    eyebrow: 'Küçük işletmeler ve muhasebeciler için',
    headline: ['Defteriniz her zaman ', 'dengede', ', her kaydın bir izi var'],
    lead:
      'Faturanızı kesin, giderinizi ve tahsilatınızı kaydedin. Mizan, gelir tablosu ve bilanço doğrudan defterden çıksın.',
    primaryCta: 'Hesap oluşturun',
    secondaryCta: 'Özellikleri inceleyin',
    ticks: ['Çift taraflı defter', 'İki adımlı doğrulama', 'Türkçe ve İngilizce'],
    mock: {
      label: 'Accrora satış faturaları ekranının örnek verili temsili görünümü',
      address: 'accrora.cicibyte.com',
      nav: ['Genel', 'Hesap planı', 'Yevmiye', 'Faturalar', 'Belgeler', 'Yaşlandırma', 'Raporlar'],
      active: 3,
      title: 'Satış faturaları',
      kpis: [['Açık alacak', '8.600,00'], ['Hizmet geliri', '12.100,00'], ['Gider', '4.250,00']],
      head: ['Numara', 'Alıcı', 'Durum', 'Tutar'],
      rows: [
        ['INV-000014', 'Örnek Tasarım', 'open', '4.800,00'],
        ['INV-000013', 'Deneme Gıda', 'partial', '3.400,00'],
        ['INV-000012', 'Örnek Yazılım', 'paid', '3.900,00'],
        ['Taslak', 'Deneme Lojistik', 'draft', '1.250,00'],
      ],
      balanced: { title: 'Kayıt dengede', text: 'Borç 4.800,00 = Alacak 4.800,00' },
      approval: { title: 'Onay bekliyor', text: 'İkinci bir kişi onaylar' },
    },
    status: { open: 'Açık', partial: 'Kısmen ödendi', paid: 'Ödendi', draft: 'Taslak', recorded: 'Kaydedildi' },
    featuresKicker: 'Neler yapabilirsiniz',
    featuresTitle: 'Ön muhasebenin tamamı tek yerde',
    featuresText: 'Her ekran aynı deftere yazar; rakamlar birbirinden kopmaz.',
    tiles: {
      ledger: {
        title: 'Çift taraflı defter',
        text: 'Borç ve alacak eşit değilse kayıt kesinleşmez. Kesinleşen kayıt silinmez; düzeltme ters kayıtla yapılır.',
        debit: 'Borç · Alıcılar', credit: 'Alacak · Hizmet gelirleri', amount: '1.000,00', balanced: 'Dengede',
      },
      invoices: {
        title: 'Faturalar ve ödemeler',
        text: 'Satış faturası, alacak dekontu, tedarikçi faturası, kısmi tahsilat ve PDF çıktısı.',
        rows: [['INV-000013', 'partial', '3.400,00'], ['Tahsilat', 'recorded', '1.200,00']],
        remaining: 'Kalan', remainingAmount: '2.200,00',
      },
      aging: {
        title: 'Yaşlandırma',
        text: 'Hangi alacak ne kadar gecikmiş, tek bakışta.',
        buckets: [['4.800', 'Gelmemiş'], ['2.200', '1–30'], ['1.100', '31–60'], ['500', '61–90'], ['0', '90+']],
      },
      receipts: {
        title: 'Gider ve fişler',
        text: 'Fişi ekleyin; dosya saklanmadan önce zararlı yazılım taramasından geçer.',
        files: ['kira-fisi.pdf', 'kirtasiye.jpg', 'yakit.png'], clean: 'Temiz',
      },
      team: {
        title: 'Ekip ve roller',
        text: 'E-postayla davet edin; herkes yalnız yetkisi kadarını yapsın.',
        members: [['AY', 'Ayşe (örnek)', 'Sahip'], ['MK', 'Murat (örnek)', 'Muhasebeci'], ['EC', 'Ece (örnek)', 'Görüntüleyici']],
      },
    },
    allFeatures: 'Tüm özellikler',
    flowKicker: 'Nasıl çalışır',
    flowTitle: 'Faturadan rapora dört adım',
    flow: [
      { title: 'Organizasyonu kurun', text: 'Hazır Türkçe veya İngilizce hesap planını onaylayın.' },
      { title: 'Faturanızı kesin', text: 'Numara boşluksuz verilir, kayıt deftere işlenir.' },
      { title: 'Tahsilatı kaydedin', text: 'Kısmi ödeme serbest; açık bakiye güncel kalır.' },
      { title: 'Raporunuzu alın', text: 'Ekranda görün veya CSV olarak indirin.' },
    ],
    approval: {
      kicker: 'Görevler ayrılığı',
      title: 'Dört göz onayı ile hata deftere girmeden yakalanır',
      text: 'Onayı açtığınızda kaydı hazırlayan kişi kendi kaydını onaylayamaz.',
      bullets: [
        'Taslak, onaya gönderme, onay, kesinleşme',
        'Dönem kilidi ile kapanan aya yeni kayıt girilmez',
        'Kilidi geri almak gerekçe ister ve denetim kaydına işlenir',
      ],
      sheetTitle: 'Yevmiye kaydı',
      sheetStatus: 'Kesinleşti',
      steps: [
        ['Hazırlandı', 'Murat (örnek)'],
        ['Onaya gönderildi', 'Murat (örnek)'],
        ['Onaylandı', 'Ayşe (örnek), ikinci kişi'],
        ['Deftere kesin işlendi', 'Artık değiştirilemez'],
      ],
    },
    reports: {
      kicker: 'Raporlar',
      title: 'Rakamlar ayrı bir tablodan değil, defterden gelir',
      text: 'Raporlar kesinleşmiş defter satırlarından hesaplanır.',
      bullets: ['Mizan ve defter-i kebir', 'Gelir tablosu ve bilanço', 'Alacak ve borç yaşlandırma, CSV dışa aktarma'],
      sheetTitle: 'Mizan',
      head: ['Hesap', 'Borç', 'Alacak'],
      rows: [
        ['Kasa', '12.400,00', ''],
        ['Alıcılar', '8.600,00', ''],
        ['Genel giderler', '4.250,00', ''],
        ['Satıcılar', '', '3.150,00'],
        ['Sermaye', '', '10.000,00'],
        ['Hizmet gelirleri', '', '12.100,00'],
      ],
      total: 'Toplam',
      totals: ['25.250,00', '25.250,00'],
    },
    security: {
      kicker: 'Güvenlik',
      title: 'Defteriniz size ait ve korunuyor',
      text: 'Aşağıdakilerin hepsi bugün uygulamada çalışır.',
      items: [
        { title: 'İki adımlı giriş', text: 'Doğrulama uygulaması ve 10 yedek kod.' },
        { title: 'Değişmeyen geçmiş', text: 'Kesinleşmiş kayıt değiştirilemez ve silinemez.' },
        { title: 'Rol bazlı yetki', text: 'Her organizasyonun verisi diğerlerinden ayrıdır.' },
        { title: 'Taranan ekler', text: 'Dosyalar saklanmadan önce zararlı yazılım için taranır.' },
      ],
    },
    honestKicker: 'Açık olalım',
    honestTitle: 'Accrora’nın bugün yapmadıkları',
    honest: [
      'Accrora bir defter tutma aracıdır; vergi veya hukuk danışmanlığı vermez.',
      'Vergi oranlarını siz tanımlarsınız; oran seçince vergi hesaplanır ve gösterilir, tutarı değiştirebilirsiniz. Oranları mali müşavirinizle denetleyin.',
      'Resmî kurumlara hiçbir bildirim veya gönderim yapmaz; banka hesaplarınıza bağlanmaz.',
      'Tahsilat ve ödeme kayıtları yalnız kayıttır; Accrora para transferi yapmaz.',
    ],
    faqKicker: 'Sık sorulanlar',
    faqTitle: 'Merak edilenler',
    faq: [
      { q: 'Kurulum gerekiyor mu?', a: 'Hayır. Accrora tarayıcıdan kullanılır. Masaüstü ve mobil uygulama henüz yok.' },
      { q: 'Verilerimi dışarı alabilir miyim?', a: 'Raporları ve yaşlandırmayı CSV olarak, satış faturasını ve alacak dekontunu PDF olarak indirebilirsiniz.' },
      { q: 'Birden fazla kişi kullanabilir mi?', a: 'Evet. Ekip arkadaşlarınızı e-postayla davet edip beş rolden birini verirsiniz: sahip, yönetici, muhasebeci, üye veya görüntüleyici.' },
      { q: 'Birden fazla para birimi tutulur mu?', a: 'Defter her organizasyonun ana para biriminde tutulur. Faturaları, tahsilatları ve gelir/gider belgelerini başka para birimlerinde, sizin girdiğiniz kurla kaydedebilirsiniz; kur farkı ayrıca gösterilir. Kurlar otomatik çekilmez.' },
    ],
    ctaTitle: 'Başlamaya hazır mısınız?',
    ctaText: 'Hesap oluşturun, e-posta adresinizi doğrulayın ve ilk organizasyonunuzu kurun.',
  },
  features: {
    title: 'Özellikler',
    description:
      'Accrora özellikleri: çift taraflı defter, hesap planı, dört göz onaylı yevmiye, dönem kilidi, gelir-gider ve fişler, satış ve tedarikçi faturaları, alacak dekontu, tahsilat ve ödeme, PDF fatura, yaşlandırma, mali raporlar, CSV, ekip ve iki adımlı doğrulama.',
    intro: 'Bu sayfada yalnız bugün uygulamada çalışan özellikler yer alır. Yeni bir özellik test edilip yayına alındığında buraya eklenir.',
    groups: [
      { title: 'Defter', ids: ['ledger', 'chart-of-accounts', 'journal-approval', 'period-lock'] },
      { title: 'Günlük kayıtlar', ids: ['contacts', 'income-expense-receipts'] },
      { title: 'Faturalar ve borçlar', ids: ['sales-invoices', 'credit-notes', 'supplier-bills', 'payments', 'pdf-invoices', 'aging'] },
      { title: 'Raporlar ve dışa aktarma', ids: ['reports', 'csv-export'] },
      { title: 'Ekip, güvenlik ve dil', ids: ['teams', 'two-factor', 'languages'] },
    ],
    items: {
      ledger: {
        title: 'Çift taraflı defter',
        text: 'Her kayıt en az iki satırdan oluşur ve borç ile alacak toplamı eşit olmalıdır. Kesinleşmiş kayıt değiştirilemez ve silinemez; düzeltme, aslına bağlı bir ters kayıtla yapılır. Kayıt numaraları organizasyon içinde boşluksuz verilir.',
      },
      'chart-of-accounts': {
        title: 'Hesap planı',
        text: 'Hesap türü ve alt türü, hesap kodu, ters hesaplar ve arşivleme. Hazır Türkçe ve İngilizce şablonlar yalnız açık onayınızla uygulanır. Geçmişi olan hesap silinemez ve türü değişmez.',
      },
      'journal-approval': {
        title: 'Yevmiye ve dört göz onayı',
        text: 'Kayıtlar taslak olarak hazırlanır, onaya gönderilir ve onaylandıktan sonra kesinleşir. Onay ayardan açılır; açıkken kaydı hazırlayan, gönderen veya düzenleyen kişi aynı kaydı onaylayamaz. Kural belge ve faturalar için de geçerlidir.',
      },
      'period-lock': {
        title: 'Dönem kilidi',
        text: 'Kilit tarihine kadar olan dönemlere yeni kayıt girilemez. Kilidi geri almak için gerekçe yazmak gerekir ve değişiklik denetim kaydına işlenir.',
      },
      contacts: {
        title: 'Müşteriler ve tedarikçiler',
        text: 'Müşteri ve tedarikçi kartları; faturalar, belgeler ve yaşlandırma bu kartlara bağlanır. Kartlar silinmez, arşivlenir.',
      },
      'income-expense-receipts': {
        title: 'Gelir, gider ve fişler',
        text: 'Gider ve nakit gelir kaydı; her kayıt kendi yevmiye kaydıyla deftere işlenir. Fiş ve belge ekleri (PDF, PNG, JPEG, WebP; en çok 10 MB) saklanmadan önce zararlı yazılım taramasından geçer. Olası mükerrer kayıtlar gösterilir.',
      },
      'sales-invoices': {
        title: 'Satış faturaları',
        text: 'Satır, vade, koşul ve notlarla satış faturası. Numara yalnız fatura kesildiğinde ve boşluksuz verilir (INV-000001). Kesilen fatura değiştirilemez; iptal ters kayıtla yapılır. Vergi satırı isteğe bağlıdır ve elle girilir.',
      },
      'credit-notes': {
        title: 'Alacak dekontları',
        text: 'Bir satış faturasına bağlı alacak dekontu; ayrı numara serisi (CN-000001) vardır ve dekont toplamı faturanın açık bakiyesini aşamaz.',
      },
      'supplier-bills': {
        title: 'Tedarikçi faturaları',
        text: 'Gider veya varlık satırları, vade ve koşullarla tedarikçi faturası ve ekleri. Aynı tedarikçiden aynı numarayla girilen fatura olası mükerrer olarak gösterilir.',
      },
      payments: {
        title: 'Tahsilat ve ödemeler',
        text: 'Müşteri tahsilatını ve tedarikçi ödemesini ilgili faturaya kaydedin; kısmi ödeme serbesttir, fatura tutarını aşan ödeme reddedilir. Bunlar kayıttır: Accrora para transferi yapmaz.',
      },
      'pdf-invoices': {
        title: 'PDF fatura',
        text: 'Satış faturası ve alacak dekontu için PDF; organizasyonunuzun fatura bilgileriyle sunucumuzda üretilir. İptal edilmiş belgenin her sayfasında “İPTAL EDİLDİ” damgası bulunur.',
      },
      aging: {
        title: 'Alacak ve borç yaşlandırma',
        text: 'Açık alacak ve borçlar vadesine göre gruplanır: vadesi gelmemiş, 1–30, 31–60, 61–90 ve 90 günden fazla. Tutarlar defterden hesaplanır ve defterle fark satırı her zaman gösterilir.',
      },
      reports: {
        title: 'Mali raporlar',
        text: 'Mizan, defter-i kebir (hesap dökümü), gelir tablosu ve bilanço; hepsi doğrudan kesinleşmiş defter satırlarından hesaplanır.',
      },
      'csv-export': {
        title: 'CSV dışa aktarma',
        text: 'Raporları ve yaşlandırmayı CSV olarak indirin. Hücreler elektronik tablo formül enjeksiyonuna karşı korunur; büyük toplamlar yuvarlanmadan aktarılır.',
      },
      teams: {
        title: 'Ekip, roller ve davetler',
        text: 'Sahip, yönetici, muhasebeci, üye ve görüntüleyici rolleri. Ekip arkadaşlarınızı e-postayla davet edin, rollerini değiştirin veya ekipten çıkarın; son sahip korunur ve görüntüleyici kayıt değiştiremez.',
      },
      'two-factor': {
        title: 'İki adımlı doğrulama',
        text: 'Doğrulama uygulamasıyla (TOTP) iki adımlı giriş ve 10 yedek kod. Açık oturumlarınızı görün, tek tek veya hepsini birden kapatın, parolanızı değiştirin.',
      },
      languages: {
        title: 'Türkçe ve İngilizce',
        text: 'Arayüzün tamamı Türkçe ve İngilizce kullanılabilir; dil her sayfadan değiştirilebilir.',
      },
    },
    limitsTitle: 'Bugün olmayanlar',
    limits: [
      'Vergi oranlarını siz tanımlarsınız; oran seçince vergi hesaplanır ve gösterilir, tutarı değiştirebilirsiniz. Oranları mali müşavirinizle denetleyin.',
      'Resmî kurumlara bildirim veya gönderim yapılmaz.',
      'Banka hesaplarınıza bağlanılmaz; ödeme kayıtları para hareketi yaratmaz.',
      'Kurlar otomatik çekilmez; yabancı para belgelerinde kuru siz girersiniz.',
      'Masaüstü ve mobil uygulama henüz yok; Accrora tarayıcıdan kullanılır.',
    ],
    ctaText: 'Accrora’yı kendi işletmenizle deneyin.',
  },
  about: {
    title: 'Hakkımızda',
    description: 'Accrora, CiciByte Technology, Inc. tarafından geliştirilen, küçük işletmeler ve muhasebeciler için çevrim içi defter tutma uygulamasıdır.',
    updated: '2026-11-29',
    intro: [
      `Accrora, ${c.name} tarafından geliştirilen çevrim içi bir defter tutma uygulamasıdır. Amacımız küçük işletmelerin ve onlarla çalışan muhasebecilerin günlük kayıtlarını doğru, izlenebilir ve anlaşılır biçimde tutmasını sağlamaktır.`,
    ],
    sections: [
      {
        id: 'approach',
        heading: 'Yaklaşımımız',
        body: [
          'Muhasebe kurallarını yalnız arayüzde değil, veritabanında da uygularız: dengesiz kayıt kesinleşmez, kesinleşmiş kayıt değişmez, kilitli döneme kayıt girilmez. Her kural için otomatik testler vardır.',
          'Özellikleri aşama aşama ve test edildikten sonra yayına alırız. Bu sitede yalnız bugün çalışan özellikleri anlatırız.',
        ],
      },
      {
        id: 'data',
        heading: 'Verileriniz',
        body: [
          'Uygulama ve veritabanı kendi işlettiğimiz sunucuda çalışır. E-postalar bizim işlettiğimiz, Hostinger’dan kiralanan bir sanal sunucuda barındırılan posta sunucusundan gönderilir. Verileriniz dış yapay zekâ hizmetlerine gönderilmez.',
          'Ayrıntılar için gizlilik politikamıza bakabilirsiniz.',
        ],
      },
      {
        id: 'company',
        heading: 'Şirket',
        body: [{ list: [c.name, c.address, c.email, c.phone] }],
      },
    ],
  },
  contact: {
    title: 'İletişim',
    description: 'Accrora ve CiciByte Technology, Inc. ile iletişim: e-posta, telefon ve posta adresi.',
    intro: 'Sorularınız, önerileriniz veya kişisel verilerinizle ilgili talepleriniz için bize yazabilirsiniz.',
    emailLabel: 'E-posta',
    phoneLabel: 'Telefon',
    addressLabel: 'Posta adresi',
    companyLabel: 'Şirket',
    writeUs: 'E-posta gönderin',
    notes: [
      'Hesabınızla ilgili yazarken lütfen hesabınızın e-posta adresinden yazın; parolanızı veya doğrulama kodlarınızı asla paylaşmayın.',
      'Accrora vergi veya hukuk danışmanlığı vermez; bu tür sorular için mali müşavirinize veya avukatınıza danışın.',
    ],
  },
  accountDeletion: {
    title: 'Accrora hesabını silme',
    description: 'Accrora hesabınızın silinmesini nasıl isteyeceğiniz.',
    updated: '2026-12-07',
    intro: [
      `Hesabınızı silmek için uygulamadan istek açın veya ${c.email} adresine yazın. 30 gün içinde yanıtlarız. Kesinleşmiş muhasebe kayıtları saklanır.`,
    ],
    sections: [
      {
        id: 'in-app',
        heading: 'Uygulamadan istek açma',
        body: ['Mobil uygulamada: Diğer → Güvenlik → Silme talebi gönder.'],
      },
    ],
  },
  privacy: {
    title: 'Gizlilik politikası',
    description: 'Accrora gizlilik politikası: hangi kişisel verileri hangi amaçla ve hukuki sebeple işlediğimiz, ne kadar sakladığımız, kimlerle paylaştığımız ve haklarınız (KVKK ve GDPR).',
    updated: '2026-12-08',
    intro: [
      'Bu politika, Accrora web sitesini ve uygulamasını kullandığınızda kişisel verilerinizin nasıl işlendiğini açıklar. 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) ve Avrupa Birliği Genel Veri Koruma Tüzüğü (GDPR, 2016/679) kapsamındaki temel bilgileri içerir.',
      'Bu ilk sürümdür. Henüz tanımlanmamış konuları (ör. bazı saklama süreleri) açıkça belirttik; tanımlandıklarında bu sayfayı güncelleyeceğiz.',
    ],
    sections: [
      {
        id: 'controller',
        heading: '1. Veri sorumlusu',
        body: [
          `Veri sorumlusu ${c.name}’dir. Adres: ${c.address}. E-posta: ${c.email}. Telefon: ${c.phone}.`,
          'Organizasyonunuzun Accrora’ya girdiği muhasebe kayıtlarında (müşteri ve tedarikçi bilgileri dahil) neyin kaydedileceğine organizasyonunuz karar verir. Bu kayıtları hizmeti sunmak için ve yalnız organizasyonunuz adına işleriz.',
        ],
      },
      {
        id: 'data',
        heading: '2. İşlediğimiz veriler',
        body: [
          {
            list: [
              'Hesap verileri: ad soyad, e-posta adresi, parolanın tek yönlü özeti (parolanın kendisi saklanmaz), e-posta doğrulama durumu, iki adımlı doğrulama açıksa şifreli doğrulama anahtarı ve yedek kodlar.',
              'Organizasyon ve ekip verileri: organizasyon adı ve yasal adı, şirket logosu (yüklenirse), para birimi, fatura bilgileri (adres, vergi numarası, e-posta, telefon), üyelikler, roller ve davetler (davet edilen e-posta adresi).',
              'Muhasebe verileri: hesap planı, yevmiye kayıtları, gelir ve gider belgeleri, müşteri ve tedarikçi kartları, faturalar, alacak dekontları, tahsilat ve ödeme kayıtları ve bunlardan üretilen raporlar ve PDF’ler.',
              'Yüklenen dosyalar: fiş, fatura ve belge ekleri (PDF ve görüntü dosyaları).',
              'Oturum ve güvenlik verileri: oturumlar (IP adresi, tarayıcı bilgisi, başlangıç ve son etkinlik zamanı), denetim kaydı (kimin ne zaman hangi işlemi yaptığı, IP adresi ve tarayıcı bilgisi), hız sınırı sayaçları (IP adresi ve hesap başına deneme sayıları), zararlı yazılım taraması sonuçları.',
              'Sunucu günlükleri: istek zamanı, yöntem, durum kodu, süre ve bağlantı adresi gibi teknik bilgiler. Doğrulama ve parola sıfırlama bağlantılarındaki belirteçler günlüğe yazılmaz.',
              'E-posta gönderim kaydı: hangi tür e-postanın ne zaman gönderildiği ve gönderim sonucu (hız sınırları için alıcı adresinin özeti).',
              'Bizimle yazışmalarınız: bize gönderdiğiniz e-postalar.',
            ],
          },
          'Web sitesinde reklam, analiz veya izleme aracı kullanmıyoruz; sayfalar dış kaynaktan yazı tipi, betik veya görsel yüklemez.',
        ],
      },
      {
        id: 'purposes',
        heading: '3. Amaçlar ve hukuki sebepler',
        body: [
          {
            table: {
              head: ['Amaç', 'Veriler', 'Hukuki sebep'],
              rows: [
                ['Hesap açmak, giriş ve hizmeti sunmak (defter, faturalar, raporlar, ekip)', 'Hesap, organizasyon, muhasebe verileri, dosyalar', 'Sözleşmenin kurulması ve ifası (KVKK m. 5/2-c; GDPR m. 6/1-b)'],
                ['Doğrulama, davet ve parola sıfırlama e-postaları', 'E-posta adresi, ad', 'Sözleşmenin ifası (KVKK m. 5/2-c; GDPR m. 6/1-b)'],
                ['Güvenlik: kötüye kullanımı ve yetkisiz erişimi önlemek, hız sınırı, zararlı yazılım taraması, denetim kaydı', 'IP adresi, tarayıcı bilgisi, oturum ve denetim kayıtları, yüklenen dosyalar', 'Meşru menfaat (KVKK m. 5/2-f; GDPR m. 6/1-f) ve sözleşmenin ifası'],
                ['Hizmetin işletilmesi, hata giderme ve yedekleme', 'Sunucu günlükleri, veritabanı yedekleri', 'Meşru menfaat (KVKK m. 5/2-f; GDPR m. 6/1-f)'],
                ['Sorularınıza ve taleplerinize yanıt vermek', 'Yazışmalar', 'Meşru menfaat; başvurularda kanuni yükümlülük (KVKK m. 5/2-ç; GDPR m. 6/1-c)'],
                ['Hukuki taleplerin kurulması, kullanılması veya korunması', 'İlgili kayıtlar', 'Bir hakkın tesisi, kullanılması veya korunması (KVKK m. 5/2-e); meşru menfaat (GDPR m. 6/1-f)'],
              ],
            },
          },
          'Verilerinizi pazarlama amacıyla kullanmıyor, satmıyor ve reklam için paylaşmıyoruz. Verileriniz dış yapay zekâ hizmetlerinde işlenmez.',
        ],
      },
      {
        id: 'retention',
        heading: '4. Saklama süreleri',
        body: [
          'Bugün uygulanan süreler:',
          {
            list: [
              'Oturum: 7 gün kullanılmazsa geçersiz olur; çıkış yaptığınızda veya oturumu kapattığınızda hemen geçersiz olur.',
              'E-posta doğrulama bağlantısı 24 saat, parola sıfırlama bağlantısı 30 dakika, davet 7 gün geçerlidir.',
              'İki adımlı doğrulama girişi sırasındaki geçici çerez 10 dakika geçerlidir.',
              'Sunucu konteyner günlükleri boyuta göre döner: her hizmet için en çok 5 × 10 MB tutulur, eskisinin üzerine yazılır.',
              'Hesap, organizasyon ve muhasebe verileri hesabınız ve organizasyonunuz var olduğu sürece saklanır. Kesinleşmiş muhasebe kayıtları tasarım gereği değiştirilemez ve silinemez; düzeltmeler ters kayıtla yapılır.',
              'İçe aktarma sırasında yüklediğiniz dosya saklanmaz; yalnızca işlem sırasında bellekte okunur. Önizleme için ayrıştırılan satırlar en çok 24 saat tutulur, onayladığınızda ya da süre dolduğunda silinir. Kalıcı olarak yalnızca dosya adı, dosyanın SHA-256 özeti, satır sayıları ve işlemi kimin ne zaman yaptığı kaydedilir; bu kayıt tekrarlı yüklemeyi engellemek ve geri almak için gereklidir. Banka ekstresi aktarımında istisna olarak, onayladığınız satırlar (tarih, açıklama, tutar ve varsa bakiye ile banka referansı) şirketinizin muhasebe verisi olarak kalıcı saklanır.',
            ],
          },
          'Henüz tanımlanmamış olanlar: denetim kaydı, hız sınırı sayaçları, e-posta gönderim kaydı ve şifreli günlük veritabanı yedekleri şu anda süresiz tutulmaktadır; saklama süreleri belirlenmedi. Uygulama içinden hesap veya organizasyon silme yolu henüz yoktur; silme taleplerini e-postayla alır ve tek tek değerlendiririz. Süreler belirlendiğinde bu bölümü güncelleyeceğiz.',
        ],
      },
      {
        id: 'processors',
        heading: '5. Verileri kimlerle paylaşıyoruz',
        body: [
          {
            list: [
              'Barındırma: Uygulama, veritabanı ve yüklenen dosyalar kendi işlettiğimiz sunucuda tutulur.',
              'E-posta: doğrulama, davet ve parola sıfırlama e-postaları bizim işlettiğimiz posta sunucusundan gönderilir. Bu sunucu Hostinger’dan kiralanan bir sanal sunucuda (KVM) barındırılır; Hostinger barındırma sağlayıcısı olarak alıcı adresini ve e-posta içeriğini bu sunucuda işler. E-posta alıcının posta sağlayıcısına iletilir.',
              'Cloudflare, Inc. (ABD): tarayıcınız ile sunucumuz arasındaki trafik Cloudflare ağı ve tüneli üzerinden taşınır. Şifreli bağlantı Cloudflare’de sonlandığı için Cloudflare iletim sırasında istekleri ve IP adresi gibi bağlantı bilgilerini işler. Cloudflare’i yalnız ağ vekili ve tünel olarak kullanıyoruz.',
              'Zararlı yazılım taraması kendi sunucumuzdaki ClamAV ile yapılır; dosyalar dışarı gönderilmez.',
              'Dış yapay zekâ hizmeti kullanılmaz; verileriniz bu tür bir hizmete gönderilmez.',
              'Kanunen yetkili kurum ve kuruluşlar, yalnız hukuken zorunlu olduğunda ve gerekli ölçüde.',
            ],
          },
          'Organizasyonunuzun üyeleri, rollerinin izin verdiği ölçüde organizasyonun verilerini görür.',
        ],
      },
      {
        id: 'google-sign-in',
        heading: 'Google ile giriş',
        requires: 'google',
        body: [
          '“Google ile devam et” seçeneğini kullanırsanız kimliğinizi Google doğrular (Avrupa Ekonomik Alanı ve İsviçre’deki kullanıcılar için Google Ireland Limited, diğerleri için Google LLC). Bu giriş adımı için Google bağımsız veri sorumlusudur ve Google’ın kendi gizlilik politikası geçerlidir: https://policies.google.com/privacy. Sayfalarımız Google betiği yüklemez; tarayıcınız Google’ın giriş sayfasına gider ve geri döner.',
          {
            list: [
              'Google’dan aldığımız veriler yalnız şunlardır: adınız, e-posta adresiniz, bu adresin Google tarafından doğrulanıp doğrulanmadığı ve Google hesap kimliğiniz (“sub” tanımlayıcısı).',
              'Bunları hesabınızı açmak veya bulmak ve sizi giriş yaptırmak için kullanırız (hukuki sebep: sözleşmenin ifası; KVKK m. 5/2-c, GDPR m. 6/1-b). Yalnız Google’ın doğruladığı e-posta adresi kabul edilir.',
              'Google hesabınızdaki profil fotoğrafı saklanmaz. Google’ın erişim, yenileme ve kimlik belirteçleri saklanmaz.',
              'Google’dan yalnız temel giriş izinlerini (openid, email, profile) isteriz; Gmail, Drive, kişiler veya başka bir Google verisine erişimimiz yoktur, çevrimdışı erişim istenmez.',
              'Google hesap kimliğiniz, bir sonraki girişte sizi tanımak için hesabınız durdukça hesabınızla birlikte saklanır.',
              'Giriş sırasında kısa ömürlü, kesinlikle gerekli bir çerez (state) Google’ın yanıtını tarayıcınıza bağlar; ayrıntı çerez bildiriminde.',
            ],
          },
        ],
      },
      {
        id: 'support',
        heading: 'Destek talepleri ve geri bildirim',
        body: [
          'Uygulamadaki “Destek ve geri bildirim” bölümünden bize hata, uyarı, düzeltme, istek, öneri veya soru gönderebilirsiniz.',
          {
            list: [
              'Ne saklanır: talebin türü, başlığı ve açıklaması, yazışmadaki iletiler, eklediğiniz dosyalar (zararlı yazılım taramasından geçer), durum değişiklikleri ve zamanları. Talebe kendiliğinden yalnız bulunduğunuz sayfanın yolu, uygulama sürümü, dil ve tarayıcı bilgisi eklenir; talebi bir organizasyonun sayfasından açarsanız ve o organizasyonun üyesiyseniz organizasyonun kimliği de kaydedilir. Muhasebe kayıtlarınız, tutarlar ve belge içerikleri talebe kendiliğinden eklenmez; yalnız sizin yazdığınız veya eklediğiniz görünür.',
              'Neden: talebinizi yanıtlamak, hataları düzeltmek ve ürünü geliştirmek (hukuki sebep: sözleşmenin ifası ve meşru menfaat; KVKK m. 5/2-c ve 5/2-f, GDPR m. 6/1-b ve 6/1-f).',
              'Kim görür: siz ve Accrora destek ekibi, yani platform yöneticileri (iki adımlı doğrulamayla giriş yapmış yönetici hesapları). Destek ekibinin kendi aralarında yazdığı iç notlar size gösterilmez. Talebin bağlı olduğu organizasyonun öteki üyeleri talebinizi görmez. Destek ekibinin her görüntülemesi ve işlemi denetim kaydına yazılır.',
              'Bildirim: yanıt veya durum değişikliğinde size, yeni talep ve yanıtlarda destek ekibine e-posta gider. E-postada talebin içeriği yoktur, yalnız uygulamadaki talebin bağlantısı vardır.',
              'Saklama süresi: henüz belirlenmedi. Talepler, iletiler ve ekler şu anda silinmez ve süresiz tutulur; uygulamada talep silme yolu yoktur. Silme isteğinizi e-postayla iletebilirsiniz. Süre belirlendiğinde bu bölümü güncelleyeceğiz.',
            ],
          },
        ],
      },
      {
        id: 'directory',
        heading: 'Muhasebeci ve mali müşavir rehberi',
        body: [
          'Muhasebeci veya mali müşavirseniz rehberde kendi profilinizi yayımlayabilirsiniz. Profil yalnız sizin seçiminizle görünür: kaydetmek yayımlamaz, "Yayınla" düğmesine basana dek kimse göremez.',
          {
            list: [
              'Ne saklanır: tür (muhasebeci veya mali müşavir), görünen ad, ülke, şehir/il, diller, isteğe bağlı unvan ve yazdığınız iletişim bilgileri (e-posta, telefon, web sitesi), yayın durumu ve zamanları. Hesap kimliğiniz listede gösterilmez.',
              'Kim görür: yayımladığınız profil ve içindeki iletişim bilgileri herkese açıktır; oturum açmamış ziyaretçiler de görür ve bu bilgileri kopyalayabilir. Yayımlanmamış profili yalnız siz görürsünüz.',
              'Neden: muhasebe hizmeti arayanların sizi bulabilmesi (hukuki sebep: açık rızanız; KVKK m. 5/1, GDPR m. 6/1-a). Bilgileri doğrulamıyoruz; her girişte "Bilgiler doğrulanmamıştır" yazar. Accrora aracı değildir, ücret veya komisyon almaz.',
              'Rızanın geri alınması: "Yayından kaldır" profili hemen listeden kaldırır. Bilgiler hesabınızda kalır ve yeniden yayımlayabilirsiniz. Profilinizi uygulamadan silebilirsiniz. Yanlış veya yanıltıcı profilleri yayından kaldırıp yeniden yayımlanmasını engelleyebiliriz.',
              'Bildir: ziyaretçiler yanlış bilgiyi "Bildir" bağlantısıyla destek talebi olarak iletebilir; bu talepler "Destek talepleri ve geri bildirim" bölümündeki kurallara tabidir.',
            ],
          },
        ],
      },
      {
        id: 'transfers',
        heading: '6. Yurt dışına aktarım',
        body: [
          `Veri sorumlusu ${c.name} Amerika Birleşik Devletleri’nde kuruludur, trafik Cloudflare’in uluslararası ağı üzerinden taşınır ve posta sunucusu Hostinger’ın sunucusunda barındırılır; bu sunucu yurt dışında olabilir. Bu nedenle kişisel verileriniz Türkiye ve Avrupa Ekonomik Alanı dışına aktarılabilir. Aktarımlar hizmetin sunulması için gereklidir; KVKK m. 9 ve GDPR m. 44 ve devamındaki şartlara uygun güvenceleri sağlamak için çalışıyoruz. Sorularınız için bize yazabilirsiniz.`,
        ],
      },
      {
        id: 'security',
        heading: '7. Güvenlik',
        body: [
          'Organizasyonlar arası yalıtım hem uygulamada hem veritabanında (satır düzeyi güvenlik) uygulanır. Bağlantılar şifrelidir, parolalar tek yönlü özetle saklanır, oturum çerezleri yalnız sunucu tarafından okunabilir. Yüklenen dosyalar zararlı yazılım taramasından geçer ve web kökü dışında saklanır. Veritabanı yedekleri şifrelenir. Hiçbir sistem kusursuz değildir; bir güvenlik ihlali olursa kanunun öngördüğü şekilde bildirim yaparız.',
        ],
      },
      {
        id: 'rights',
        heading: '8. Haklarınız ve nasıl kullanacağınız',
        body: [
          'KVKK m. 11 ve GDPR m. 15–22 kapsamında; verilerinizin işlenip işlenmediğini öğrenme, verilerinize erişme ve kopyasını alma, yanlış veya eksik verilerin düzeltilmesini, şartları varsa silinmesini veya işlemenin kısıtlanmasını isteme, meşru menfaate dayanan işlemeye itiraz etme, veri taşınabilirliği, aktarıldığı üçüncü kişileri öğrenme ve zararın giderilmesini talep etme haklarına sahipsiniz.',
          `Talebinizi hesabınızın e-posta adresinden ${c.email} adresine yazarak iletebilirsiniz. Kimliğinizi doğrulamak için ek bilgi isteyebiliriz. Taleplere en geç 30 gün içinde yanıt veririz.`,
          'Muhasebe kayıtları organizasyonunuz adına tutulduğundan, bu kayıtlarla ilgili bazı talepleri organizasyonunuzla birlikte değerlendirmemiz gerekebilir. Kesinleşmiş muhasebe kayıtları tasarım gereği silinmez; bu kayıtlardaki kişisel verilere ilişkin taleplerinizi tek tek değerlendiririz.',
          'Yanıtımızdan memnun kalmazsanız Kişisel Verileri Koruma Kurulu’na veya bulunduğunuz yerdeki veri koruma otoritesine şikâyette bulunabilirsiniz.',
        ],
      },
      {
        id: 'cookies',
        heading: '9. Çerezler',
        body: [
          'Yalnız giriş için zorunlu çerezler kullanırız: oturum çerezi ve iki adımlı doğrulama sırasındaki geçici çerez. Bu çerezler hizmetin çalışması için kesinlikle gereklidir; bu nedenle çerez onayı istenmez. Analiz, reklam veya üçüncü taraf çerezi yoktur. Ayrıntılar çerez bildiriminde yer alır.',
        ],
      },
      {
        id: 'children',
        heading: '10. Çocuklar',
        body: ['Accrora işletmeler için tasarlanmıştır ve 18 yaşından küçüklere yönelik değildir.'],
      },
      {
        id: 'changes',
        heading: '11. Değişiklikler',
        body: ['Bu politikayı değiştirdiğimizde güncelleme tarihini yenileriz; önemli değişiklikleri hesabınızın e-posta adresine de bildiririz.'],
      },
    ],
  },
  terms: {
    title: 'Kullanım koşulları',
    description: 'Accrora kullanım koşulları: hizmetin kapsamı, sorumluluklar, kabul edilebilir kullanım, hesabın sona ermesi ve iletişim.',
    updated: '2026-12-07',
    intro: [
      `Bu koşullar, ${c.name} (“biz”) tarafından sunulan Accrora hizmetini kullanımınızı düzenler. Hesap oluşturarak veya hizmeti kullanarak bu koşulları kabul etmiş olursunuz. Bir organizasyon adına kullanıyorsanız o organizasyon adına kabul etmeye yetkili olduğunuzu beyan edersiniz.`,
    ],
    sections: [
      {
        id: 'service',
        heading: '1. Hizmet',
        body: [
          'Accrora; defter, hesap planı, yevmiye, gelir ve gider kaydı, faturalar, ödeme kayıtları, raporlar ve ekip yönetimi sunan çevrim içi bir defter tutma uygulamasıdır. Hizmetin özellikleri zaman içinde değişebilir; özellik ekleyebilir, değiştirebilir veya kaldırabiliriz.',
        ],
      },
      {
        id: 'account',
        heading: '2. Hesabınız',
        body: [
          'Kayıt sırasında doğru bilgi vermeli ve e-posta adresinizi doğrulamalısınız. Parolanızın ve iki adımlı doğrulama araçlarınızın güvenliğinden siz sorumlusunuz; yetkisiz bir kullanım fark ederseniz bize hemen bildirin. Organizasyonunuza kimi davet edeceğinize ve hangi rolü vereceğinize siz karar verirsiniz.',
        ],
      },
      {
        id: 'as-is',
        heading: '3. Hizmet “olduğu gibi” sunulur',
        body: [
          'Hizmeti özenle geliştirir ve test ederiz; ancak hizmet “olduğu gibi” ve “mevcut olduğu ölçüde” sunulur. Kesintisiz veya hatasız çalışacağını, belirli bir amaca uygun olacağını garanti etmeyiz. Bakım, güncelleme veya beklenmeyen arızalar nedeniyle hizmet geçici olarak kullanılamayabilir.',
          'Yürürlükteki hukukun izin verdiği en geniş ölçüde; dolaylı zararlardan, kâr kaybından ve veri kaybından sorumlu değiliz. Bu sınırlama, kanunen sınırlanamayan sorumluluğu (ör. kast ve ağır kusur) etkilemez.',
        ],
      },
      {
        id: 'responsibility',
        heading: '4. Muhasebe verilerinizden siz sorumlusunuz',
        body: [
          'Girdiğiniz kayıtların doğruluğu, eksiksizliği ve yasal defter tutma, belge düzenleme ve saklama yükümlülüklerinizi yerine getirmeniz sizin sorumluluğunuzdadır. Accrora’nın ürettiği raporlar ve PDF’ler girdiğiniz verilere dayanır.',
          'Önemli verilerinizi raporları ve CSV dışa aktarmayı kullanarak düzenli olarak kendi ortamınıza da almanızı öneririz.',
        ],
      },
      {
        id: 'no-advice',
        heading: '5. Vergi veya hukuk danışmanlığı değildir',
        body: [
          'Accrora vergi, muhasebe veya hukuk danışmanlığı vermez. Vergi oranlarını siz tanımlarsınız; oran seçince vergi hesaplanır ve gösterilir, tutarı değiştirebilirsiniz. Oranları mali müşavirinizle denetleyin. Accrora resmî kurumlara hiçbir bildirim veya gönderim yapmaz ve para transferi yapmaz. Yükümlülükleriniz için mali müşavirinize veya avukatınıza danışın.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '6. Kabul edilebilir kullanım',
        body: [
          'Hizmeti kullanırken şunları yapmamayı kabul edersiniz:',
          {
            list: [
              'hukuka aykırı amaçlarla veya başkalarının haklarını ihlal ederek kullanmak,',
              'zararlı yazılım veya zararlı içerik yüklemek,',
              'başka kullanıcıların veya organizasyonların verilerine izinsiz erişmeye çalışmak, güvenlik önlemlerini aşmaya çalışmak,',
              'hizmeti aşırı yükleyecek otomatik istekler göndermek veya hız sınırlarını aşmaya çalışmak,',
              'sahte kimlikle hesap açmak veya hesabınızı başkasına devretmek.',
            ],
          },
          'Bir güvenlik açığı bulursanız lütfen kullanmadan önce bize bildirin.',
        ],
      },
      {
        id: 'termination',
        heading: '7. Hesabın askıya alınması ve sona ermesi',
        body: [
          'Hesabınızı kapatmak istediğinizde bize e-postayla yazabilirsiniz. Bu koşulları ihlal etmeniz, hizmete veya diğer kullanıcılara zarar vermeniz ya da kanunen zorunlu olması hâlinde hesabınızı askıya alabilir veya kapatabiliriz; mümkün olduğunda önceden haber veririz.',
          'Hesap kapanmadan önce verilerinizi dışa aktarabilmeniz için makul süre tanırız. Verilerin kapanıştan sonra ne kadar saklanacağı gizlilik politikasında açıklanır.',
        ],
      },
      {
        id: 'ip',
        heading: '8. Haklar',
        body: [
          'Girdiğiniz veriler size veya organizasyonunuza aittir. Bu verileri yalnız hizmeti sunmak için işleriz. Accrora yazılımı, adı ve tasarımı üzerindeki haklar bize aittir.',
        ],
      },
      {
        id: 'changes',
        heading: '9. Değişiklikler',
        body: [
          'Bu koşulları değiştirebiliriz. Önemli değişiklikleri yürürlükten önce hesabınızın e-posta adresine bildiririz. Değişiklikten sonra hizmeti kullanmaya devam etmeniz yeni koşulları kabul ettiğiniz anlamına gelir.',
        ],
      },
      {
        id: 'law',
        heading: '10. Uygulanacak hukuk',
        body: [
          'Bu koşullar, tüketici olarak sahip olduğunuz ve bulunduğunuz ülkenin hukukunun size tanıdığı zorunlu hakları sınırlamaz. Uyuşmazlıkları önce bize yazarak dostane yoldan çözmeye çalışırız.',
        ],
      },
      {
        id: 'contact',
        heading: '11. İletişim',
        body: [`${c.name}, ${c.address}. E-posta: ${c.email}. Telefon: ${c.phone}.`],
      },
    ],
  },
  cookies: {
    title: 'Çerez bildirimi',
    description: 'Accrora yalnız giriş için kesinlikle gerekli çerezleri kullanır; analiz, reklam veya üçüncü taraf çerezi yoktur.',
    updated: '2026-12-07',
    intro: [
      'Accrora yalnız giriş yapabilmeniz için kesinlikle gerekli çerezleri kullanır. Tanıtım sayfaları çerez koymaz. Analiz, reklam veya üçüncü taraf çerezi kullanmıyoruz.',
    ],
    sections: [
      {
        id: 'list',
        heading: 'Kullandığımız çerezler',
        body: [
          'Çerez adları güvenli bağlantıda “__Host-accrora.” önekiyle başlar. Hepsi yalnız sunucu tarafından okunabilir (HttpOnly), yalnız bu alan adına gönderilir ve SameSite=Lax ile başka sitelerden gelen isteklere eklenmez.',
        ],
      },
      {
        id: 'consent',
        heading: 'Neden onay istemiyoruz',
        body: [
          'Bu çerezler, istediğiniz hizmeti (giriş yapmak, oturumunuzu sürdürmek ve bir daveti kabul etmek) sunmak için kesinlikle gereklidir. Kesinlikle gerekli çerezler için onay gerekmez; bu yüzden çerez onay penceresi göstermiyoruz. Tarayıcınızdan çerezleri engelleyebilirsiniz, ancak bu durumda giriş yapamazsınız.',
          'Gelecekte zorunlu olmayan bir çerez eklersek önce onayınızı isteriz ve bu bildirimi güncelleriz.',
        ],
      },
    ],
    tableHead: ['Ad', 'Amaç', 'Süre'],
    cookieTable: [
      { name: 'session_token', purpose: 'Giriş yaptığınızı hatırlar (oturum).', duration: '7 gün; kullandıkça yenilenir, çıkışta silinir' },
      { name: 'two_factor', purpose: 'İki adımlı doğrulama açıksa, girişin ikinci adımı tamamlanana kadar ilk adımı hatırlar.', duration: '10 dakika' },
      { name: 'state', requires: 'google', purpose: 'Yalnız Google ile girişte: Google’ın yanıtını bu tarayıcıya bağlar; başka yerde başlatılmış bir girişin burada tamamlanmasını önler (CSRF koruması).', duration: '5 dakika; Google’dan dönünce silinir' },
      { name: 'accrora_invite', purpose: 'Yalnız bir daveti kabul ederken: davetinizi, kayıt olduğunuz, e-postanızı doğruladığınız ya da Google ile giriş yaptığınız sırada şifreli olarak hatırlar; böylece davet bağlantısını yeniden açmanız gerekmez. Tarayıcıdaki kodlar okuyamaz ve yalnız davet işlemlerinde sunucuya gönderilir.', duration: 'En çok 1 saat; davet kabul edildiğinde, davet artık geçerli olmadığında ya da başka bir hesapla girildiğinde silinir' },
    ],
  },
};
