# CiciByte Financial SaaS — Product & Engineering Blueprint

**Document type:** Product Requirements + Architecture Blueprint + Claude Code Execution Brief  
**Owner:** CiciByte Technology, Inc.  
**Status:** Initial product definition / living document  
**Version:** 1.0  
**Product codename:** CiciByte Ledger (working name; branding and final product name TBD)

---

## 0. Executive vision

Build a cloud-based, multi-tenant financial operations and accounting SaaS that serves businesses—not merely CiciByte internally. The product should let organizations securely manage bookkeeping, accounts, income and expenses, invoices, bills, customers, vendors, financial reports, documents, and collaboration from a responsive web application that works on desktop, tablet, and mobile.

The long-term ambition is to become a modern, accessible financial workspace for small businesses, startups, independent professionals, and finance teams. The product should compete on clarity, workflow quality, automation, transparent pricing, extensibility, and excellent user experience—not by attempting to clone every feature of incumbent accounting suites at launch.

**Product principles**
- Correctness before convenience: accounting entries must balance; auditability is mandatory.
- SaaS from day one: tenant isolation, tenant lifecycle, plans, billing, quotas, and support operations are foundational.
- Mobile-first responsive design: critical workflows must work well on a phone browser; consider PWA installability.
- Simple UI, serious accounting engine: hide complexity without compromising financial integrity.
- Human approval for consequential actions: AI may suggest and explain, but must not silently post, delete, reconcile, file, pay, or transfer.
- Secure by default: least privilege, secure secrets, encrypted transport, safe storage, tested tenant boundaries.
- Extensible architecture: jurisdictional rules, integrations, imports, exports, and feature modules should not require rewriting the ledger.
- Honest compliance positioning: do not advertise tax filing, certification, regulatory compliance, or bank integrations until implemented, tested, and independently reviewed.

## 1. Target users and personas

### Initial target segments
1. **Solo founders and freelancers:** low overhead, simple categorization, cash visibility, invoices, receipts, and tax-time exports.
2. **Small businesses:** multiple users, approval workflows, payables/receivables, reporting, and reconciliations.
3. **Startups:** multi-currency, cloud/API expense tracking, recurring subscriptions, investor-friendly reporting, and cash runway visibility.
4. **Bookkeepers / accountants:** client access, review tools, adjustments, audit trail, period locks, and exportable records.

### Personas
- Owner/admin: configures organization, invites users, connects integrations, sees financial overview.
- Bookkeeper: records and categorizes transactions, reconciles accounts, prepares reports.
- Approver: reviews bills, expenses, journal entries, and changes according to policy.
- Accountant/advisor: read/review access across assigned client organizations, with explicit client consent.
- SaaS platform operator: manages plans, service health, support access, and tenant lifecycle; cannot casually access customer financial data.

## 2. Product scope and staged delivery

### MVP (release gate: dependable bookkeeping, not tax filing)
- Multi-tenant organizations and tenant isolation.
- Auth, organization creation, onboarding, invitations, role-based access.
- Chart of accounts, account types, account codes, account archival rules.
- Double-entry general ledger with balanced journal entries.
- Manual journal entries with review/approval option.
- Money-in / money-out transaction capture; expense and income records.
- Vendors, customers, and basic contact records.
- Receipt/document attachment and metadata.
- Transaction categorization and rules (suggestions; user confirmation).
- Basic invoices and customer payments (no payment processing initially).
- Basic bills and vendor payment tracking (no bank payment execution).
- Financial reports: P&L, balance sheet, trial balance, general ledger, account activity; cash-flow report only after method and data support are validated.
- CSV import for bank transactions with mapping, preview, duplicate detection, and safe import.
- Bank reconciliation workflow (manual/imported statement matching; no live bank feeds initially).
- Multi-currency transaction support with stored exchange rates and realized/unrealized FX design; MVP scope must be clearly limited and reviewed.
- Periods, close checklist, audit log, backup/restore operations.
- SaaS subscription plan integration, trial, billing status, limits, self-serve cancellation, billing portal, and admin tenant controls.
- Responsive UI, mobile-friendly flows, PWA groundwork.
- Operational monitoring, error reporting, basic support tooling, and privacy/security controls.

