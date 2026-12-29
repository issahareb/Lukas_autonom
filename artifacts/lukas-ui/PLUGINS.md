# Personal plugin marketplace

Open **More → Plugins** on mobile, or **System → Plugins** on desktop. This is the single-owner Personal dashboard. The marketplace does not add an Enterprise permission or give an agent permission to install software.

## Find a service

1. Search the built-in panels locally. To search the public directory, tap **Search the registry**. An empty search starts browsing. Use **Next registry page** to continue, including on pages with no eligible matches.
2. Check the full publisher namespace, HTTPS address and release under **Review connection**. Treat descriptions as publisher claims. Verify the address against the vendor's own documentation before signing in.
3. **Add to my plugins** saves the address only. The server checks the current listing again and rejects a changed version, changed endpoint or duplicate registration. It does not install a package, fetch an icon or contact the publisher during registration.
4. Open **Manage connection**, connect the service and review any provider consent screen. Start with the narrowest account permissions. Approve individual tools under Connections. New registrations begin with an empty tool grant and risk tier R2. Existing [connector rules](../../docs/engineering/CONNECTOR-CONTRACTS.md) still apply.
5. To stop access, disable or delete the connection and revoke the grant at the provider. Disabling discovery does not revoke existing connections.

### What the checks mean

The [official MCP Registry](https://registry.modelcontextprotocol.io/) supplies the catalog. A lookup sends the search term or cursor to the registry from your server. It does not forward account credentials, prompts or dashboard data. Do not search for confidential information. The catalog is independent of the private app directories in ChatGPT and Gemini.

Lukas accepts the registry's active, latest records with a compatible remote HTTPS endpoint at the reversed publisher namespace or its subdomain. Publisher control of a namespace does not establish trademark ownership, service availability, tool safety or an independent security audit. One record can have multiple endpoints. Registry versions describe listings. Operators can still change remote software after registration. Review changed tools before granting them.

Supported transports are Streamable HTTP and legacy SSE. The catalog excludes local packages, custom headers, templates, query credentials, nonstandard ports and unmatched domains. Sign-in and server requests for directory connections are restricted to the saved origin. Some providers use separate identity domains and will fail closed. Registry connections require public network destinations even when an internal service is explicitly allowed for another feature. External redirects are disabled. The manual MCP connection flow remains separate.

Set `LUKAS_PLUGIN_REGISTRY=off` to disable discovery and new directory registrations. The directory is also unavailable with local-only or disabled MCP access or in isolated workspaces.

## Configure the built-in panels

Apply the normal database migrations through 0040. Configure a strong `LUKAS_API_TOKEN`, a stable secret `LUKAS_TRESOR_SCHLUESSEL` and an HTTPS `LUKAS_PUBLIC_URL` at the site root. Preserve the vault key separately from backups. Protect reverse proxy logs from query parameters, authorization headers and request bodies. Never paste credentials in chat. Built-in credentials and new directory OAuth secrets are encrypted in the local database. Existing manual MCP registrations keep their existing storage format.

| Panel | Setup | Data or action |
| --- | --- | --- |
| Gmail | Google web client with Gmail API enabled | Metadata scope, sender and subject of up to six inbox messages. No body, attachment or sending. |
| Google Drive | Google web client with Drive API enabled | Metadata scope, up to twelve names and modification dates. No file contents or writing. |
| Higgsfield | An approved Higgsfield MCP connection or Studio API credential | Open Studio to request a render. A render can consume credits. Saving the credential does not test a model. |
| Google Ads | Google web client, enabled Google Ads API, developer token and customer ID | Today’s account metrics and supported campaign controls. The Google Ads OAuth scope is broad. |
| Meta Ads | Access token and numeric ad account ID without the act_ prefix | Use ads_read for reports. Only grant ads_management for changes. Renew expired tokens at the provider. |

### Connect Google on an iPhone or desktop

[Deutsch](GOOGLE.de.md)

**Account holder.** Open **Plugins → Gmail** or **Google Drive** in your trusted Personal dashboard. If **Connect with Google** is available, review the scope, tap it and choose your account at Google. Return in the same browser within ten minutes. Connect each service separately. Gmail and Drive use different metadata grants. No Google password belongs in Lukas.

**Installation owner.** If the panel says **Set up Google once**, Google needs an application registration for this installation. A hosted service normally prepares this before inviting users. Only enter app credentials on a site you operate.

1. Copy the redirect URI in the plugin panel. It must match `https://your-host/api/plugins/google/callback` exactly. The separate MCP callback is `/api/lukas/mcp/callback`.
2. In [Google Cloud](https://console.cloud.google.com/apis/library), select a project and enable only the APIs you need. Configure branding, audience and data access. Google may require test users or verification.
3. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), create a **Web application** OAuth client and add the copied URI under **Authorized redirect URIs**. Save the client JSON privately in Files.
4. Back in the panel, select that JSON or enter the client ID and secret manually. The browser reads the file locally and sends only the client credentials, callback and settings revision to your own installation. Keep the export out of shared folders and chats. Saving the registration does not grant account access.
5. Connect each service as described above. Google Ads additionally requires a developer token, supported API version and customer ID. Use the manager ID only for manager access.

**Rotation.** Disconnect linked accounts and finish pending sign-ins or let them expire. Under **Manage app registration**, remove and replace the saved settings. Revoke unwanted grants at [Google](https://myaccount.google.com/connections) and retire old client secrets separately. Disconnecting locally clears the local grant only.

**Server-managed alternative.** Set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Settings on the server take precedence per group (Google, Google Ads, Meta Ads). A partial server group blocks dashboard setup for that group. Remove saved dashboard registrations before moving to server management to prevent them from reappearing later.

Studio uses one approved matching tool on mcp.higgsfield.ai or platform.higgsfield.ai. Multiple matching servers require operator resolution. When there is no matching tool, the existing direct Studio path uses the encrypted key or the server's `HIGGSFIELD_API_KEY`. Check the provider's current API credential format and model identifiers before a paid render. A configured key is not a successful generation.

## Campaign controls

- **Observe.** Use the dashboard setup or set an explicitly supported `GOOGLE_ADS_VERSION` in vNN format and `GOOGLE_ADS_DEVELOPER_TOKEN`. For manager access also configure `GOOGLE_ADS_LOGIN_CUSTOMER_ID`. Meta uses `META_ADS_VERSION` in vNN.0 format. Load up to 25 campaigns and optionally refresh every minute while viewing the list. CSV-based home reports remain separate.
- **Advise.** Reported spend without reported clicks prompts a tracking and objective check. This rule makes no model calls. The panel does not create campaigns or guarantee returns.
- **Confirm a change.** Writes are off by default. `LUKAS_AD_CHANGES=true` permits reviewed pauses. Budget changes and resumes also require a positive `LUKAS_AD_MAX_DAILY_CENTS` and matching `LUKAS_AD_CURRENCY` (EUR, USD, CHF or GBP). Shared or unsupported budgets cannot be edited or resumed through this control. Each five-minute review is bound to the account, campaign, status and budget. A write is reserved once, then checked against the provider. If its outcome is uncertain, check the account directly. The plugin stays locked until a manual acknowledgement after at least two minutes.
- **One-time automatic pause.** Also enable `LUKAS_AD_AUTO_PAUSE=true`, run the background worker and confirm a specific campaign and threshold. One rule per provider checks reported spend for the current provider day approximately every five minutes until triggered or removed. It never raises a budget or resumes an ad. Delayed reports, service outages, a paused worker and provider billing rules can result in overspend. Set hard account limits directly with the provider. The local cap limits individual budget settings, not actual charges.

The API retains an action history with account and campaign identifiers, change details and outcomes. Restrict database and backup access. Only the latest 20 events are returned in the marketplace overview.

## Local validation

Run `node --import tsx scripts/personal-plugins.test.mjs` from `artifacts/api-server` and the UI tests in `artifacts/lukas-ui`. The plugin tests use local database instances, fake credentials and simulated provider responses. They do not prove live account compatibility or make paid calls.
