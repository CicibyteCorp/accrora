import { EMAIL_VERIFICATION_TTL_SECONDS } from '@accrora/core';
// Marketing site copy — English (DECISIONS K80). Only features verified in the code (features.ts, K81).
// No pricing, certification/compliance, e-document, tax filing or bank connection claims (site.test.ts checks this).
import { company } from './company.ts';
import type { SiteContent } from './types.ts';

const c = company;

/** Doğrulama bağlantısının gösterilen süresi: belirtecin gerçek ömrüyle aynı sabit (K114). */
const VERIFY_HOURS = EMAIL_VERIFICATION_TTL_SECONDS / 3600;

export const en: SiteContent = {
  common: {
    updatedLabel: 'Last updated',
    version: 'Version 1',
    onThisPage: 'On this page',
    sample: 'Sample data',
    footerText: 'Online bookkeeping for small businesses and the accountants who work with them.',
    kickers: { features: 'Available today', about: 'Accrora', contact: 'Get in touch', legal: 'Legal' },
  },
  auth: {
    signUp: { title: 'Open your first set of books today', ticks: ['Ready-made chart of accounts templates', 'PDF invoices and core financial reports', 'Teams, roles and approvals'] },
    signIn: { title: 'Your books, where you left them', ticks: ['Two-factor authentication support', 'See and sign out your open sessions', 'English and Turkish interface'] },
    password: { title: 'Get back into your account safely', ticks: ['The reset link goes only to your email address', 'The link is valid for 30 minutes', 'A reset signs out every session'] },
    verify: {
      title: 'Confirm your email with your password',
      ticks: [
        'Confirm your email address by entering the password you chose at sign-up',
        `The link is valid for ${VERIFY_HOURS} hour${VERIFY_HOURS === 1 ? '' : 's'} and can be used once`,
        'If you did not create this account, do not confirm it; if this is your address, use "Forgot your password?"',
      ],
    },
  },
  home: {
    title: 'Trustworthy bookkeeping for small businesses',
    description:
      'Accrora is online bookkeeping that brings a double-entry ledger, approved journal entries, period lock, sales and supplier invoices, aging and core financial reports together in one place.',
    eyebrow: 'For small businesses and accountants',
    headline: ['Books that always ', 'balance', ', with a trail behind every entry'],
    lead:
      'Issue your invoices, record expenses and receipts. The trial balance, income statement and balance sheet come straight from the ledger.',
    primaryCta: 'Create an account',
    secondaryCta: 'Explore the features',
    ticks: ['Double-entry ledger', 'Two-factor authentication', 'English and Turkish'],
    mock: {
      label: 'Illustration of the Accrora sales invoices screen with sample data',
      address: 'accrora.cicibyte.com',
      nav: ['Overview', 'Chart of accounts', 'Journal', 'Invoices', 'Documents', 'Aging', 'Reports'],
      active: 3,
      title: 'Sales invoices',
      kpis: [['Open receivables', '8,600.00'], ['Service revenue', '12,100.00'], ['Expenses', '4,250.00']],
      head: ['Number', 'Billed to', 'Status', 'Amount'],
      rows: [
        ['INV-000014', 'Sample Design', 'open', '4,800.00'],
        ['INV-000013', 'Demo Foods', 'partial', '3,400.00'],
        ['INV-000012', 'Sample Software', 'paid', '3,900.00'],
        ['Draft', 'Demo Logistics', 'draft', '1,250.00'],
      ],
      balanced: { title: 'Entry balanced', text: 'Debit 4,800.00 = Credit 4,800.00' },
      approval: { title: 'Awaiting approval', text: 'A second person approves' },
    },
    status: { open: 'Open', partial: 'Partially paid', paid: 'Paid', draft: 'Draft', recorded: 'Recorded' },
    featuresKicker: 'What you can do',
    featuresTitle: 'Your day-to-day bookkeeping in one place',
    featuresText: 'Every screen writes to the same ledger, so the numbers never drift apart.',
    tiles: {
      ledger: {
        title: 'Double-entry ledger',
        text: 'An entry is not posted unless debits equal credits. Posted entries are never deleted; corrections use a reversing entry.',
        debit: 'Debit · Receivables', credit: 'Credit · Service revenue', amount: '1,000.00', balanced: 'Balanced',
      },
      invoices: {
        title: 'Invoices and payments',
        text: 'Sales invoices, credit notes, supplier bills, partial receipts and PDF output.',
        rows: [['INV-000013', 'partial', '3,400.00'], ['Receipt', 'recorded', '1,200.00']],
        remaining: 'Remaining', remainingAmount: '2,200.00',
      },
      aging: {
        title: 'Aging',
        text: 'See at a glance which receivable is overdue, and by how long.',
        buckets: [['4,800', 'Not due'], ['2,200', '1–30'], ['1,100', '31–60'], ['500', '61–90'], ['0', '90+']],
      },
      receipts: {
        title: 'Expenses and receipts',
        text: 'Attach the receipt; every file is scanned for malware before it is stored.',
        files: ['rent-receipt.pdf', 'stationery.jpg', 'fuel.png'], clean: 'Clean',
      },
      team: {
        title: 'Team and roles',
        text: 'Invite by email; everyone can do only what their role allows.',
        members: [['AY', 'Ayşe (sample)', 'Owner'], ['MK', 'Murat (sample)', 'Accountant'], ['EC', 'Ece (sample)', 'Viewer']],
      },
    },
    allFeatures: 'All features',
    flowKicker: 'How it works',
    flowTitle: 'From invoice to report in four steps',
    flow: [
      { title: 'Set up the organization', text: 'Approve the ready-made English or Turkish chart of accounts.' },
      { title: 'Issue your invoice', text: 'Numbers are assigned without gaps and the entry is posted to the ledger.' },
      { title: 'Record the receipt', text: 'Partial payments are fine; the open balance stays current.' },
      { title: 'Get your report', text: 'View it on screen or download it as CSV.' },
    ],
    approval: {
      kicker: 'Segregation of duties',
      title: 'Four-eyes approval catches mistakes before they reach the ledger',
      text: 'When approval is on, the person who prepared an entry cannot approve it.',
      bullets: [
        'Draft, submit for approval, approve, post',
        'A period lock stops new entries in a closed month',
        'Undoing the lock needs a reason and is written to the audit log',
      ],
      sheetTitle: 'Journal entry',
      sheetStatus: 'Posted',
      steps: [
        ['Prepared', 'Murat (sample)'],
        ['Submitted for approval', 'Murat (sample)'],
        ['Approved', 'Ayşe (sample), a second person'],
        ['Posted to the ledger', 'Can no longer be changed'],
      ],
    },
    reports: {
      kicker: 'Reports',
      title: 'The numbers come from the ledger, not a separate table',
      text: 'Reports are calculated from posted ledger lines.',
      bullets: ['Trial balance and general ledger', 'Income statement and balance sheet', 'AR and AP aging, CSV export'],
      sheetTitle: 'Trial balance',
      head: ['Account', 'Debit', 'Credit'],
      rows: [
        ['Cash', '12,400.00', ''],
        ['Receivables', '8,600.00', ''],
        ['General expenses', '4,250.00', ''],
        ['Payables', '', '3,150.00'],
        ['Equity', '', '10,000.00'],
        ['Service revenue', '', '12,100.00'],
      ],
      total: 'Total',
      totals: ['25,250.00', '25,250.00'],
    },
    security: {
      kicker: 'Security',
      title: 'Your books are yours, and they are protected',
      text: 'Everything below works in the application today.',
      items: [
        { title: 'Two-step sign-in', text: 'An authenticator app and 10 backup codes.' },
        { title: 'History that stays', text: 'Posted entries cannot be edited or deleted.' },
        { title: 'Role-based access', text: 'Each organization’s data is kept apart from the others.' },
        { title: 'Scanned attachments', text: 'Files are scanned for malware before they are stored.' },
      ],
    },
    honestKicker: 'To be clear',
    honestTitle: 'What Accrora does not do today',
    honest: [
      'Accrora is a bookkeeping tool; it does not give tax or legal advice.',
      'You define the tax rates; pick one and the tax is calculated and shown, and you can change it. Check the rates with your accountant.',
      'It does not file or send anything to government agencies and does not connect to your bank accounts.',
      'Receipts and payments are records only; Accrora does not move money.',
    ],
    faqKicker: 'Questions',
    faqTitle: 'Frequently asked',
    faq: [
      { q: 'Do I need to install anything?', a: 'No. Accrora runs in your browser. There is no desktop or mobile app yet.' },
      { q: 'Can I get my data out?', a: 'You can download reports and aging as CSV, and sales invoices and credit notes as PDF.' },
      { q: 'Can more than one person use it?', a: 'Yes. Invite teammates by email and give each one of five roles: owner, admin, accountant, member or viewer.' },
      { q: 'Can I keep books in more than one currency?', a: 'The ledger is kept in each organization’s base currency. You can record invoices, payments and receipts in other currencies at a rate you enter; exchange differences are shown separately. Rates are not fetched automatically.' },
    ],
    ctaTitle: 'Ready to start?',
    ctaText: 'Create an account, verify your email address and set up your first organization.',
  },
  features: {
    title: 'Features',
    description:
      'Accrora features: double-entry ledger, chart of accounts, journal with four-eyes approval, period lock, income and expenses with receipts, sales invoices, credit notes, supplier bills, payments, PDF invoices, aging, financial reports, CSV export, teams and two-factor authentication.',
    intro: 'This page lists only what works in the application today. A new feature is added here once it has been tested and released.',
    groups: [
      { title: 'Ledger', ids: ['ledger', 'chart-of-accounts', 'journal-approval', 'period-lock'] },
      { title: 'Day-to-day records', ids: ['contacts', 'income-expense-receipts'] },
      { title: 'Invoices and payables', ids: ['sales-invoices', 'credit-notes', 'supplier-bills', 'payments', 'pdf-invoices', 'aging'] },
      { title: 'Reports and export', ids: ['reports', 'csv-export'] },
      { title: 'Team, security and language', ids: ['teams', 'two-factor', 'languages'] },
    ],
    items: {
      ledger: {
        title: 'Double-entry ledger',
        text: 'Every entry has at least two lines and its debits must equal its credits. Posted entries cannot be edited or deleted; corrections are made with a reversing entry linked to the original. Entry numbers are gapless within an organization.',
      },
      'chart-of-accounts': {
        title: 'Chart of accounts',
        text: 'Account types and subtypes, account codes, contra accounts and archiving. Ready-made Turkish and English templates are applied only with your explicit confirmation. An account with history cannot be deleted and its type cannot change.',
      },
      'journal-approval': {
        title: 'Journal with four-eyes approval',
        text: 'Entries start as drafts, are submitted for approval and are posted once approved. Approval is switched on in the settings; while it is on, the person who prepared, submitted or edited an entry cannot approve it. The same rule applies to documents and invoices.',
      },
      'period-lock': {
        title: 'Period lock',
        text: 'No new entries can be dated on or before the lock date. Reopening a locked period requires a reason, and the change is written to the audit log.',
      },
      contacts: {
        title: 'Customers and vendors',
        text: 'Customer and vendor records that invoices, documents and aging link to. Records are archived, never deleted.',
      },
      'income-expense-receipts': {
        title: 'Income and expenses with receipts',
        text: 'Record expenses and cash income; each one is posted to the ledger through its own journal entry. Receipt and document attachments (PDF, PNG, JPEG, WebP; up to 10 MB) are scanned for malware before they are stored. Possible duplicates are flagged.',
      },
      'sales-invoices': {
        title: 'Sales invoices',
        text: 'Sales invoices with lines, due date, terms and notes. A number is assigned only when the invoice is issued, without gaps (INV-000001). Issued invoices cannot be changed; voiding uses a reversing entry. A tax line is optional and entered by hand.',
      },
      'credit-notes': {
        title: 'Credit notes',
        text: 'Credit notes linked to a sales invoice, with their own number series (CN-000001). A credit note cannot exceed the open balance of its invoice.',
      },
      'supplier-bills': {
        title: 'Supplier bills',
        text: 'Supplier bills with expense or asset lines, due dates, terms and attachments. A bill with the same supplier and the same number is flagged as a possible duplicate.',
      },
      payments: {
        title: 'Receipts and payments',
        text: 'Record customer receipts and supplier payments against the related invoice or bill; partial payments are allowed and overpayments are rejected. These are records: Accrora does not move money.',
      },
      'pdf-invoices': {
        title: 'PDF invoices',
        text: 'PDFs for sales invoices and credit notes, generated on our server with your organization’s invoice details. Every page of a voided document carries a “VOID” stamp.',
      },
      aging: {
        title: 'AR and AP aging',
        text: 'Open receivables and payables grouped by due date: current, 1–30, 31–60, 61–90 and over 90 days. Amounts come from the ledger, and a difference-to-ledger line is always shown.',
      },
      reports: {
        title: 'Financial reports',
        text: 'Trial balance, general ledger (account statement), income statement and balance sheet, all calculated directly from posted ledger lines.',
      },
      'csv-export': {
        title: 'CSV export',
        text: 'Download reports and aging as CSV. Cells are protected against spreadsheet formula injection, and large totals are exported without rounding.',
      },
      teams: {
        title: 'Teams, roles and invitations',
        text: 'Owner, admin, accountant, member and viewer roles. Invite teammates by email, change their roles or remove them; the last owner is protected and viewers cannot change records.',
      },
      'two-factor': {
        title: 'Two-factor authentication',
        text: 'Two-step sign-in with an authenticator app (TOTP) and 10 backup codes. See your open sessions, sign out of one or all of them, and change your password.',
      },
      languages: {
        title: 'Turkish and English',
        text: 'The whole interface is available in Turkish and English, and you can switch language from any page.',
      },
    },
    limitsTitle: 'Not available today',
    limits: [
      'You define the tax rates; pick one and the tax is calculated and shown, and you can change it. Check the rates with your accountant.',
      'Nothing is submitted to tax authorities or other public bodies.',
      'Accrora does not connect to your bank accounts; payment records do not move money.',
      'Exchange rates are not fetched automatically; you enter the rate on foreign-currency documents.',
      'There is no desktop or mobile app yet; Accrora runs in the browser.',
    ],
    ctaText: 'Try Accrora with your own business.',
  },
  about: {
    title: 'About',
    description: 'Accrora is online bookkeeping for small businesses and accountants, built by CiciByte Technology, Inc.',
    updated: '2026-11-29',
    intro: [
      `Accrora is an online bookkeeping application built by ${c.name}. Our goal is to help small businesses and the accountants who work with them keep their day-to-day books accurate, traceable and easy to understand.`,
    ],
    sections: [
      {
        id: 'approach',
        heading: 'Our approach',
        body: [
          'We enforce accounting rules not only in the interface but also in the database: an unbalanced entry is never posted, a posted entry never changes, and nothing is recorded in a locked period. Every rule has automated tests.',
          'We release features step by step, after they have been tested. This site describes only what works today.',
        ],
      },
      {
        id: 'data',
        heading: 'Your data',
        body: [
          'The application and its database run on a server we operate ourselves. Emails are sent from a mail server we operate, hosted on a virtual server rented from Hostinger. Your data is not sent to external AI services.',
          'See our privacy policy for details.',
        ],
      },
      {
        id: 'company',
        heading: 'Company',
        body: [{ list: [c.name, c.address, c.email, c.phone] }],
      },
    ],
  },
  contact: {
    title: 'Contact',
    description: 'Contact Accrora and CiciByte Technology, Inc.: email, phone and postal address.',
    intro: 'Write to us with questions, suggestions or requests about your personal data.',
    emailLabel: 'Email',
    phoneLabel: 'Phone',
    addressLabel: 'Postal address',
    companyLabel: 'Company',
    writeUs: 'Send an email',
    notes: [
      'If you write about your account, please use your account’s email address; never share your password or verification codes.',
      'Accrora does not give tax or legal advice; for such questions please consult your accountant or lawyer.',
    ],
  },
  accountDeletion: {
    title: 'Delete your Accrora account',
    description: 'How to ask for your Accrora account to be deleted.',
    updated: '2026-12-07',
    intro: [
      `To delete your account, open a request in the app or write to ${c.email}. We reply within 30 days. Posted accounting records are kept.`,
    ],
    sections: [
      {
        id: 'in-app',
        heading: 'Opening a request in the app',
        body: ['In the mobile app: More → Security → Send deletion request.'],
      },
    ],
  },
  privacy: {
    title: 'Privacy policy',
    description: 'Accrora privacy policy: which personal data we process, for what purposes and on which legal bases, how long we keep it, who we share it with and your rights (GDPR and KVKK).',
    updated: '2026-12-08',
    intro: [
      'This policy explains how your personal data is processed when you use the Accrora website and application. It covers the basic information required by the EU General Data Protection Regulation (GDPR, 2016/679) and the Turkish Personal Data Protection Law No. 6698 (KVKK).',
      'This is the first version. Where something is not defined yet (for example some retention periods) we say so plainly; we will update this page when it is.',
    ],
    sections: [
      {
        id: 'controller',
        heading: '1. Controller',
        body: [
          `The controller is ${c.name}, ${c.address}. Email: ${c.email}. Phone: ${c.phone}.`,
          'Your organization decides what accounting records it enters into Accrora (including customer and vendor details). We process those records to provide the service and only on your organization’s behalf.',
        ],
      },
      {
        id: 'data',
        heading: '2. Data we process',
        body: [
          {
            list: [
              'Account data: name, email address, a one-way hash of your password (the password itself is not stored), email verification status and, if two-factor authentication is on, the encrypted authenticator secret and backup codes.',
              'Organization and team data: organization display and legal name, company logo (if uploaded), currency, invoice details (address, tax number, email, phone), memberships, roles and invitations (the invited email address).',
              'Accounting data: chart of accounts, journal entries, income and expense documents, customer and vendor records, invoices, credit notes, receipts and payments, and the reports and PDFs generated from them.',
              'Uploaded files: receipt, invoice and document attachments (PDF and image files).',
              'Session and security data: sessions (IP address, browser information, start and last activity time), the audit log (who did what and when, IP address and browser information), rate limit counters (attempt counts per IP address and per account) and malware scan results.',
              'Server logs: technical details such as request time, method, status code, duration and connection address. Tokens in verification and password reset links are not logged.',
              'Email delivery records: which kind of email was sent when and the delivery result (with a hash of the recipient address for rate limits).',
              'Correspondence: emails you send us.',
            ],
          },
          'The website uses no advertising, analytics or tracking tools; pages load no fonts, scripts or images from other origins.',
        ],
      },
      {
        id: 'purposes',
        heading: '3. Purposes and legal bases',
        body: [
          {
            table: {
              head: ['Purpose', 'Data', 'Legal basis'],
              rows: [
                ['Creating your account, signing in and providing the service (ledger, invoices, reports, team)', 'Account, organization and accounting data, files', 'Performance of a contract (GDPR Art. 6(1)(b); KVKK Art. 5(2)(c))'],
                ['Verification, invitation and password reset emails', 'Email address, name', 'Performance of a contract (GDPR Art. 6(1)(b); KVKK Art. 5(2)(c))'],
                ['Security: preventing abuse and unauthorized access, rate limiting, malware scanning, audit log', 'IP address, browser information, session and audit records, uploaded files', 'Legitimate interests (GDPR Art. 6(1)(f); KVKK Art. 5(2)(f)) and performance of a contract'],
                ['Operating the service, troubleshooting and backups', 'Server logs, database backups', 'Legitimate interests (GDPR Art. 6(1)(f); KVKK Art. 5(2)(f))'],
                ['Answering your questions and requests', 'Correspondence', 'Legitimate interests; legal obligation for data subject requests (GDPR Art. 6(1)(c); KVKK Art. 5(2)(ç))'],
                ['Establishing, exercising or defending legal claims', 'Relevant records', 'Legitimate interests (GDPR Art. 6(1)(f)); KVKK Art. 5(2)(e)'],
              ],
            },
          },
          'We do not use your data for marketing, we do not sell it and we do not share it for advertising. Your data is not processed by external AI services.',
        ],
      },
      {
        id: 'retention',
        heading: '4. Retention',
        body: [
          'Periods in effect today:',
          {
            list: [
              'Session: expires after 7 days without use, and immediately when you sign out or end the session.',
              'Email verification links are valid for 24 hours, password reset links for 30 minutes, invitations for 7 days.',
              'The temporary cookie used during a two-factor sign-in is valid for 10 minutes.',
              'Server container logs rotate by size: at most 5 × 10 MB per service, after which the oldest is overwritten.',
              'Account, organization and accounting data is kept for as long as your account and organization exist. Posted accounting records are, by design, never changed or deleted; corrections are made with reversing entries.',
              "The file you upload for import is not stored; it is only read in memory while it is processed. The rows parsed for the preview are kept for at most 24 hours and are deleted when you apply the import or when the time runs out. Only the file name, the file's SHA-256 hash, row counts, and who ran the import and when are kept permanently; this record is needed to prevent duplicate uploads and to undo an import. As an exception, for bank statement imports the rows you apply (date, description, amount and, if present, balance and bank reference) are kept permanently as your company's accounting data.",
            ],
          },
          'Not defined yet: the audit log, rate limit counters, email delivery records and encrypted daily database backups are currently kept without an end date; their retention periods have not been set. There is no in-app way to delete an account or an organization yet; we take deletion requests by email and handle each one individually. We will update this section when the periods are set.',
        ],
      },
      {
        id: 'processors',
        heading: '5. Who we share data with',
        body: [
          {
            list: [
              'Hosting: The application, database and uploaded files are kept on a server we operate.',
              'Email: verification, invitation and password reset emails are sent from a mail server we operate. That server is hosted on a virtual server (KVM) rented from Hostinger; as hosting provider, Hostinger processes the recipient address and the email content on that server. The email is delivered to the recipient’s mail provider.',
              'Cloudflare, Inc. (US): traffic between your browser and our server passes through Cloudflare’s network and tunnel. Because the encrypted connection terminates at Cloudflare, Cloudflare processes requests and connection data such as your IP address in transit. We use Cloudflare only as a network proxy and tunnel.',
              'Malware scanning runs with ClamAV on our own server; files are not sent elsewhere.',
              'No external AI service is used; your data is not sent to such a service.',
              'Authorities, only where legally required and to the extent required.',
            ],
          },
          'Members of your organization see the organization’s data to the extent their roles allow.',
        ],
      },
      {
        id: 'google-sign-in',
        heading: 'Sign-in with Google',
        requires: 'google',
        body: [
          'If you use “Continue with Google”, Google authenticates you (Google Ireland Limited for users in the European Economic Area and Switzerland, Google LLC for everyone else). For this sign-in step Google is an independent controller and Google’s own privacy policy applies: https://policies.google.com/privacy. Our pages load no Google script; your browser goes to Google’s sign-in page and comes back.',
          {
            list: [
              'The only data we receive from Google: your name, your email address, whether Google has verified that email address, and your Google account ID (the “sub” identifier).',
              'We use them to create or find your account and to sign you in (legal basis: performance of a contract; GDPR Art. 6(1)(b), KVKK Art. 5(2)(c)). Only an email address verified by Google is accepted.',
              'Your profile picture is not stored. Google access, refresh and ID tokens are not stored.',
              'We ask Google only for the basic sign-in permissions (openid, email, profile); we have no access to Gmail, Drive, contacts or any other Google data, and no offline access is requested.',
              'Your Google account ID is kept with your account for as long as the account exists, so that we recognise you at the next sign-in.',
              'During the sign-in a short-lived, strictly necessary cookie (state) links Google’s answer to your browser; see the cookie notice.',
            ],
          },
        ],
      },
      {
        id: 'support',
        heading: 'Support requests and feedback',
        body: [
          'From the “Support & feedback” section of the app you can send us bugs, warnings, corrections, requests, suggestions or questions.',
          {
            list: [
              'What is stored: the type, title and description of the request, the messages of the conversation, files you attach (scanned for malware), status changes and their times. Only the path of the page you were on, the app version, the language and your browser are added automatically; if you open the request from an organization page and you are a member of that organization, the organization’s identifier is stored too. Your ledger records, amounts and document contents are never added automatically; only what you write or attach is visible.',
              'Why: to answer your request, fix bugs and improve the product (legal basis: performance of the contract and legitimate interest; GDPR Art. 6(1)(b) and 6(1)(f), KVKK Art. 5/2-c and 5/2-f).',
              'Who sees it: you and the Accrora support team, that is the platform administrators (administrator accounts signed in with two-step verification). Internal notes the support team writes among themselves are not shown to you. Other members of the organization a request is linked to do not see your request. Every view and action of the support team is written to an audit log.',
              'Notifications: you get an email when there is a reply or a status change; the support team gets an email for new requests and replies. The email does not contain the content of the request, only a link to the request in the app.',
              'Retention: a retention period has not been defined yet. Requests, messages and attachments are currently not deleted and are kept indefinitely; there is no way to delete a request in the app. You can send a deletion request by email. We will update this section when a period is set.',
            ],
          },
        ],
      },
      {
        id: 'directory',
        heading: 'Accountant and advisor directory',
        body: [
          'If you are an accountant or financial advisor, you can publish your own profile in the directory. The profile appears only by your choice: saving does not publish it, and no one can see it until you select "Publish".',
          {
            list: [
              'What is stored: the type (accountant or financial advisor), display name, country, city/province, languages, an optional title and the contact details you enter (email, phone, website), the publication status and its times. Your account identifier is never shown in the listing.',
              'Who sees it: a published profile, including its contact details, is public; visitors who are not signed in can see it and may copy these details. Only you can see an unpublished profile.',
              'Why: so that people looking for bookkeeping services can find you (legal basis: your consent; GDPR Art. 6(1)(a), KVKK Art. 5/1). We do not verify this information; every entry says "Information not verified". Accrora is not an intermediary and takes no fee or commission.',
              'Withdrawing consent: "Unpublish" removes the profile from the listing immediately. The details stay in your account and you can publish again. You can delete your profile in the app. We may unpublish wrong or misleading profiles and prevent them from being published again.',
              'Report: visitors can report wrong information through the "Report" link as a support request; such requests follow the rules in "Support requests and feedback".',
            ],
          },
        ],
      },
      {
        id: 'transfers',
        heading: '6. International transfers',
        body: [
          `The controller, ${c.name}, is established in the United States, traffic passes through Cloudflare’s international network, and the mail server is hosted on a Hostinger server that may be located abroad. Your personal data may therefore be transferred outside Türkiye and the European Economic Area. These transfers are necessary to provide the service; we are working to put safeguards in place that meet GDPR Art. 44 et seq. and KVKK Art. 9. Write to us if you have questions.`,
        ],
      },
      {
        id: 'security',
        heading: '7. Security',
        body: [
          'Organizations are isolated from each other both in the application and in the database (row-level security). Connections are encrypted, passwords are stored as one-way hashes and session cookies can only be read by the server. Uploaded files are scanned for malware and stored outside the web root. Database backups are encrypted. No system is perfect; if a breach occurs we will notify as the law requires.',
        ],
      },
      {
        id: 'rights',
        heading: '8. Your rights and how to exercise them',
        body: [
          'Under GDPR Art. 15–22 and KVKK Art. 11 you have the right to learn whether your data is processed, to access it and receive a copy, to have inaccurate or incomplete data corrected, to have it erased or its processing restricted where the conditions are met, to object to processing based on legitimate interests, to data portability, to learn which third parties it was transferred to, and to claim compensation for damage.',
          `Send your request from your account’s email address to ${c.email}. We may ask for additional information to verify your identity. We answer within 30 days at the latest.`,
          'Because accounting records are kept on your organization’s behalf, we may need to handle some requests about those records together with your organization. Posted accounting records are not deleted by design; we assess requests about personal data in those records individually.',
          'If you are not satisfied with our answer, you can complain to the data protection authority where you live or, in Türkiye, to the Personal Data Protection Board (KVKK Kurulu).',
        ],
      },
      {
        id: 'cookies',
        heading: '9. Cookies',
        body: [
          'We use only the cookies sign-in needs: the session cookie and a temporary cookie during two-factor sign-in. They are strictly necessary for the service to work, so no cookie consent is requested. There are no analytics, advertising or third-party cookies. See the cookie notice for details.',
        ],
      },
      {
        id: 'children',
        heading: '10. Children',
        body: ['Accrora is designed for businesses and is not directed at anyone under 18.'],
      },
      {
        id: 'changes',
        heading: '11. Changes',
        body: ['When we change this policy we update the date above; we also tell you about significant changes at your account’s email address.'],
      },
    ],
  },
  terms: {
    title: 'Terms of use',
    description: 'Accrora terms of use: the service, responsibilities, acceptable use, account termination and contact.',
    updated: '2026-12-07',
    intro: [
      `These terms govern your use of the Accrora service provided by ${c.name} (“we”, “us”). By creating an account or using the service you accept these terms. If you use it on behalf of an organization, you confirm that you are authorized to accept them for that organization.`,
    ],
    sections: [
      {
        id: 'service',
        heading: '1. The service',
        body: [
          'Accrora is an online bookkeeping application offering a ledger, chart of accounts, journal, income and expense records, invoices, payment records, reports and team management. Its features may change over time; we may add, change or remove features.',
        ],
      },
      {
        id: 'account',
        heading: '2. Your account',
        body: [
          'You must give accurate information when you sign up and verify your email address. You are responsible for keeping your password and two-factor devices secure; tell us immediately if you notice unauthorized use. You decide whom to invite to your organization and which role they get.',
        ],
      },
      {
        id: 'as-is',
        heading: '3. Provided “as is”',
        body: [
          'We build and test the service carefully, but it is provided “as is” and “as available”. We do not guarantee that it will be uninterrupted or without errors, or fit for a particular purpose. The service may be temporarily unavailable because of maintenance, updates or unexpected failures.',
          'To the fullest extent permitted by applicable law, we are not liable for indirect damages, lost profits or lost data. This does not limit liability that cannot be limited by law (for example for intent or gross negligence).',
        ],
      },
      {
        id: 'responsibility',
        heading: '4. You are responsible for your accounting data',
        body: [
          'You are responsible for the accuracy and completeness of the records you enter and for meeting your own statutory bookkeeping, invoicing and record-keeping obligations. Reports and PDFs produced by Accrora are based on the data you enter.',
          'We recommend that you regularly keep your own copies of important data using the reports and CSV export.',
        ],
      },
      {
        id: 'no-advice',
        heading: '5. No tax or legal advice',
        body: [
          'Accrora does not give tax, accounting or legal advice. You define the tax rates; pick one and the tax is calculated and shown, and you can change it. Check the rates with your accountant. Accrora does not submit anything to tax authorities or other public bodies and does not move money. Consult your accountant or lawyer about your obligations.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '6. Acceptable use',
        body: [
          'When using the service you agree not to:',
          {
            list: [
              'use it for unlawful purposes or in a way that infringes the rights of others,',
              'upload malware or harmful content,',
              'try to access other users’ or organizations’ data without permission or to get around security measures,',
              'send automated requests that overload the service or try to get around rate limits,',
              'open an account under a false identity or hand your account over to someone else.',
            ],
          },
          'If you find a security vulnerability, please tell us before using it.',
        ],
      },
      {
        id: 'termination',
        heading: '7. Suspension and termination',
        body: [
          'To close your account, email us. We may suspend or close your account if you breach these terms, harm the service or other users, or where the law requires it; where possible we will tell you in advance.',
          'Before an account is closed we give you reasonable time to export your data. How long data is kept after closure is explained in the privacy policy.',
        ],
      },
      {
        id: 'ip',
        heading: '8. Rights',
        body: [
          'The data you enter belongs to you or your organization. We process it only to provide the service. The rights in the Accrora software, name and design belong to us.',
        ],
      },
      {
        id: 'changes',
        heading: '9. Changes',
        body: [
          'We may change these terms. We will tell you about significant changes at your account’s email address before they take effect. Continuing to use the service after a change means you accept the new terms.',
        ],
      },
      {
        id: 'law',
        heading: '10. Governing law',
        body: [
          'These terms do not limit the mandatory rights you have as a consumer under the law of the country where you live. We will first try to resolve any dispute amicably after you write to us.',
        ],
      },
      {
        id: 'contact',
        heading: '11. Contact',
        body: [`${c.name}, ${c.address}. Email: ${c.email}. Phone: ${c.phone}.`],
      },
    ],
  },
  cookies: {
    title: 'Cookie notice',
    description: 'Accrora uses only cookies that are strictly necessary for signing in; there are no analytics, advertising or third-party cookies.',
    updated: '2026-12-07',
    intro: [
      'Accrora uses only the cookies that are strictly necessary for you to sign in. The marketing pages set no cookies. We use no analytics, advertising or third-party cookies.',
    ],
    sections: [
      {
        id: 'list',
        heading: 'Cookies we use',
        body: [
          'On a secure connection the cookie names start with the prefix “__Host-accrora.”. All of them can be read only by the server (HttpOnly), are sent only to this domain and, with SameSite=Lax, are not attached to requests coming from other sites.',
        ],
      },
      {
        id: 'consent',
        heading: 'Why we do not ask for consent',
        body: [
          'These cookies are strictly necessary to provide the service you asked for (signing in, staying signed in and accepting an invitation). Strictly necessary cookies do not require consent, so we do not show a cookie banner. You can block cookies in your browser, but then you cannot sign in.',
          'If we ever add a cookie that is not strictly necessary, we will ask for your consent first and update this notice.',
        ],
      },
    ],
    tableHead: ['Name', 'Purpose', 'Duration'],
    cookieTable: [
      { name: 'session_token', purpose: 'Remembers that you are signed in (session).', duration: '7 days; renewed while you use it, removed when you sign out' },
      { name: 'two_factor', purpose: 'If two-factor authentication is on, remembers the first step of sign-in until the second step is completed.', duration: '10 minutes' },
      { name: 'state', requires: 'google', purpose: 'Only during sign-in with Google: links Google’s answer to this browser, so that a sign-in started elsewhere cannot be completed here (CSRF protection).', duration: '5 minutes; deleted when you come back from Google' },
      { name: 'accrora_invite', purpose: 'Only while you accept an invitation: remembers your invitation, encrypted, while you sign up, verify your email or sign in with Google, so you do not have to open the invitation link again. Scripts in the browser cannot read it, and it is sent to the server only for invitation requests.', duration: 'At most 1 hour; deleted when the invitation is accepted, when it is no longer valid, or when you sign in with a different account' },
    ],
  },
};
