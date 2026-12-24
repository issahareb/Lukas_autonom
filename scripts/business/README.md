# Business operator tools

Run `node --test scripts/business/*.test.mjs` for fixture tests. No account or model required.
Only an administrator should run these commands. Keep customer names, output and credentials out of CI.

## Prepare a separate Enterprise installation

On Linux, choose one private registry directory outside the checkout per Docker host.
Use a unique slug and unused local port for each customer. For example, from a
trusted, pinned checkout with a private registry at `$HOME/tenant-registry`:

```sh
install -d -m 700 "$HOME/tenant-registry"
node scripts/business/tenant.mjs "$HOME/tenant-registry" north 8091 7
```

This creates a private directory with a Compose file, a separate required
`private.env`, a seven-account limit and a model budget requirement. It
creates no containers and makes no network requests. Inspect the generated
files. For an authorized installation run `docker compose up --build --wait`
inside that directory. Use a clean shell without Compose project, env or file
overrides. Keep the referenced checkout pinned. Do not copy a project to
another customer or reuse its name on that Docker host. Generated files are a
snapshot. Review template changes, backups and key recovery before upgrades.

A project has its own database, key volumes, network and local port. Docker
administrators still control the host. This layout does not isolate a compromised
host, reconcile invoices, meter subscriptions or create SAML identities.
Keep external sign-in, model keys and customer data disabled until those
specific dependencies are reviewed. The Enterprise Compose workflow compares
two generated instances using synthetic accounts.

## Single-contact adapter evaluation

Run only on a trusted operator machine within one authorized customer's
environment. The operator supplies a separate provider credential for each
customer from their secret manager. Avoid shared shells, command line tokens,
query credentials and untrusted proxies. The JSON result includes personal
data. Keep it private, treat the label as untrusted text and never use this
lookup as proof of the payee or authorization to transact.

After explicit account and cost approval, the syntax for one live read is
`node scripts/business/contact.mjs --live PROVIDER RECORD_ID`. A valid request
sends a single HTTPS GET, rejects redirects, bounds response size and never
retries. No account is registered with the agent. No contact is stored here.

| Provider | Credential variable | Reference |
| --- | --- | --- |
| lexware | LUKAS_LEXWARE_CONTACT_TOKEN | [Lexware Office contacts by UUID](https://developers.lexware.io/docs/index.html) |
| sevdesk | LUKAS_SEVDESK_CONTACT_TOKEN | [sevdesk API](https://api.sevdesk.de/) |
| hubspot | LUKAS_HUBSPOT_CONTACT_TOKEN | [HubSpot contacts](https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/guide) |
| pipedrive | LUKAS_PIPEDRIVE_CONTACT_TOKEN plus LUKAS_PIPEDRIVE_COMPANY for the company subdomain only | [Persons v2](https://developers.pipedrive.com/docs/api/v1/Persons) |

All except Lexware use a positive numeric record ID. The fixtures test request
and response contracts, without asserting a real provider accepted them.
No write scope, token refresh, customer OAuth, invoicing or marketplace
installation is implemented here. [DATEV](https://developer.datev.de/de/products)
requires selecting and approving the applicable product, terms, credentials
and test environment. No DATEV request is available through these commands.

## Evidence required before a customer rollout

Keep the following record privately for each installation. Unknown values
remain open. This template does not attest compliance or replace an agreement.

| Evidence | Reviewer records |
| --- | --- |
| Parties and purposes | Controller, processors, legal review, purposes, data types, subjects, instructions and applicable agreement with signature date |
| Processing locations | Region of each database, backup, model, email, phone, browser, logs and support system, subprocessor list, transfer assessment and approvals |
| Access | Customer identifier, identity issuer, account scope, access review date, separation test, credential rotation and termination record |
| Retention | Export and deletion test, retention windows including backups, response owner and evidence of completion |
| Recovery | Reviewed commit, time and loss objectives, tested recovery on separate infrastructure, key recovery, reconciled actions, dated report |
| Incident response | Escalation contacts, notification procedure, exercise result, corrective action owners and independent review decision |
| Costs | Contract, provider scope, usage reconciliation, limit tests, billable units, invoice and refund tests, responsible signatory |

Review applicability against the [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj),
especially Articles 28 and 32. Keep production credentials and private
evidence out of public issues and pull requests.