### Post-MVP / phased roadmap
**Phase 1.1:** recurring invoices/expenses, configurable approval flows, richer analytics, accountant portal, saved reports, custom tags/projects/classes, improved exports.  
**Phase 1.2:** supported bank feed provider integration (evaluate providers by region, availability, pricing, data scope, and terms), automated receipt extraction, accounting suggestions, recurring reconciliation helpers.  
**Phase 2:** additional jurisdiction packs, tax configuration and tax reports (only after jurisdiction-specific expert validation), inventory/basic fixed assets, payroll integrations (do not build payroll calculations initially), API and webhooks, partner ecosystem.  
**Phase 3:** advanced consolidation, budgeting/forecasting, cash runway, scenario planning, AI-assisted insights, larger-company controls, additional locales.

### Explicit MVP exclusions
- Tax return filing or government submission.
- Payroll calculations, payroll tax filings, or employment compliance.
- Payment initiation, money movement, custody, or wallet functionality.
- Automatic bank connection unless a reviewed provider integration is deliberately added later.
- Cryptocurrency accounting unless separately scoped.
- Complex inventory valuation/manufacturing.
- Claiming GAAP/IFRS, local tax, SOC 2, ISO 27001, PCI, or other certification/compliance without a documented assessment and evidence.

## 3. SaaS platform requirements

### Multi-tenancy
- Every tenant-owned record must include `tenant_id` and be scoped server-side.
- Tenant isolation must be enforced in the application data-access layer and, where feasible, at database policy level.
- Never trust client-supplied tenant IDs without verifying membership and permissions.
- Cross-tenant access tests must cover all major endpoints and background jobs.
- Platform admin access to tenant content should be exceptional, logged, purpose-bound, and ideally time-limited; support access should use consent/approval and auditing.
- Include tenant lifecycle: create, trial, active, grace period, suspended, cancelled, deletion-requested, deleted/anonymized according to retention policy.

### Subscription and plans
- Support configurable plans (names and prices must be data/config, not hard-coded throughout app).
- Plan entitlements: user seats, organizations, transactions, file storage, report features, integrations, API access, support tier.
- Billing lifecycle: trial, active, past due, grace period, cancelled, unpaid, refunded/adjusted.
- Use payment-provider webhooks as source of billing-state updates; verify signatures and idempotency.
- Do not block a tenant from exporting its data because of subscription status. Define a fair read/export access policy for delinquent/cancelled accounts.
- Billing settings, invoices, payment history, cancellation and plan change UX.

### Tenant setup / onboarding
1. Account registration and email verification.
2. Create organization; legal/business name and display name.
3. Select country, base currency, locale, timezone, fiscal year settings (with warning that settings should be confirmed).
4. Select business type and onboarding profile (simple / startup / service business / accountant-managed; presets only configure suggested accounts).
5. Review suggested chart of accounts; user confirms before activation.
6. Add opening balances only with explicit date and balancing validation.
7. Invite team members and set roles.
8. Import bank transactions or add first transactions.
9. Add customers/vendors, optionally skip.
10. Show checklist and progress, with ability to resume.

## 4. Accounting engine (core integrity requirements)

