## facturacion

Built in Phase 4 (ADR-0012). Database `vijor_facturacion`, migration `0000_*`: **25 tables** = 21 of facturacion + the 4 kit tables (`outbox`, `inbox`, `webhook_inbox`, `audit_log`). Money `numeric(12,2)`, percents `numeric(5,2)`, rates `numeric(5,4)`. There is **no plan or add-on price read model**: every price comes from the signed snapshot stored on the subscription (`price_terms`) or from the price the customer accepted on an extra-visit quote.

```mermaid
erDiagram
  SUBSCRIPTION ||--|{ SUBSCRIPTION_COMPONENT : "one per clientes contract row"
  SUBSCRIPTION_COMPONENT ||--o{ USAGE_USER_COUNT : "counted users per period"
  INVOICE ||--|{ INVOICE_LINE : lines
  INVOICE ||--o{ PAYMENT : payments
  INVOICE ||--o{ DUNNING_STEP : "3 / 7 / 15 days"
  INVOICE ||--o{ CREDIT_NOTE : credits
  CREDIT_NOTE ||--|{ CREDIT_NOTE_LINE : lines
  CREDIT_NOTE ||--o{ REFUND : refunds
  PAYMENT ||--o{ REFUND : "refunded through"
  ACCOUNT_RM ||--o{ SUBSCRIPTION : has
  ACCOUNT_RM ||--o{ PAYMENT_METHOD : "card / ACH on file"
  ACCOUNT_RM ||--o{ PAYMENT_SETUP : "tokenized registration link"
  ACCOUNT_RM ||--o{ SUSPENSION : "for non-payment"
  SUBSCRIPTION { uuid id PK  uuid account_id  uuid sales_contract_id UK  text contract_number  text template_version  jsonb price_terms "signed snapshot, verbatim"  numeric itbms_rate  numeric combo_percent "snapshot only"  numeric signed_monthly_total  text warning "terminos_incompletos|tasa_itbms_distinta"  numeric sla_credit_percent  numeric sla_credit_cap_percent  numeric installation_value  bool installation_waived  int term_months  timestamptz start_at  timestamptz initial_end_at  timestamptz end_at  int renewed_count  text status "activa|sin_terminos|terminada"  jsonb termination }
  SUBSCRIPTION_COMPONENT { uuid id PK  uuid subscription_id FK  uuid contract_id UK  text kind "soporte|internet"  text plan_code  int contract_users  jsonb sites  timestamptz start_at  timestamptz effective_end_at  text status "activo|terminado"  text exit }
  USAGE_USER_COUNT { uuid id PK  uuid component_id FK  text period  int counted  int contracted_users  numeric billed_amount  int version  bool waived }
  EXTRA_VISIT { uuid visit_id PK  uuid account_id  uuid contract_id  uuid quote_id  timestamptz accepted_at  timestamptz checked_out_at  bool billable_extra  timestamptz voided_at  text period  numeric unit_price "accepted price"  uuid invoice_line_id }
  SLA_BREACH { uuid ticket_id PK  text number  uuid contract_id  jsonb kinds  text period  timestamptz breached_at  text ignored_reason "conecta|sin_credito|suspendida|sin_contrato"  numeric credit_amount  numeric credit_applied }
  SLA_BREACH_KIND { uuid ticket_id PK  text kind PK  uuid contract_id  timestamptz breached_at  text ignored_reason }
  INVOICE { uuid id PK  text number UK "FAC-YYYY-NNNNNN"  uuid account_id  text kind "mensual|alta|cierre"  text period  text status "borrador|rechazada|emitida|pagada|acreditada"  numeric subtotal  numeric discount  numeric taxable  numeric itbms  numeric total  numeric balance  timestamptz issued_at  timestamptz due_at  bool first_invoice  timestamptz guarantee_until  text pac_status  text cufe UK  text fiscal_number  bool pac_simulated  text pdf_key  text public_token  timestamptz next_charge_at  bool dunning_paused  timestamptz lease_until }
  INVOICE_LINE { uuid id PK  uuid invoice_id FK  text ref UK "business key"  text code  text description  numeric qty  numeric unit_price  numeric amount  text source "plan|usuarios_contratados|usuarios_conteo|conecta|combo|instalacion|visita_extra|credito_sla|terminacion"  text period  numeric credited_amount }
  CREDIT_NOTE { uuid id PK  text number UK "NC-YYYY-NNNNNN"  uuid invoice_id FK  text reason "garantia|terminacion|ajuste|credito_sla"  text status "borrador|rechazada|emitida"  numeric subtotal  numeric itbms  numeric total  text cufe UK }
  CREDIT_NOTE_LINE { uuid id PK  uuid credit_note_id FK  uuid invoice_line_id "null only for credito_sla"  text ref UK  numeric amount "negative = combo share reversed" }
  PAYMENT_METHOD { uuid id PK  uuid account_id  text gateway "tarjeta|ach (pull only)"  text token_ref "never a card number"  text label  text status "activo|inactivo|fallido"  bool is_default  bool simulated  jsonb consent "text version, time, IP, user agent" }
  PAYMENT_SETUP { uuid id PK  uuid account_id  text public_token  text reason "alta|fallo|manual"  text status "pendiente|completado|expirado"  timestamptz expires_at }
  PAYMENT { uuid id PK  uuid invoice_id FK  text channel "tarjeta|ach|yappy|manual"  text kind "automatico|pagina|manual|retencion"  int attempt  text idempotency_key UK  text status "pendiente|aprobado|rechazado"  numeric amount  numeric fee_estimated  numeric itbms_withheld  timestamptz requested_at  timestamptz settled_at }
  REFUND { uuid id PK  uuid credit_note_id FK  uuid payment_id FK  text idempotency_key UK  numeric amount  text status "pendiente|aprobado|rechazado|manual" }
  DUNNING_STEP { uuid id PK  uuid invoice_id FK  text step "recordatorio_3|recordatorio_7|aviso_15"  timestamptz done_at  jsonb notice_channels  timestamptz notice_sent_at }
  SUSPENSION { uuid id PK  uuid account_id  jsonb invoice_ids  timestamptz suspended_at  timestamptz lifted_at  text lifted_reason "pago|manual" }
  ACCOUNT_RM { uuid account_id PK  text company  text ruc  text dv  text billing_email  text whatsapp  text status }
```

