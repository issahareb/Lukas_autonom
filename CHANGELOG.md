# Changelog

Versions follow `MAJOR.MINOR.PATCH`. Before 1.0 a minor version can change
settings or behaviour. Each entry then says what to do. Published versions are
listed under [Releases](https://github.com/issahareb/Lukas_autonom/releases).

## Unreleased

### Added

- **Lukas picks the best search for each question.** News, places, prices, videos or anything else: Brave, OpenAI, Claude,
  DuckDuckGo or his own browser, whichever suits it best right now, by experience, speed and price. For important
  questions he asks two at the same time and compares them. Hits fit the country and the language of the person.
- **A new way around the app and the dashboard on the phone.** Home on the left (a second tap leads to the start
  page), goals in the middle, all tools on the right: studio, notifications, agents, editor and more. The side bar
  holds the chats, the search and the settings. A chat in which Lukas works pulses, an unread answer has a dot.
- **Goals with a rhythm.** Lukas or an agent of yours keeps working on a goal, every day or every week, and reports
  what is new. Create them on the page *Goals*, with `/goal` or in plain words in the chat.
- **Your own agents and groups.** Give an agent a name, a task, a colour and what it may do. In a group several of
  them talk about your question, and Lukas joins in.
- **Commands with "/"** in the chat of the app and the dashboard.
- **Messages can wait.** Write on while Lukas works: the message goes out by itself after his answer, or with *Send
  now* right into the running one. It never counts as a yes to something he asked in the meantime.
- **Kling, Runway, Recraft and fal as plugins**, sorted under photo and video. The studio offers them with one button
  when nothing is connected yet.
- **Lukas' brain is sharp at every distance.** Cells, threads and their edges are calculated for every pixel, like
  vector graphics, and no longer burn out to white. One can come closer without an end: inside a cell there is always
  a finer pattern.
- **Memories as a list under the brain** in the iPhone app, sorted by kind.
- **Lukas' colour is yours to choose**, in the dashboard under *Settings* and in the iPhone app: eight colours or
  any of your own. His eyes, his mouth, his light and the accents take it on, on every device. Colours too dark
  for his face are lightened. In the hosted Lukas the choice stays on the iPhone.
- **Lukas' brain in the iPhone app.** A tap on it flies through his face into his head. Every cell
  can be turned, searched and opened, and connections light up while he thinks.
- **Talking with Lukas in the iPhone app.** The button in the empty message bar opens a window of its own:
  Lukas moves his mouth, one light follows his voice and another yours. Needs an OpenAI key on your server,
  like the voice chat in the dashboard.
- **Model and thinking depth in the iPhone app**, in the message bar like in the dashboard.
- **Getting to know each other** in Lukas with an account: name, birthday if you like, private or
  company. He reads the company's website and takes over what ChatGPT, Claude or Gemini already knew,
  and remembers only what you confirm. See [Lukas with an account](services/cloud/README.md).
- **News by e-mail** for Lukas with an account, if you run it: Lukas asks at a good moment, the mailbox confirms,
  one tap ends it. The owner writes the letters in the app. Works with Resend or any other SMTP service, and stays off
  until you set it up. See [News by e-mail](services/cloud/README.md#news-by-e-mail).
- **Invitations** for Lukas with an account: a protected code opens a new, empty Lukas with Pro for
  30 days.
- **A few questions without an account** in Lukas with accounts, once per device. The conversation goes on
  after signing in.
- **Premium models in Pro and Max** for demanding tasks. Free now has a daily and a weekly share.
- **Small models prepare, the strong one decides** in Lukas with an account. By calculation, a demanding task with
  research costs a half to a fifth. See [Plans and prices](docs/cloud-plans.md).
- **A budget for invitations**: an amount for each one and one for all together.
- **Work at fixed times** in Lukas with an account, from Pro: "Send me the industry news every morning at seven."
  Jobs are planned in the chat, run on the server and have their own part of the week.
- **Dependable web search with the key you already have.** With an OpenAI or a Claude key Lukas
  uses the search of that provider, about 0.01 USD per search plus tokens. `LUKAS_PROVIDER_SEARCH=off`
  switches it off. See [Web search](docs/web-search.md).
- **Search with Google** in the plus menu of the dashboard and the iPhone app: you see and change the text,
  then your own browser opens. On your own server "Research with Google" can be switched on as well.
- **Cheaper web search.** One service after the other, at most one better search when the hits do not
  fit, no second bill after silence. Lukas with an account takes the fee before a search is sent.
- **Sign-in comes first in the iPhone app**, with Apple, Google, X or e-mail. An own server and own API keys stay
  possible and are found in the settings.
- **Charts and calculators in answers.** Lukas answers in a clear structure, draws a chart where it helps, and gives
  sliders for questions such as price, customers and profit.
- **Goals that work.** Lukas divides a goal into sections, hands them to his helpers, shows the progress and asks
  back. Goals he set himself are listed separately. `/goal` without a rhythm makes one small model call for that.
- **Allow a website for one conversation.** Buying, sending, deleting, signing in, uploads and buttons without a
  readable label are still approved one by one.
- **Hold your own message** to see which model answered, or to send it to one of the agents.
- **Suggestions on the start page** come from what is waiting: open pull requests, mails, dates and goals.
- **Stroke Lukas.** It comforts him, and a tap is answered in the mood he is in.

### Changed

- **A tidier inbox.** Daily reports are one short card, notifications are grouped by day, and one button marks
  everything as read.
- Lukas' face in the app turns without being cut off, blinks like a living being and answers a tap in many ways.
- The researcher among the helpers uses the small model, Lukas decides with what it found.
- The first start of the iPhone app is an experience of its own, pages slide side by side, and
  answers appear evenly instead of in bursts.
- **Lukas is ice blue instead of lime**, in the app, the dashboard and the company version. His
  head and face keep their shape. Buttons are ink, so the colour belongs to him alone.
  The dashboard's own icon now shows his face too.
- **A new logo and app icon**: a folded black L that is Lukas' face, with blue eyes, in the app and the dashboard.
  The dark home screen gets it in white.
- While Lukas works, slow waves of light run behind the message bar.
- **Long tasks cost less input.** Old results are shortened together instead of one per round, and tools
  found on the way no longer make the model read everything again.
- **Approvals say in one sentence what will happen.** Looking and waiting in the browser no longer ask, once the
  browser service is updated together with the server. The app asks for Face ID only for money, contracts,
  credentials, deletion and server commands.
- Lukas searches the web for prices and other current facts by himself, also with typing mistakes in the question.
- The chat bar of the app is on the left and opens with a swipe. Holding a chat shows its last messages.
- The helpers have names that fit and a face of their own.
- Large memory imports are read in parts, and a file without memories is recognised as what it is.
- The number at the inbox counts only what waits for a decision or an answer.
- One failed tool no longer hurts Lukas, and his feelings settle with time.
- Technical logs are deleted after 400 days by default (`LUKAS_LOG_RETENTION_DAYS`).

## 0.9.0 · 2026-12-29

The first version meant for installation outside the project. Everything before it
was a development state, including the number 1.0.0 in `package.json`.

### Added

- **App for the iPhone.** Chat, approvals, notifications and the emergency stop as a native app
  for your own server, with a demo that needs no server. *Settings → iPhone app* shows a code to
  connect it. The app is being prepared for the App Store; until then it can be built from
  [`apps/ios`](apps/ios/README.md).
- **Connect your own websites.** The new page System → Websites shows visits, clicks, forms
  and exits and says in plain words what stands out. A website is connected with its address
  and one line of code; visitors are asked first. Lukas can analyze the numbers and check the
  page. See [Website activity](docs/website-activity.md).
- **Ask about any notification.** Every report, warning and question has a button that opens a
  conversation. Lukas already knows the notification, and it stays open.
- **Pictures and files you can see.** Chosen files appear in the message bar and in the chat,
  as pictures, videos or cards with name and size.
- **Quieter dashboard.** The start page shows the question to Lukas and up to three
  prompts from your repositories, connections and open work. The inbox, reports and
  widgets follow below. Conversations stand in the sidebar, and the phone has a
  floating bar. See [Start page](artifacts/lukas-ui/HOME_WIDGETS.md).
- **Plugins you recognize.** The page now lists 33 familiar services with an explanation,
  prompts for a new chat and two clear access levels, sorted by what you use. Looking
  something up can run without a question, a change always asks. See [Plugins](artifacts/lukas-ui/PLUGINS.md).
- **Start page for evaluators.** It leads through a smoke test without a key or model, the
  recovery checks and twelve tasks for participants with invented documents and answers.
  See [Start the evaluation](docs/evaluation/START.md).
- **Visitor chat that stays current.** The website chat knows its own abilities from the
  running code and reads your published facts from your websites and public GitHub profile
  every 15 minutes. See [Visitor widget](docs/engineering/VISITOR-WIDGET.md).
- **Shorter waits in the dashboard chat.** Lukas searches the memory while the rest of the
  prompt is put together, and the next message can be sent sooner after an answer.
- **Wallet** for sign-ins, cards and addresses. Lukas can fill them in without the
  value reaching the model. See [Wallet](docs/wallet.md).
- **Typed corrections** in the dashboard chat. "Too long" or "from now on in German"
  is stored, shown under your message and can be taken back there. See
  [Personal corrections](docs/engineering/PERSONAL-CORRECTIONS.md).
- **Prompt cache for GPT-5.6 and later.** Follow-up messages, new conversations and
  the running phone note now read what they repeat instead of storing it again.
  See [Model routing](docs/model-routing.md).
- **Frontier models with one click.** For a hard task Lukas shows a card in the chat and
  asks whether a frontier model such as GPT-6.3 Astra, Claude Fable 5.2 or Claude Opus 5.6
  may take over. You allow it for this task or decline, and he continues with the normal
  model. New versions appear by themselves. The settings also offer "Automatic" and "Off".
  An empty model answer is asked for once more instead of ending in an error. See
  [Model routing](docs/model-routing.md).
- **The right model for every task.** Before each answer Lukas calculates how much model
  the task needs. Short questions and lookups go to a small model, demanding ones to the
  newest large family. The menu beside the chat input shows the result. See
  [Model routing](docs/model-routing.md).
- **Own servers for quick answers.** Add one or more servers with Ollama, vLLM, llama.cpp
  or LM Studio under Settings. They take the small tasks first. If one is down or slow, the
  next one or the small model of your provider answers. See
  [Local and open models](docs/local-models.md).
- **Motion videos from a website.** Name a company address in the chat. Lukas analyses the
  offer, writes the script, animates, adds sound and cuts an MP4 that plays in the chat.
  Only Claude Opus 5.6 or newer, or GPT Astra 6.3 or newer, may do this, and the credit
  below the film names the model. See [Motion videos](docs/motion-videos.md).
- **English approvals** in the chat, with the same rules as the German ones. See
  [Security model](docs/SECURITY-MODEL.md).
- **Releases.** The installer selects a published stable version and refuses
  automatic downgrades. If no stable release is available, installation and
  updates stop before Docker setup. Local rollback remains available. An automatic
  rehearsal installs, updates and rolls back with the signed images. See
  [Publish a version](docs/engineering/RELEASING.md).

### Security

- **Internal addresses in IPv6 form.** The guard that keeps Lukas away from internal
  addresses when he reads websites did not recognize `127.0.0.1` or a cloud's metadata
  service when a link spelled them as an IPv6 address. It now blocks them as well.

### Known limits

- No independent evaluation and no completed pilot yet. All published results are
  self-reported.
- The effect of corrections on answer quality has not been measured.
- Own servers were tested with simulated servers. Which open models answer well enough
  has not been measured.
- WhatsApp and phone do not store typed corrections.
- For motion videos, code checks quotes and numbers against the website. Whether a film
  is good and every statement fair still needs your eyes.

### Upgrading

- Lukas asks before he uses a frontier model. If you had turned the premium models off,
  they stay off. If they were on, he now asks. Choose "Automatic" to let background work
  switch by itself.
- Claude Opus counts as a frontier model. With only an Anthropic key, hard tasks start
  with the newest Sonnet until you allow Opus or choose it under Settings → Models.
- A frontier model you allow can belong to another connected provider, which then sees
  the task. To restrict that, set `LUKAS_MODEL_PRIVACY` or `LUKAS_ROUTE_POLICY`.
- Motion videos need the browser service of this version. The installer updates it. With
  your own hosting, deploy `services/browser` as well.
- A Google app that you registered for the plugin page needs a second redirect URI,
  `/api/lukas/mcp/callback`, before Gmail, Calendar and Drive work in chats.
- Download the current installer. Older copies can fall back to `main` after a
  withdrawal. If your installation is ahead of this release, wait for the next
  version. An explicit `LUKAS_REF` bypasses the downgrade check. Use
  `LUKAS_REF=main` only to follow development intentionally.
- Take the backup described in [Updates and recovery](docs/operations/README.md#updates-and-recovery).