### Ledger model
- Implement a proper double-entry ledger. Posted journal entries must contain at least two lines and sum to zero in base currency within configured precision.
- Use decimal arithmetic (never floating-point) for money, amounts, rates, and calculations.
- Store currency code, currency precision, transaction currency, base currency, exchange rate, and base-currency equivalent where relevant.
- Journal entry lifecycle: draft → reviewed/approved (optional policy) → posted. Posted entries are immutable. Corrections are made using reversals/adjustments, not destructive edits.
- Enforce posting validations in backend services and database transaction boundaries.
- Every posting should be atomic: either all lines and related records are posted or none.
- Use period locking and controlled reopening with audit events.
- Preserve source-document linkage (invoice, expense, bill, imported bank item) and traceable reference IDs.
- Define account type/subtype, normal balance, control-account behavior, and report mapping.
- Do not allow deletion of accounts with posted history; allow archive/inactive status.
- Opening balances must be balanced and auditable.
- Implement idempotency keys for posting and import operations to prevent duplicate financial records.

### Initial account categories
Use flexible, tenant-configurable account codes and templates. The following is a suggested default, not a universal accounting or tax prescription.

**Assets**
- Cash and bank
- Accounts receivable
- Prepayments
- Fixed assets (with MVP limited tracking; depreciation workflow later)
- Other assets

**Liabilities**
- Accounts payable
- Credit cards payable
- Accrued expenses
- Taxes payable (configurable, not auto-calculated until validated)
- Loans payable
- Other liabilities

**Equity**
- Share capital / common stock (jurisdiction-specific labels)
- Additional paid-in capital / contributed capital (jurisdiction-specific)
- Retained earnings
- Current period earnings
- Owner equity templates for non-corporate entities, clearly separated by entity type

**Income**
- Sales/service revenue
- Subscription revenue
- Other income
- Contra-revenue/returns/discounts (where applicable)

**Expenses**
- Cost of sales (optional)
- Software and SaaS
- Cloud/hosting
- AI/API services
- Domain/infrastructure
- Marketing
- Professional/legal/accounting
- Bank/merchant fees
- Travel/office/admin
- Research/development
- Equipment (capitalization decision workflow, not blindly expensed)
- Other expenses

### Core accounting entities (conceptual; refine during design)
- Tenant/Organization
- User
- Membership
- Role/Permission
- Subscription/Plan/Entitlement
- AccountingSettings
- FiscalPeriod
- Currency/ExchangeRate
- Account
- JournalEntry
- JournalLine
- Transaction/DocumentSource
- Customer
- Vendor
- Invoice/InvoiceLine/Payment
- Bill/BillLine/Payment
- Expense/Receipt
- BankAccount (ledger representation; not bank credentials)
- ImportedStatement/BankTransaction/Match
- Attachment/DocumentMetadata
- ApprovalRequest/ApprovalDecision
- AuditEvent
- Notification
- ImportBatch
- IntegrationConnection (tokens encrypted, scoped, never logged)

## 5. Transaction workflows

### Expenses
- Capture date, vendor, description, amount, currency, payment account, category, tax fields (jurisdiction-configured), tags/project, receipt attachment, reference, status.
- Status: draft → submitted → approved (optional) → posted; rejected/void workflows must preserve audit trail.
- Duplicate detection based on tenant, source, amount, date, vendor, and imported external IDs; show potential matches, never silently discard.
- Support reimbursement workflow later; MVP can track employee-paid expenses as payable only if supported by properly designed accounting flow.

### Income and sales
- Record cash income or issue invoice; avoid double-counting invoice revenue and payment.
- Invoice states: draft, issued, partially paid, paid, overdue, void/credited (with history).
- PDF invoice generation with configurable legal details and sequential numbering per tenant (avoid race conditions).
- Credit notes/adjustments must link to original invoice and use reversing entries.
- Payments recorded, but no payment processing in MVP.

### Bills and accounts payable
- Vendor bill, due date, terms, line items, expense/asset accounts, attachments, status, payment tracking.
- No payment execution in MVP.

### Bank transactions / reconciliation
- CSV upload wizard: file selection, column mapping, date/currency/amount validation, preview, duplicate detection, import batch, rollback of unposted imports.
- Match statement rows to existing transactions; allow split matches, deposits, transfers, fees, and unmatched items with review.
- Reconciliation statement opening/closing balance, difference, completion checklist, and lock state.
- Reconciliation must not alter posted ledger entries silently.