Other tables: `settings` (`events_since` cutover; dev/test `dev_holds`), `discount_rule_rm` (informational `/status.comboRule`, never used to price), `fiscal_counters` (gap-free `FAC-<year>` / `NC-<year>` numbers by Panamá year and the issuer's fiscal series `FE-01-<pos>` / `FE-04-<pos>`), `pac_attempts` (every PAC submission and its outcome).

Key indexes and rules:
- One subscription per signed ventas contract (`subscriptions_sales_uq`), one component per clientes contract row (`components_contract_uq`), one `mensual` invoice per account and period (partial unique `invoices_mensual_uq`), and a unique business `ref` per invoice line (`plan:<componentId>:<period>`, `combo:…`, `conteo:<componentId>:<period>:v<n>`, `visita:<visitId>`, `sla:<ticketId>`, `instalacion:<subscriptionId>`, `terminacion:<subscriptionId>`), so a repeated sweep never bills twice.
- `payments_idem_uq` (`charge:<invoiceId>:<attempt>`, `pay:<invoiceId>:<sessionId>`, `manual:<invoiceId>:<uuid>`), `payments_gateway_ref_uq`, `refunds_idem_uq` (`refund:<creditNoteId>:<paymentId>`), `dunning_steps_uq (invoice_id, step)` (each reminder once), `suspensions_open_uq` (one open suspension per account), `payment_methods_default_uq` (one active default per account).
- Credit notes credit **net** amounts: a negative credit-note line reverses the combo share, Σ credit notes ≤ the invoice (taxable and ITBMS). Fiscal documents are never deleted or voided.
- Pure rules in `src/domain` (money, time, proration, terms, recurring, usage, totals, sla, termination, guarantee, dunning, fees, numbering), coverage gate ≥ 90 % lines / 85 % branches. Gateways and the PAC are adapters behind `PaymentGateway` and `ElectronicInvoiceProvider`, simulated by default (refused in prod).

