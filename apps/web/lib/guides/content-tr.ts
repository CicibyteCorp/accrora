// Rehber metinleri, Türkçe (K141–K146). Yalnız bugün kodda ve arayüzde çalışan özellikler; {{anahtar}} ekrandaki etiket.
// Yasal, vergi veya fiyat iddiası yok. İngilizcesi content-en.ts'te, bölüm ve adım sayıları aynı.
import type { GuideContent } from './types.ts';

export const guidesTr: GuideContent = {
  'getting-started': {
    title: 'Başlarken',
    summary: 'Hesap açın, e-posta adresinizi onaylayın ve ülke, para birimi ve saat dilimiyle ilk organizasyonunuzu kurun.',
    sections: [
      {
        heading: 'Hesap açma',
        steps: [
          'Sitenin üst menüsünden {{nav.signUp}} sayfasını açın.',
          '{{auth.name}}, {{auth.email}} ve {{auth.password}} alanlarını doldurup {{auth.submitSignUp}} düğmesine basın. Parola en az 12 karakter olmalıdır.',
          'Gelen e-postadaki bağlantıyı açın, kayıtta seçtiğiniz parolayı girin ve {{auth.verify.submit}} düğmesine basın. Bağlantı tek başına onaylamaz.',
          'Ardından {{nav.signIn}} sayfasından giriş yapın. Google ile giriş düğmesi görünüyorsa onu da kullanabilirsiniz.',
        ],
        note: 'E-posta birkaç dakika içinde gelmezse istenmeyen e-posta klasörünü kontrol edin.',
      },
      {
        heading: 'İlk organizasyonu kurma',
        steps: [
          'Girişten sonra {{nav.organizations}} sayfasında {{org.new.button}} düğmesine basın; açılan pencerede şirketin adını, ülkesini, adresini ve saat dilimini girin.',
          '{{org.create.displayName}} ve isterseniz {{org.create.legalName}} girin.',
          '{{org.region.country}} seçin. {{org.create.baseCurrency}} ve {{org.region.timezone}} ülkeye göre önerilir; öneriyi değiştirebilirsiniz.',
          '{{org.region.language}} seçip {{org.create.submit}} düğmesine basın.',
        ],
        note: 'Ana para birimi ilk kayıt veya belgeden sonra değiştirilemez. Ülke, saat dilimi ve dil daha sonra {{ledger.nav.settings}} sayfasındaki {{org.settings.title}} kartından değişir.',
      },
    ],
  },
  'chart-of-accounts': {
    title: 'Hesap planı',
    summary: 'Hesap planını hazır bir şablondan başlatın, kendi hesaplarınızı ekleyin, kullanmadığınız hesabı arşivleyin ve hesap ekstresini görün.',
    sections: [
      {
        heading: 'Şablondan başlama',
        steps: [
          'Organizasyonun yan menüsünden {{ledger.nav.accounts}} sayfasını açın.',
          '{{ledger.template.title}} bölümünde önerilen hesapları inceleyin.',
          '{{ledger.template.confirm}} kutusunu işaretleyip {{ledger.template.apply}} düğmesine basın.',
        ],
      },
      {
        heading: 'Hesap ekleme ve arşivleme',
        steps: [
          '{{ledger.account.code}}, {{ledger.account.name}}, {{ledger.account.type}} ve {{ledger.account.subtype}} alanlarını doldurun; gerekirse {{ledger.account.normalBalance}} seçin.',
          '{{ledger.account.create}} düğmesine basın.',
          'Artık kullanmadığınız hesabı {{ledger.account.archive}} ile arşivleyin; {{ledger.account.unarchive}} ile geri alın. Hareket görmüş hesap silinmez.',
          'Bir hesabın adına tıklayınca {{ledger.account.statement}} açılır: hareketler ve bakiye.',
        ],
      },
    ],
  },
  'journal-approval': {
    title: 'Yevmiye ve dört göz onayı',
    summary: 'Borç ve alacağı dengeli yevmiye kaydı girin, isterseniz kesinleştirmeden önce ikinci bir kişinin onayını zorunlu kılın.',
    sections: [
      {
        heading: 'Kayıt girme',
        steps: [
          '{{ledger.nav.journal}} sayfasında {{ledger.journal.new}} düğmesine basın.',
          '{{ledger.journal.date}} ve {{ledger.journal.description}} girin; her satırda bir {{ledger.entry.account}} seçip yalnız {{ledger.entry.debit}} ya da yalnız {{ledger.entry.credit}} yazın.',
          'Gerekirse {{ledger.entry.addLine}} ile satır ekleyin. Borç ve alacak toplamı eşit olunca {{ledger.entry.balanced}} yazar.',
          '{{ledger.entry.saveDraft}} ile taslak olarak kaydedin. Taslak düzenlenebilir veya {{ledger.entry.delete}} ile silinebilir.',
          'Kaydın sayfasında {{ledger.entry.post}} düğmesine basın. Kesinleşmiş kayıt değişmez; düzeltme {{ledger.entry.reverse}} ile ters kayıtla yapılır.',
        ],
      },
      {
        heading: 'Dört göz onayı',
        steps: [
          'Sahip veya yönetici {{ledger.nav.settings}} sayfasında {{ledger.settings.requireApproval}} kutusunu işaretleyip {{ledger.settings.save}} düğmesine basar.',
          'Bundan sonra kaydı giren kişi taslakta {{ledger.entry.submit}} düğmesini kullanır; kayıt onay bekleyen duruma geçer.',
          'Kaydı girenden farklı bir sahip veya yönetici kaydı açıp {{ledger.entry.approve}} ya da {{ledger.entry.reject}} seçer. Kişi kendi kaydını onaylayamaz.',
          'Onaylanan kayıt {{ledger.entry.post}} ile kesinleşir.',
        ],
      },
    ],
  },
  'period-lock': {
    title: 'Dönem kilidi',
    summary: 'Kapanan bir dönemi kilitleyin: kilit tarihine kadar (o gün dahil) hiçbir kayıt kesinleşmez.',
    sections: [
      {
        heading: 'Dönemi kilitleme',
        steps: [
          'Sahip veya yönetici {{ledger.nav.settings}} sayfasını açar.',
          '{{ledger.settings.lockDate}} alanına tarihi girip {{ledger.settings.save}} düğmesine basar.',
          'Kilit yoksa sayfada {{ledger.settings.notLocked}} yazar.',
        ],
      },
      {
        heading: 'Kilidi geri çekme',
        steps: [
          'Kilit tarihini daha erken bir tarihe almak için {{ledger.settings.reopenReason}} alanı doldurulmalıdır.',
          'Gerekçe ve değişiklik denetim kaydına yazılır; genel bakış sayfasındaki denetim kaydından izlenir.',
        ],
      },
    ],
  },
  contacts: {
    title: 'Müşteriler ve tedarikçiler',
    summary: 'Faturalarda ve gelir-gider belgelerinde kullanacağınız müşteri ve tedarikçileri ekleyin.',
    sections: [
      {
        heading: 'Kişi ekleme',
        steps: [
          'Yan menüden {{ledger.nav.contacts}} sayfasını açın.',
          '{{contact.name}} ve isterseniz {{contact.email}} girin.',
          '{{contact.kind}} olarak müşteri, tedarikçi ya da ikisini birden seçin ve {{contact.create}} düğmesine basın.',
        ],
        note: 'Çok sayıda kişiyi CSV dosyasından almak için "İçe aktarma" rehberine bakın.',
      },
    ],
  },
  'income-expenses': {
    title: 'Gelir, gider ve fişler',
    summary: 'Faturasız giderleri ve nakit gelirleri kaydedin, fişini veya makbuzunu ekleyin; yanlış belgeyi ters kayıtla iptal edin.',
    sections: [
      {
        heading: 'Belge girme',
        steps: [
          '{{ledger.nav.documents}} sayfasında {{doc.newExpense}} ya da {{doc.newIncome}} düğmesine basın.',
          '{{doc.date}}, {{doc.amount}}, {{doc.description}} ve gerekirse {{doc.reference}} ile {{doc.contact}} girin.',
          'Giderde {{doc.category.expense}} ve {{doc.payment.expense}}, gelirde {{doc.category.income}} ve {{doc.payment.income}} hesabını seçin.',
          '{{doc.save}} ile taslak bırakın ya da {{doc.savePost}} ile hemen kesinleştirin.',
        ],
        note: 'Aynı tutar ve kişiyle başka belge varsa ekran olası tekrar uyarısı gösterir; kayıt engellenmez.',
      },
      {
        heading: 'Fiş ekleme ve iptal',
        steps: [
          'Belgenin sayfasındaki {{doc.attachments}} bölümünde dosyayı seçip {{doc.attachments.upload}} düğmesine basın. PDF, PNG, JPEG ve WebP kabul edilir, dosya başına en çok 10 MB.',
          'Belgenin yevmiye kaydını {{doc.journal}} bağlantısıyla görün.',
          'Yanlış belgeyi {{doc.voidDate}} seçip {{doc.void}} ile iptal edin. Belge silinmez; ters kayıt oluşur.',
        ],
      },
    ],
  },
  'invoices-payments': {
    title: 'Faturalar, dekontlar ve ödemeler',
    summary: 'Satış faturası kesin, PDF indirin, tahsilatı kaydedin; alacak dekontu ve tedarikçi faturasıyla çalışın.',
    sections: [
      {
        heading: 'Satış faturası',
        steps: [
          '{{ledger.nav.invoices}} sayfasında {{inv.new.sales}} düğmesine basın.',
          '{{inv.customer}}, {{inv.issueDate}} ve isterseniz {{inv.dueDate}} seçin. Her satıra açıklama, hesap, {{inv.line.quantity}} ve tutar girin; vergi gerekiyorsa {{inv.line.addTax}} ile ayrı satır ekleyin.',
          '{{inv.save}} ile taslak kaydedin, sonra fatura sayfasında {{inv.issue}} düğmesine basın. Numara kesilirken verilir.',
          '{{inv.pdf}} ile faturanın PDF dosyasını indirin.',
        ],
        note: 'Vergi oranlarını siz tanımlarsınız; oran seçince vergi hesaplanır ve gösterilir, tutarı değiştirebilirsiniz. Oranları mali müşavirinizle denetleyin.',
      },
      {
        heading: 'Tahsilat, ödeme ve dekont',
        steps: [
          'Kesilmiş faturanın {{inv.payments}} bölümünde {{inv.payment.date}}, {{inv.payment.amount}} ve {{inv.payment.account}} girip {{inv.payment.receipt}} düğmesine basın. Bu yalnız kayıttır; para hareket ettirilmez.',
          'İade veya indirim için fatura sayfasında {{inv.creditNote.create}} düğmesini kullanın; dekont taslağı ilgili faturaya bağlanır.',
          'Yanlış faturayı {{inv.voidDate}} seçip {{inv.void}} ile iptal edin.',
        ],
      },
      {
        heading: 'Tedarikçi faturası',
        steps: [
          '{{ledger.nav.bills}} sayfasında {{inv.new.bill}} düğmesine basın; {{inv.vendor}} ve {{inv.supplierReference}} girin.',
          'Taslağı kaydedip {{inv.record}} düğmesine basın; ödemeyi {{inv.payment.payment}} ile kaydedin.',
          'Açık alacak ve borçları {{ledger.nav.aging}} sayfasında görün.',
        ],
        note: 'Defter ayarlarında onay zorunluysa faturalar da kesinleşmeden önce onaydan geçer.',
      },
    ],
  },
  'reports-csv': {
    title: 'Raporlar ve CSV',
    summary: 'Mizan, gelir tablosu, bilanço, defter-i kebir ve yaşlandırma raporlarını görün ve CSV olarak indirin.',
    sections: [
      {
        heading: 'Rapor alma',
        steps: [
          '{{ledger.nav.reports}} sayfasında {{report.trialBalance}}, {{report.incomeStatement}}, {{report.balanceSheet}} veya {{report.generalLedger}} seçin.',
          'Tarihi ({{report.asOf}} ya da {{report.from}} ve {{report.to}}) girin; rapor seçilen tarihlere göre gösterilir.',
          '{{report.csv}} ile aynı raporu CSV dosyası olarak indirin.',
        ],
      },
      {
        heading: 'Yaşlandırma',
        steps: [
          '{{ledger.nav.aging}} sayfasında {{aging.receivable}} veya {{aging.payable}} seçin ve {{aging.asOf}} tarihini girin.',
          'Açık kalemler vade dilimlerine göre listelenir; {{aging.csv}} ile indirin.',
        ],
      },
    ],
  },
  'data-export': {
    title: 'Veri dışa aktarma',
    summary: 'Organizasyonun bütün muhasebe verisini tek ZIP dosyası olarak indirin.',
    sections: [
      {
        heading: 'ZIP indirme',
        steps: [
          'Organizasyon sahibi {{ledger.nav.settings}} sayfasındaki {{export.title}} kartını açar.',
          'Tahmini kayıt ve ek sayısına bakıp {{export.button}} düğmesine basar; indirme başlayana kadar sayfa açık kalmalıdır.',
          'ZIP dosyasında CSV dosyaları, tam JSON, ekler ve içerik listesi bulunur.',
        ],
      },
      {
        heading: 'Muhasebeci erişimi',
        steps: [
          'Muhasebeci yalnız sahibin izniyle dışa aktarabilir. Sahip aynı karttaki {{export.permissions.title}} bölümünde izni açar veya kapatır.',
          'Her istek, indirme ve izin değişikliği denetim kaydına yazılır.',
        ],
      },
    ],
  },
  import: {
    title: 'İçe aktarma (CSV)',
    summary: 'Hesap planını veya müşteri ve tedarikçileri başka bir sistemden CSV dosyasıyla alın; önce önizleyin, sonra tek adımda uygulayın.',
    sections: [
      {
        heading: 'Dosya yükleme ve eşleme',
        steps: [
          'Sahip veya yönetici {{ledger.nav.settings}} sayfasında {{import.settings.link}} düğmesine basar.',
          '{{import.kind.label}} sorusunda hesap planı veya kişiler seçin; {{import.file.label}} alanına dosyayı koyup {{import.upload.button}} düğmesine basın. Yalnız CSV kabul edilir (.xlsx değil).',
          '{{import.step.mapping}} adımında her alan için dosyanızdaki sütunu seçin; sistem başlıklardan öneri yapar.',
        ],
      },
      {
        heading: 'Önizleme, uygulama ve geri alma',
        steps: [
          '{{import.preview.button}} düğmesine basın. Hatalı satırlar satır numarası ve nedeniyle listelenir; zaten var olan kayıtlar atlanır ve değiştirilmez.',
          'Hata yoksa {{import.apply.button}} düğmesiyle hepsini tek adımda aktarın: bir satır bile hatalıysa hiçbiri aktarılmaz.',
          'Gerekirse {{import.history.title}} listesinden {{import.undo.button}} ile geri alın. Eşleştirilmiş veya kilitlenmiş banka satırları geri alınamaz. Hareket görmüş hesaplar silinmez, arşivlenir; kişiler arşivlenir.',
        ],
        note: 'Aynı dosya, geri alınmadıkça ikinci kez aktarılamaz. Açılış bakiyeleri ve geçmiş faturalar henüz içe aktarılamaz.',
      },
    ],
  },
  'team-roles': {
    title: 'Ekip, roller ve davetler',
    summary: 'Ekip arkadaşınızı e-postayla davet edin ve rolünü seçin.',
    sections: [
      {
        heading: 'Davet gönderme',
        steps: [
          'Organizasyonun {{app.nav.team}} sayfasında {{org.members.title}} listesini görün; davetler yalnız bu sayfada gönderilir.',
          '{{org.invite.title}} bölümünde {{org.invite.email}} ve {{org.invite.role}} seçip {{org.invite.submit}} düğmesine basın.',
          '{{org.invitations.title}} listesinden daveti {{org.invitations.resend}} ile yeniden gönderin veya {{org.invitations.revoke}} ile geri çekin.',
          'Davet edilen kişi davet edilen e-posta adresiyle giriş yapar ve e-postadaki bağlantıda {{invite.accept.submit}} düğmesine basar.',
        ],
      },
      {
        heading: 'Roller',
        steps: [
          'Sahip ve Yönetici ekibi, davetleri ve defter ayarlarını yönetir, onay bekleyen kayıtları onaylar.',
          'Muhasebeci kayıt, belge ve fatura girer.',
          'Üye ve Görüntüleyici kayıtları ve raporları görür, kayıt girmez.',
        ],
        note: 'Veri dışa aktarma yalnız sahibe açıktır; muhasebeci sahibin izniyle aktarabilir.',
      },
    ],
  },
  'security-2fa': {
    title: 'İki adımlı doğrulama ve güvenlik',
    summary: 'Hesabınıza ikinci adım ekleyin, açık oturumları kapatın ve parolanızı değiştirin.',
    sections: [
      {
        heading: 'İki adımlı doğrulamayı açma',
        steps: [
          'Üst menüden {{nav.security}} sayfasını açın.',
          '{{security.tfa.title}} bölümünde {{security.currentPassword}} girip {{security.tfa.enable}} düğmesine basın.',
          'Ekrandaki kodu doğrulama uygulamanızla tarayın, {{security.tfa.code}} alanına uygulamadaki kodu yazıp {{security.tfa.confirm}} düğmesine basın.',
          'Gösterilen yedek kodları güvenli bir yerde saklayın; her biri bir kez kullanılır.',
          'Bundan sonra girişte parolanızdan sonra {{auth.mfa.title}} adımı gelir.',
        ],
      },
      {
        heading: 'Oturumlar ve parola',
        steps: [
          '{{security.sessions.title}} bölümünde açık oturumları görün; tek tek {{security.sessions.revoke}} ile ya da {{security.sessions.revokeOthers}} ile kapatın.',
          '{{security.password.title}} bölümünde mevcut ve yeni parolanızı girip {{security.password.submit}} düğmesine basın; diğer oturumlar kapanır.',
          'Parolanızı unuttuysanız giriş sayfasındaki {{auth.forgot.link}} bağlantısını kullanın.',
        ],
      },
    ],
  },
  'support-tickets': {
    title: 'Destek talepleri',
    summary: 'Hata, uyarı, düzeltme, istek, öneri veya soru iletin ve destek ekibiyle yazışın.',
    sections: [
      {
        heading: 'Talep açma',
        steps: [
          'Üst çubuktaki {{support.link}} bağlantısını veya yan menüdeki {{support.section}} bölümünü kullanın.',
          '{{support.field.type}}, {{support.field.title}} ve {{support.field.description}} girin; isterseniz {{support.field.attachments}} ekleyin (PDF, PNG, JPEG veya WebP).',
          '{{support.new.submit}} düğmesine basın. Talebe yalnız bulunduğunuz sayfanın yolu, uygulama sürümü, dil ve tarayıcı adı eklenir.',
        ],
      },
      {
        heading: 'Yazışma',
        steps: [
          'Taleplerinizi {{support.list.title}} sayfasında görün. Yeni yanıt olunca üst çubuktaki bağlantıda sayı görünür.',
          'Talebi açıp {{support.reply.label}} alanına yazın ve {{support.reply.submit}} düğmesine basın.',
          'Kapanmış talebe yanıt yazılmaz; yeni bir talep açabilirsiniz.',
        ],
        note: 'Bir rehberi yanlış veya eksik bulursanız rehberin altındaki "Bildir" bağlantısı düzeltme talebini rehberin adıyla açar.',
      },
    ],
  },
};