## 6. Reports and analytics

MVP report set:
- Profit and Loss (income statement)
- Balance Sheet
- Trial Balance
- General Ledger
- Account Transactions / Activity
- Receivables aging (when invoices supported)
- Payables aging (when bills supported)
- Expense breakdown by category
- Cash and bank balance summary
- Basic cash runway estimate (clearly marked estimate; depends on user-provided assumptions)

Reports should support date range, comparison periods where valid, account filters, CSV export, and PDF print/export if feasible.
- Report values must come from the ledger/reporting service, not hand-coded totals from UI data.
- Provide report definitions and test cases for each report.
- Ensure balance sheet balances; investigate/report any inconsistency.
- Cash flow report must not be presented as authoritative until its calculation method and ledger data are validated.

## 7. AI capabilities (assistive, optional, permission-aware)

Design an AI layer that can eventually:
- Suggest expense category/vendor from receipt or transaction description.
- Extract receipt/invoice data (OCR) and prefill a draft.
- Explain report changes in plain language.
- Flag anomalies and duplicate candidates.
- Answer user questions about their own financial data using permission-checked queries.
- Help with onboarding and bookkeeping explanations.

Guardrails:
- AI outputs are proposals, not accounting facts.
- Never post, pay, reconcile, delete, close a period, or submit a tax form autonomously.
- All AI data access must respect tenant, user, and record-level permissions.
- Minimize sending financial data to model providers; document provider, data retention, and opt-out controls.
- Never use one tenant's records in another tenant's context.
- Label estimates and uncertain extraction fields; require user review.
- No prompt-injection from receipts, invoices, emails, bank descriptions, or imported files may override system policy or trigger tools.
- Keep AI actions auditable: model, prompt/template version, suggestions, user accept/reject, and resulting change where applicable; avoid storing unnecessary raw sensitive prompts.

## 8. UX / design direction

Build a calm, premium, modern finance interface. Avoid clutter and dense legacy accounting UI.
- Responsive layout with accessible navigation, collapsible sidebar on desktop and bottom/nav drawer on mobile as appropriate.
- Global organization switcher, date range, quick search, notifications, profile, help.
- Dashboard: cash/bank overview, income, expenses, profit/loss (when data supports), unpaid invoices, bills due, recent activity, onboarding checklist.
- Transaction list: searchable, sortable, filterable, bulk operations only for safe draft actions, clearly visible status.
- Forms: progressive disclosure, smart defaults, keyboard navigation, clear errors, no silent data loss.
- Accessible color contrast, focus states, keyboard operation, screen reader labels, and WCAG 2.2 AA target.
- Consistent responsive behavior for mobile; ensure core create/edit/review/report flows are usable on narrow screens.
- Use empty states that teach the user how to get started, but never fabricate demo financial data in a real tenant. Demo mode must be separate and clearly marked.
- Build a design system: spacing, typography, colors, component states, tokens, form controls, tables, modals, alerts, charts.
- Localization-ready: i18n from day one; initial UI languages can be English and Turkish, with dates, number formats, currencies, pluralization, and timezone support.

## 9. Security, privacy, and reliability

Implement and document:
- Secure authentication (email verification, password hashing with modern algorithm, MFA-ready; prefer MFA for privileged users).
- Session management, secure cookies, session revocation, CSRF protection as appropriate, rate limits, brute-force protections.
- RBAC and least privilege; role matrix and permission checks in server-side code.
- Tenant isolation test suite; never rely solely on UI filters.
- Encryption in transit; managed encryption at rest for database and object storage.
- Secrets stored in environment/secret manager; never committed to repository or exposed in logs.
- Upload validation: MIME sniffing, size limits, file type allowlist, malware scanning strategy, private storage, short-lived signed URLs, access checks.
- Audit logging for auth, permissions, financial posting/reversal, imports, reconciliation, period locks, settings, billing, support access.
- Privacy policy, terms, data-processing disclosures, retention/deletion/export policies drafted for review (not represented as legal advice or published without approval).
- Backups, restore tests, disaster recovery, RPO/RTO goals to be proposed and documented.
- Observability: structured logs, metrics, tracing, error monitoring, alerting; redact sensitive data.
- Dependency scanning, secure code review, migration checks, automated tests, deployment rollback.
- Security threat model and abuse-case review before public launch.

