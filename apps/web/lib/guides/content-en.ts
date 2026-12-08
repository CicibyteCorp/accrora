// Guide texts, English (K141–K146). Only features that work in the code and the interface today; {{key}} is the on-screen
// label. No legal, tax or pricing claims. Turkish in content-tr.ts, with the same sections and step counts.
import type { GuideContent } from './types.ts';

export const guidesEn: GuideContent = {
  'getting-started': {
    title: 'Getting started',
    summary: 'Create an account, confirm your email address and set up your first organization with its country, currency and time zone.',
    sections: [
      {
        heading: 'Create an account',
        steps: [
          'Open {{nav.signUp}} from the site menu.',
          'Fill in {{auth.name}}, {{auth.email}} and {{auth.password}}, then press {{auth.submitSignUp}}. The password needs at least 12 characters.',
          'Open the link in the email you receive, enter the password you chose at sign-up and press {{auth.verify.submit}}. The link alone does not confirm the address.',
          'Then use {{nav.signIn}}. If a Google sign-in button is shown, you can use it as well.',
        ],
        note: 'If the email does not arrive within a few minutes, check your spam folder.',
      },
      {
        heading: 'Set up your first organization',
        steps: [
          'After signing in, press {{org.new.button}} on the {{nav.organizations}} page; in the window that opens, enter the company name, country, address and time zone.',
          'Enter a {{org.create.displayName}} and, if you like, a {{org.create.legalName}}.',
          'Choose a {{org.region.country}}. The {{org.create.baseCurrency}} and {{org.region.timezone}} are suggested from the country; you can change them.',
          'Choose the {{org.region.language}} and press {{org.create.submit}}.',
        ],
        note: 'The base currency cannot change after the first entry or document. Country, time zone and language can be changed later in the {{org.settings.title}} card on the {{ledger.nav.settings}} page.',
      },
    ],
  },
  'chart-of-accounts': {
    title: 'Chart of accounts',
    summary: 'Start your chart of accounts from a template, add your own accounts, archive accounts you no longer use and view an account ledger.',
    sections: [
      {
        heading: 'Start from a template',
        steps: [
          'Open {{ledger.nav.accounts}} from the organization side menu.',
          'Review the suggested accounts under {{ledger.template.title}}.',
          'Tick {{ledger.template.confirm}} and press {{ledger.template.apply}}.',
        ],
      },
      {
        heading: 'Add and archive accounts',
        steps: [
          'Fill in {{ledger.account.code}}, {{ledger.account.name}}, {{ledger.account.type}} and {{ledger.account.subtype}}; choose the {{ledger.account.normalBalance}} if needed.',
          'Press {{ledger.account.create}}.',
          'Archive an account you no longer use with {{ledger.account.archive}}; bring it back with {{ledger.account.unarchive}}. An account with activity is not deleted.',
          'Click an account name to open its {{ledger.account.statement}}: movements and balance.',
        ],
      },
    ],
  },
  'journal-approval': {
    title: 'Journal and four-eyes approval',
    summary: 'Record balanced journal entries and, if you want, require a second person to approve before posting.',
    sections: [
      {
        heading: 'Record an entry',
        steps: [
          'On the {{ledger.nav.journal}} page, press {{ledger.journal.new}}.',
          'Enter the {{ledger.journal.date}} and {{ledger.journal.description}}; on each line choose an {{ledger.entry.account}} and enter either a {{ledger.entry.debit}} or a {{ledger.entry.credit}}.',
          'Add lines with {{ledger.entry.addLine}} if needed. When debits equal credits the form shows {{ledger.entry.balanced}}.',
          'Save it as a draft with {{ledger.entry.saveDraft}}. A draft can be edited or removed with {{ledger.entry.delete}}.',
          'On the entry page, press {{ledger.entry.post}}. A posted entry cannot change; correct it with {{ledger.entry.reverse}}, which records a reversing entry.',
        ],
      },
      {
        heading: 'Four-eyes approval',
        steps: [
          'An owner or admin ticks {{ledger.settings.requireApproval}} on the {{ledger.nav.settings}} page and presses {{ledger.settings.save}}.',
          'From then on, the author uses {{ledger.entry.submit}} on the draft; the entry is now pending approval.',
          'An owner or admin other than the author opens the entry and chooses {{ledger.entry.approve}} or {{ledger.entry.reject}}. Nobody can approve their own entry.',
          'The approved entry is posted with {{ledger.entry.post}}.',
        ],
      },
    ],
  },
  'period-lock': {
    title: 'Period lock',
    summary: 'Lock a closed period: nothing can be posted on or before the lock date.',
    sections: [
      {
        heading: 'Lock a period',
        steps: [
          'An owner or admin opens the {{ledger.nav.settings}} page.',
          'They enter the date in {{ledger.settings.lockDate}} and press {{ledger.settings.save}}.',
          'Without a lock, the page shows {{ledger.settings.notLocked}}.',
        ],
      },
      {
        heading: 'Move the lock back',
        steps: [
          'Moving the lock date earlier requires the {{ledger.settings.reopenReason}} field.',
          'The reason and the change are written to the audit log, which you can follow on the overview page.',
        ],
      },
    ],
  },
  contacts: {
    title: 'Customers and vendors',
    summary: 'Add the customers and vendors you will use on invoices and on income and expense documents.',
    sections: [
      {
        heading: 'Add a contact',
        steps: [
          'Open {{ledger.nav.contacts}} from the side menu.',
          'Enter a {{contact.name}} and, if you like, an {{contact.email}}.',
          'Choose customer, vendor or both as the {{contact.kind}} and press {{contact.create}}.',
        ],
        note: 'To bring many contacts from a CSV file, see the "Import" guide.',
      },
    ],
  },
  'income-expenses': {
    title: 'Income, expenses and receipts',
    summary: 'Record expenses and cash income without an invoice, attach the receipt, and void a wrong document with a reversal.',
    sections: [
      {
        heading: 'Record a document',
        steps: [
          'On the {{ledger.nav.documents}} page, press {{doc.newExpense}} or {{doc.newIncome}}.',
          'Enter the {{doc.date}}, {{doc.amount}}, {{doc.description}} and, if needed, a {{doc.reference}} and {{doc.contact}}.',
          'For an expense choose the {{doc.category.expense}} and {{doc.payment.expense}}; for income the {{doc.category.income}} and {{doc.payment.income}}.',
          'Keep it as a draft with {{doc.save}} or post it right away with {{doc.savePost}}.',
        ],
        note: 'If another document has the same amount and contact, the screen shows a possible duplicate warning; nothing is blocked.',
      },
      {
        heading: 'Attach a receipt and void',
        steps: [
          'In the {{doc.attachments}} section of the document, choose the file and press {{doc.attachments.upload}}. PDF, PNG, JPEG and WebP are accepted, up to 10 MB per file.',
          'See the journal entry of the document with {{doc.journal}}.',
          'Void a wrong document by choosing a {{doc.voidDate}} and pressing {{doc.void}}. The document is not deleted; a reversing entry is recorded.',
        ],
      },
    ],
  },
  'invoices-payments': {
    title: 'Invoices, credit notes and payments',
    summary: 'Issue sales invoices, download the PDF, record receipts, and work with credit notes and supplier bills.',
    sections: [
      {
        heading: 'Sales invoice',
        steps: [
          'On the {{ledger.nav.invoices}} page, press {{inv.new.sales}}.',
          'Choose the {{inv.customer}}, the {{inv.issueDate}} and, if you like, a {{inv.dueDate}}. On each line enter a description, account, {{inv.line.quantity}} and amount; if tax applies, add it as a separate line with {{inv.line.addTax}}.',
          'Save a draft with {{inv.save}}, then press {{inv.issue}} on the invoice page. The number is assigned when the invoice is issued.',
          'Download the PDF of the invoice with {{inv.pdf}}.',
        ],
        note: 'You define the tax rates; pick one and the tax is calculated and shown, and you can change it. Check the rates with your accountant.',
      },
      {
        heading: 'Receipts, payments and credit notes',
        steps: [
          'In the {{inv.payments}} section of an issued invoice, enter the {{inv.payment.date}}, {{inv.payment.amount}} and {{inv.payment.account}} and press {{inv.payment.receipt}}. This only records it; no money is moved.',
          'For a refund or discount use {{inv.creditNote.create}} on the invoice page; the credit note draft is linked to that invoice.',
          'Void a wrong invoice by choosing a {{inv.voidDate}} and pressing {{inv.void}}.',
        ],
      },
      {
        heading: 'Supplier bill',
        steps: [
          'On the {{ledger.nav.bills}} page, press {{inv.new.bill}}; enter the {{inv.vendor}} and the {{inv.supplierReference}}.',
          'Save the draft and press {{inv.record}}; record the payment with {{inv.payment.payment}}.',
          'See open receivables and payables on the {{ledger.nav.aging}} page.',
        ],
        note: 'If approval is required in the ledger settings, invoices also go through approval before posting.',
      },
    ],
  },
  'reports-csv': {
    title: 'Reports and CSV',
    summary: 'View the trial balance, income statement, balance sheet, general ledger and aging reports, and download them as CSV.',
    sections: [
      {
        heading: 'Run a report',
        steps: [
          'On the {{ledger.nav.reports}} page, choose {{report.trialBalance}}, {{report.incomeStatement}}, {{report.balanceSheet}} or {{report.generalLedger}}.',
          'Enter the date ({{report.asOf}}, or {{report.from}} and {{report.to}}); the report follows the chosen dates.',
          'Download the same report as a CSV file with {{report.csv}}.',
        ],
      },
      {
        heading: 'Aging',
        steps: [
          'On the {{ledger.nav.aging}} page, choose {{aging.receivable}} or {{aging.payable}} and enter the {{aging.asOf}} date.',
          'Open items are listed by due-date bucket; download them with {{aging.csv}}.',
        ],
      },
    ],
  },
  'data-export': {
    title: 'Data export',
    summary: "Download all of the organization's accounting data as one ZIP file.",
    sections: [
      {
        heading: 'Download the ZIP',
        steps: [
          'The organization owner opens the {{export.title}} card on the {{ledger.nav.settings}} page.',
          'They check the estimated number of records and attachments and press {{export.button}}; keep the page open until the download finishes.',
          'The ZIP file contains CSV files, a full JSON copy, the attachments and a manifest.',
        ],
      },
      {
        heading: 'Accountant access',
        steps: [
          'An accountant can export only with the owner\'s permission. The owner turns it on or off under {{export.permissions.title}} in the same card.',
          'Every request, download and permission change is written to the audit log.',
        ],
      },
    ],
  },
  import: {
    title: 'Import (CSV)',
    summary: 'Bring your chart of accounts or your customers and vendors from another system with a CSV file; preview first, then apply in one step.',
    sections: [
      {
        heading: 'Upload and match columns',
        steps: [
          'An owner or admin presses {{import.settings.link}} on the {{ledger.nav.settings}} page.',
          'Under {{import.kind.label}} choose the chart of accounts or contacts; put the file in {{import.file.label}} and press {{import.upload.button}}. Only CSV is accepted (not .xlsx).',
          'In {{import.step.mapping}}, choose the column of your file for each field; suggestions come from the headers.',
        ],
      },
      {
        heading: 'Preview, apply and undo',
        steps: [
          'Press {{import.preview.button}}. Rows with errors are listed with their row number and reason; records that already exist are skipped and not changed.',
          'If there are no errors, import everything in one step with {{import.apply.button}}: if a single row fails, nothing is imported.',
          'If needed, undo it from {{import.history.title}} with {{import.undo.button}}. Matched or locked bank statement lines cannot be undone. Accounts with activity are archived instead of deleted; contacts are archived.',
        ],
        note: 'The same file cannot be imported twice unless the import was undone. Opening balances and past invoices cannot be imported yet.',
      },
    ],
  },
  'team-roles': {
    title: 'Team, roles and invitations',
    summary: 'Invite a teammate by email and choose their role.',
    sections: [
      {
        heading: 'Send an invitation',
        steps: [
          'See the {{org.members.title}} list on the organization {{app.nav.team}} page; invitations are sent only from this page.',
          'Under {{org.invite.title}}, enter the {{org.invite.email}}, choose a {{org.invite.role}} and press {{org.invite.submit}}.',
          'In {{org.invitations.title}}, send an invitation again with {{org.invitations.resend}} or withdraw it with {{org.invitations.revoke}}.',
          'The invited person signs in with the invited email address and presses {{invite.accept.submit}} from the link in the email.',
        ],
      },
      {
        heading: 'Roles',
        steps: [
          'Owner and Admin manage the team, invitations and ledger settings, and approve pending entries.',
          'Accountant records entries, documents and invoices.',
          'Member and Viewer see entries and reports but do not record them.',
        ],
        note: 'Data export is open only to the owner; an accountant can export with the owner\'s permission.',
      },
    ],
  },
  'security-2fa': {
    title: 'Two-factor authentication and security',
    summary: 'Add a second step to your sign-in, sign out other sessions and change your password.',
    sections: [
      {
        heading: 'Turn on two-factor authentication',
        steps: [
          'Open {{nav.security}} from the top menu.',
          'Under {{security.tfa.title}}, enter your {{security.currentPassword}} and press {{security.tfa.enable}}.',
          'Scan the code on screen with your authenticator app, type the app\'s code in {{security.tfa.code}} and press {{security.tfa.confirm}}.',
          'Keep the backup codes shown in a safe place; each can be used once.',
          'From then on, {{auth.mfa.title}} follows your password when you sign in.',
        ],
      },
      {
        heading: 'Sessions and password',
        steps: [
          'See your open sessions under {{security.sessions.title}}; end them one by one with {{security.sessions.revoke}} or all at once with {{security.sessions.revokeOthers}}.',
          'Under {{security.password.title}}, enter your current and new password and press {{security.password.submit}}; your other sessions are signed out.',
          'If you forgot your password, use {{auth.forgot.link}} on the sign-in page.',
        ],
      },
    ],
  },
  'support-tickets': {
    title: 'Support requests',
    summary: 'Send a bug, warning, correction, request, suggestion or question and talk with the support team.',
    sections: [
      {
        heading: 'Open a request',
        steps: [
          'Use the {{support.link}} link in the top bar or the {{support.section}} section of the side menu.',
          'Enter the {{support.field.type}}, {{support.field.title}} and {{support.field.description}}; add {{support.field.attachments}} if you like (PDF, PNG, JPEG or WebP).',
          'Press {{support.new.submit}}. Only the path of the page you were on, the app version, the language and the browser name are added.',
        ],
      },
      {
        heading: 'Conversation',
        steps: [
          'See your requests on the {{support.list.title}} page. When there is a new reply, a number appears on the link in the top bar.',
          'Open the request, write in {{support.reply.label}} and press {{support.reply.submit}}.',
          'A closed request takes no replies; you can open a new one.',
        ],
        note: 'If you find a guide wrong or incomplete, the "Report it" link at the bottom of the guide opens a correction request with the guide\'s name.',
      },
    ],
  },
};
