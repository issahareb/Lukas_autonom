# Changelog

Versions follow `MAJOR.MINOR.PATCH`. Before 1.0 a minor version can change
settings or behaviour. Each entry then says what to do. Published versions are
listed under [Releases](https://github.com/issahareb/Lukas_autonom/releases).

## 0.9.0 · not published yet

The first version meant for installation outside the project. Everything before it
was a development state, including the number 1.0.0 in `package.json`.

### Added

- **Quieter dashboard.** The start page shows the question to Lukas and up to three
  prompts from your repositories, connections and open work. The inbox, reports and
  widgets follow below. Conversations stand in the sidebar, and the phone has a
  floating bar. See [Start page](artifacts/lukas-ui/HOME_WIDGETS.md).
- **Wallet** for sign-ins, cards and addresses. Lukas can fill them in without the
  value reaching the model. See [Wallet](docs/wallet.md).
- **Typed corrections** in the dashboard chat. "Too long" or "from now on in German"
  is stored, shown under your message and can be taken back there. See
  [Personal corrections](docs/engineering/PERSONAL-CORRECTIONS.md).
- **Prompt cache for GPT-5.6 and later.** Follow-up messages, new conversations and
  the running phone note now read what they repeat instead of storing it again.
  See [Model routing](docs/model-routing.md).
- **Strongest model for hard tasks.** When a task gets stuck, Lukas switches to the
  strongest connected model for the rest of it, also at another connected provider.
  This is now on by default and can be turned off in the settings. An empty model
  answer is asked for once more instead of ending in an error. See [Model routing](docs/model-routing.md).
- **English approvals** in the chat, with the same rules as the German ones. See
  [Security model](docs/SECURITY-MODEL.md).
- **Releases.** The installer selects a published stable version and refuses
  automatic downgrades. If no stable release is available, installation and
  updates stop before Docker setup. Local rollback remains available.

### Known limits

- No independent evaluation and no completed pilot yet. All published results are
  self-reported.
- The effect of corrections on answer quality has not been measured.
- WhatsApp and phone do not store typed corrections.

### Upgrading

- Task data can now reach every AI provider you connect. To restrict that, set
  `LUKAS_MODEL_PRIVACY` or `LUKAS_ROUTE_POLICY`, or turn off the premium models. A
  setting you saved earlier is kept, so check it if it was off before.
- Download the current installer. Older copies can fall back to `main` after a
  withdrawal. If your installation is ahead of this release, wait for the next
  version. An explicit `LUKAS_REF` bypasses the downgrade check. Use
  `LUKAS_REF=main` only to follow development intentionally.
- Take the backup described in [Updates and recovery](docs/operations/README.md#updates-and-recovery).