## 10. Suggested technical architecture

Do not choose tools solely because they are fashionable. Inspect the existing CiciByte infrastructure/repository if one is provided and propose a stack that fits it. If no existing constraints are found, present and justify a practical modern default before implementation.

Suggested default (subject to review):
- Frontend: TypeScript + Next.js (or another proven full-stack framework) + accessible component system + responsive/PWA.
- Backend: TypeScript server-side domain services, clear module boundaries; REST or typed RPC with versioned API strategy.
- Database: PostgreSQL; migrations checked into version control.
- Data access: typed ORM/query layer, but financial invariants enforced in domain services and DB constraints where possible.
- Queue/background jobs: reliable queue for imports, email, OCR, report generation, subscription events.
- Object storage: private bucket for attachments, receipts, exports, with signed access URLs.
- Authentication: proven auth provider/library, MFA-capable, tenant membership authorization.
- Payments/subscriptions: provider adapter architecture; choose provider after availability, pricing, legal, and geographic review.
- Email: transactional provider abstraction for verification, invitations, receipts, notifications.
- Monitoring: error tracking, logs, uptime/health checks, metrics.
- Deployment: containerized, environment separation, automated migrations and rollback strategy.

Avoid premature microservices. Prefer a modular monolith for MVP with clear domain boundaries, reliable transactions, and a path to service extraction only when scale justifies it.

## 11. Proposed module boundaries

1. Identity & Access
2. Organizations / Tenant Management
3. Subscription & Entitlements
4. Accounting Settings / Localization
5. Chart of Accounts
6. General Ledger / Journal Engine
7. Income / Sales / Invoices
8. Expenses / Receipts
9. Vendors / Customers
10. Bills / Payables
11. Bank Import / Reconciliation
12. Reports / Analytics
13. Documents / Storage
14. Notifications / Email
15. AI Assistance
16. Audit / Compliance Operations
17. Platform Admin / Support
18. API / Webhooks (later)

Every module should define ownership of data, service interfaces, permission requirements, events emitted, and tests.

## 12. Database and migration requirements

- Use a reviewed relational schema; do not generate an unreviewed schema solely from UI needs.
- Include tenant scope, timestamps, created/updated by, and soft-archive where suitable.
- Posted ledger entries are immutable; use reversal/adjustment records.
- Use database transactions for posting, invoice numbering, imports, reconciliation, and billing entitlement updates.
- Use migrations and seed scripts; no destructive migration without backup and review.
- Add indexes for tenant scope, date, status, account, vendor/customer, and reporting queries.
- Store decimal amounts as fixed precision numeric or integer minor units; carefully support currency precision and FX.
- Do not store card numbers, bank credentials, or unnecessary identity data.
- Store uploaded files outside public web root; metadata and access control in database.

## 13. Testing strategy and launch gates

### Unit tests
- Money arithmetic, rounding, currency precision.
- Journal balance validation, posting, reversal, period lock.
- Account type and normal balance behavior.
- Invoice lifecycle, payment allocation, credit notes.
- FX rate handling and conversion (if enabled).
- Subscription entitlements.

### Integration tests
- Tenant creation and onboarding.
- Permission enforcement.
- Expense/invoice/bill to ledger posting.
- CSV import validation, duplicate prevention, rollback.
- Bank matching/reconciliation.
- Billing webhook idempotency/signature checks.
- Document upload/access controls.

