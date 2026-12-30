# Free tokens for tests and public texts

OpenAI gives organizations free tokens every day for traffic they let it learn from
([terms](https://help.openai.com/en/articles/10306912-sharing-feedback-evaluation-and-fine-tuning-data-and-api-inputs-and-outputs-with-openai)).
Lukas can use them, but only through a door of its own. What people say to Lukas never goes through it.

| | Private project | Shared project |
| --- | --- | --- |
| Variable | `AI_INTEGRATIONS_OPENAI_API_KEY` | `LUKAS_FREE_POT_KEY` |
| Data sharing at OpenAI | off | on |
| Used for | chats, mail, calls, jobs, everything about customers | invented test tasks, public code, own marketing texts, texts that are the same for everybody |

The door has the address of an OpenAI server, so a test program needs only a different address and token:

```sh
AI_INTEGRATIONS_OPENAI_BASE_URL=https://<your Lukas>/api/free/test/v1
AI_INTEGRATIONS_OPENAI_API_KEY=<LUKAS_FREE_POT_TOKEN>
```

`test` can also be `code`, `marketing` or `everyone`. `GET …/v1/usage` says what is left today.

## What it holds

- **Two keys.** With the key of the private project, or without a token of its own, the door stays closed. A
  check makes sure that no other code of Lukas reads the shared key.
- **90 percent of a day, counted before a request is sent.** That is 900,000 tokens for the larger models and 9
  million for the small ones. Each request takes the most it can use and gives the rest back afterwards. OpenAI
  bills a whole request when it goes over the daily amount, so none may come close. A day begins at 00:00 UTC.
- **Only the models OpenAI lists**, by their exact names, and only text. Pictures, web search, faster lanes and
  anything OpenAI would keep are refused.
- **No functions.** OpenAI says that "tool use" is not included and not whether that means functions of the
  caller. `LUKAS_FREE_POT_TOOLS=on` allows them. Look at the bill after a small test before you rely on it.
- Requests with passwords, keys, bank accounts or card numbers are refused. **Names and addresses are not
  recognized.** Whoever uses the door is responsible for sending nothing about real people.
- At most 300 requests a minute, for a caller that has run wild.
- Only the number of tokens is kept, never the text. The emergency stop closes the door too.

## Set it up

1. At OpenAI, create a project only for this and switch data sharing on for this project alone. The settings
   page must say that you are eligible for free daily usage. The numbers above belong to the usage tiers that
   get 1 and 10 million tokens; the lowest tier gets a quarter of them, so leave the door closed there.
2. Give the project a small monthly budget at OpenAI as well. If the program ends or sharing is switched off,
   these requests cost the normal price.
3. Store `LUKAS_FREE_POT_KEY` and a random `LUKAS_FREE_POT_TOKEN` as secrets of the server.

The prices and limits of the plans do not count on these tokens ([plans and prices](cloud-plans.md)).
