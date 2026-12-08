# VERTEX Backend

## Runtime Databases

The API uses one MongoDB client pool (`MONGODB_URI`) and three Mongoose database handles. Configure `MONGODB_CORE_DB`, `MONGODB_CONTROL_DB`, and `MONGODB_VAULT_DB`; they default to `vertex_core`, `vertex_control`, and `vertex_vault` and must be distinct. The application never prints the connection URI.

| Database | Registered models / collections | Responsibility |
| --- | --- | --- |
| `vertex_core` | `User`/`users`, `Project`/`projects`, `Submission`/`submissions`, `Ranking`/`rankings`, `Wallet`/`wallets`, `WalletOperation`/`walletoperations`, `Notification`/`notifications`, `NotificationReceipt`/`notificationreceipts` | User platform data, projects, balances, notifications |
| `vertex_control` | `Company`/`companies`, `AuditLog`/`auditlogs` | Company accounts and administrative audit data |
| `vertex_vault` | `Credential`/`credentials`, `Transaction`/`transactions`, `PasswordReset`/`passwordresets`, `EmailVerificationChallenge`/`emailverificationchallenges`, `AdminSession`/`adminsessions`, `AdminDevice`/`admindevices`, `AdminSecurityEvent`/`adminsecurityevents` | Credentials, authentication challenges, admin security, payment ledger |

All models are compiled on their assigned connection. Company references from Core models use the Control `Company` model explicitly; code that needs company data must query the Control model rather than use a same-database aggregation. Project/submission and ranking/user joins remain within Core.

## Authentication

User and company profile documents retain their account IDs and public/profile fields, but do not contain password hashes or Google subjects. Vault `Credential` records use the same account ObjectId as `accountId`, and include `accountType`, normalized email, password hash (when password login is enabled), and Google subject (when linked). A unique normalized-email index prevents cross-role duplicate identities; account and password fields are not returned in profile APIs. Admin identity remains environment-configured; its sessions, device registrations, and security events are Vault models. Existing IDs are retained by the MongoDB migration tool.

Registration creates the profile in Core or Control, a Vault credential, and a Core wallet. Failures compensate records created earlier in that flow. For a production migration, duplicate cross-role emails and accounts without a usable credential must be resolved before cutover.

## Wallet And Payments

Wallet balances remain in Core and ledger transactions remain in Vault. A withdrawal reservation attempts a shared-client MongoDB transaction first. If the deployment does not support transactions, the fallback uses a Vault transaction as the idempotency anchor, a Core `WalletOperation` journal, a per-wallet expiring lock, and a wallet-side last-applied-operation marker. A background reconciliation task resumes pending/orphaned operations without applying a debit twice. Legacy imported withdrawals without trustworthy wallet-application markers are flagged for manual reconciliation and are never automatically debited again.

The existing PayPal module was a placeholder that generated synthetic order/payout IDs. It now fails closed with HTTP 503 and does not write transactions or change balances. No real PayPal calls, payment success callbacks, webhook verification, refunds, or settlement processing are implemented. Do not enable withdrawals until a provider adapter implements server-side order/capture verification, signed webhook validation, event idempotency, reconciliation, and reversal handling.

## Health And Errors

`GET /api/health` reports API/database readiness, including `core`, `control`, and `vault` states. It does not return connection strings or credentials. Unhandled 5xx responses use a generic message and safe error-code logging; development stacks are not returned to clients.

## MongoDB Migration Utility

`npm run migration:mongodb --prefix server` starts a read-only dry-run by default. It inventories the configured source database (`MONGODB_SOURCE_DB`, default `vertex`), counts documents, reports indexes and value-free sample shapes, checks known references, detects duplicate user/company emails, and reports unmapped collections/target counts. It preserves source documents and ObjectIds. User/company password hashes and Google subjects are separated into Vault credentials in the target; those secrets are never printed.

The script has not been run against the database as part of this implementation. Before any write run, ensure `server/.env` points to the intended cluster, take and verify a restorable backup, review the dry-run report, resolve unknown collections/duplicates/references, and confirm the target databases are correct. Write mode requires both `MONGODB_MIGRATION_WRITE=true` and `MONGODB_MIGRATION_CONFIRM=I_UNDERSTAND_THIS_WRITES_TO_MONGODB`. It uses insert-only upserts, never overwrites an existing `_id`, and never deletes the source. A partial run may need to be resumed after correcting reported conflicts; it is not a substitute for a tested backup/rollback rehearsal.

The application runtime uses MongoDB only. The historical PostgreSQL-to-MongoDB importer remains isolated under `scripts/` because it may be needed to recover an unmigrated legacy source; it is never imported by the API. Its `pg` client is a development-only dependency and `legacy:postgres-import` must be invoked explicitly with a separately supplied legacy connection and an approved recovery plan. PostgreSQL connection variables are intentionally absent from `.env.example`; do not place legacy credentials in a committed file. The unused SQL schema and placeholder model were removed.

## Seed Data

`node seed.js` is disabled unless `SEED_DEMO_DATA=true` is set in a non-production environment and both `SEED_USER_PASSWORD` and `SEED_COMPANY_PASSWORD` are provided. The seed script stores hashes in Vault and does not print credentials. It writes demo records; never run it against production or a source database.