### Security tests
- Cross-tenant access attempts on every data class.
- Role escalation and insecure direct object reference.
- Upload abuse and signed URL leakage.
- Auth rate limits and session invalidation.
- Prompt injection in imported documents/AI workflows.

### E2E tests
- New user → verify → create organization → onboarding → add account → record expense → upload receipt → review ledger → view report → export data.
- Invite team member → role assignment → access boundaries.
- Mobile viewport test for all critical workflows.

### Public launch gate
Do not launch publicly until:
- Ledger posting invariants are tested.
- Tenant isolation is tested and reviewed.
- Backup/restore has been tested.
- Data export and account deletion workflow have been verified.
- Billing lifecycle and webhook security have been tested.
- Privacy/terms and product claims are reviewed.
- Error monitoring and incident procedures are in place.
- Security review and independent accounting domain review have been completed.
- Supported countries/features and known limitations are clearly disclosed.

## 14. Pricing and monetization framework (research later; do not hard-code now)

Design flexible subscription tiers, initially considering:
- Free/Starter: single organization, limited usage, core bookkeeping, exports.
- Pro: more users, advanced reporting, recurring transactions, automation.
- Business: approvals, more seats, integrations, higher limits.
- Accountant/Partner: client workspace and multi-client management.

These are placeholders only. Research market, payment provider fees, customer interviews, unit economics, support burden, and competitive positioning before publishing prices. Keep plan names, price, billing interval, trial duration, and feature entitlements configurable.


## 15. Product analytics and customer support

- Track product events without collecting unnecessary financial details: onboarding milestones, feature usage, errors, import success, conversion, churn.
- Provide a support ticket/contact workflow and knowledge base.
- Admin support console should show tenant status, plan, technical health, and metadata. Financial-content access must be separately permissioned, justified, logged, and preferably consent-based.
- Define incident severity, escalation, customer communications, and service status page before broad launch.

## 16. Data portability and exit experience

- Tenant export should include CSVs for accounts, journals, journal lines, transactions, contacts, invoices, bills, bank import records, and attachments/manifest where practical.
- Export should be consistent, permission checked, and available even if subscription is cancelled (subject to safe policy).
- Provide tenant deletion request workflow with confirmation, retention/legal hold policy, and documented completion; never instantly purge legally required records without review.
- Document backup and recovery; do not promise impossible recovery guarantees.

## 17. Development workflow / Claude Code instructions

You are the lead engineer and product-minded implementation agent. Work from this document, but do not blindly implement the entire platform in one pass.

### Stage 0 — Inspect and plan
1. Inspect the current repository, local environment, existing CiciByte projects, installed tooling, and server constraints. Do not overwrite or delete anything.
2. Identify existing design patterns, infrastructure, deployment approach, domain conventions, and secrets/configuration locations. Do not print secrets.
3. Produce a concise architecture decision record with proposed stack, tradeoffs, data model outline, tenancy strategy, security controls, and MVP boundaries.
4. Identify ambiguities, risky accounting assumptions, and decisions requiring founder approval. Make conservative defaults only for reversible decisions.
5. Create/maintain `PROJECT.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `SECURITY.md`, `ACCOUNTING_RULES.md`, and `DECISIONS.md` in the repository. This source document should be copied into the project as `PROJECT.md` or incorporated without losing requirements.
6. Create a task plan with milestones, dependencies, and acceptance criteria. Do not begin large implementation until the plan is reviewed or the environment clearly permits autonomous progress on low-risk scaffolding.

### Stage 1 — Foundation
- Repo setup, formatting/linting, CI, environment configuration, app shell, design system, database/migrations, authentication, tenant/org membership, RBAC, audit framework, test harness.
- Build onboarding and tenant isolation tests first.

### Stage 2 — Accounting core
- Chart of accounts, currencies/money primitives, journal engine, posting validations, immutable posting, reversal, period controls, seed templates, ledger views.
- Write accounting tests before UI workflows.

### Stage 3 — Core bookkeeping workflows
- Expenses, receipt uploads, vendors/customers, income, invoices, bills, payments tracking, CSV bank import, reconciliation, reports.
- Use realistic synthetic fixtures only in test/demo tenants, clearly labeled. Never seed production customers with fake transactions.

### Stage 4 — SaaS monetization and launch preparation
- Subscription provider adapter, plans/entitlements, billing pages, webhooks, trial lifecycle, cancellation, admin tools, data export, backup/restore, monitoring, deployment.
- Run launch checklist and security/accounting review.

### Execution rules
- Work in small, reviewable commits where Git is available; use descriptive commit messages.
- Before edits, inspect relevant files and explain briefly what is about to change in the task plan. Then implement—not just advise.
- Keep the app runnable after each milestone.
- Use migrations for all schema changes.
- Add tests for every financial invariant and authorization rule.
- Run relevant tests, typecheck, lint, and build; report exact results.
- Never disable tests or weaken validation merely to make builds pass.
- Never expose secrets in code, logs, screenshots, commits, or reports.
- Never make external purchases, activate paid services, create public deployments, change DNS, send customer emails, initiate payments, or execute tax/legal filings without explicit founder approval.
- Do not invent completed work. Report what was actually inspected, changed, tested, and not yet done.
- If you hit a blocker, continue with independent safe tasks and document the blocker.
- Maintain `ROADMAP.md` and task checklist after each work session.

## 18. Acceptance criteria for MVP

MVP is considered functionally complete only when a test tenant can:
1. Register, verify, sign in, create an organization, and select its accounting settings.
2. Invite a teammate and enforce role permissions.
3. Create/edit/archive accounts according to posting-history rules.
4. Record a valid expense and income transaction and see balanced ledger effects.
5. Create, issue, and track an invoice; record a payment without double-counting revenue.
6. Create a bill and track its status.
7. Upload and securely access a receipt/invoice attachment.
8. Import a bank CSV with mapping, validation, duplicate detection, and error reporting.
9. Reconcile imported bank transactions with book transactions and identify unmatched items.
10. Generate and export P&L, balance sheet, trial balance, and ledger reports.
11. View the full audit trail for important changes.
12. Export tenant data.
13. Subscribe, change plan, cancel, and see billing status using test-mode provider flows.
14. Complete core workflows on desktop and mobile viewport.
15. Pass tenant-isolation, accounting-engine, security, integration, and end-to-end tests.
16. Restore a backup into a test environment and verify data integrity.

## 19. Founder approval checkpoints

Ask for founder approval before:
- Selecting final product brand/name/domain.
- Choosing paid vendors or external services.
- Enabling a live payment/subscription account.
- Connecting bank feeds or third-party financial data providers.
- Making public deployments or production DNS changes.
- Publishing legal/privacy/marketing statements.
- Enabling tax calculations or tax filing features.
- Enabling AI features that transmit customer financial data to external models.
- Changing retention/deletion policies or accessing tenant financial content for support.

## 20. Immediate next task

Start at Stage 0. Inspect the actual development environment and repository. Determine whether an existing CiciByte codebase or server setup should be reused. If none exists, propose a stack and initial folder structure.

Then create a staged execution plan and foundational project documentation. Proceed autonomously with safe, reversible scaffolding and initial tests. Stop for approval only at the founder checkpoints above.

**Deliver a Turkish progress report with:**
- Environment/repository findings
- Proposed architecture and why
- MVP scope and what is excluded
- Files created/changed
- Commands run and exact test/build results
- Risks and unresolved decisions
- Next milestone

The overall mission is to build a secure, trustworthy, scalable accounting and financial operations SaaS for multiple paying customer organizations—not a private tool for CiciByte alone.
