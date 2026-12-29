# Control how Personal uses your corrections

If an answer is wrong, give it a thumbs down and explain the correction.
Choose **Memory → Your corrections** to decide when L.U.K.A.S. should see
that note again. Cancelling the text dialog leaves the rating unchanged.
A negative vote with an empty note counts as a rating without adding guidance.

You can also just say it in the dashboard chat. "Too long", "from now on answer
in German" or "that's wrong, the invoice went to Weber" is stored without a
rating. A note under your message shows what was stored, with **Only for this
topic** and **Don't note it**. A wish about form applies to all replies. A
corrected fact applies to its topic. Lukas already sees the correction for the
answer that follows. Recognition uses fixed phrases in English and German, not
a model. Questions, quotes, longer or pasted text and recurring tasks teach
nothing, and unusual wording can be missed. Text from pages, mail and tools is
never read for this. WhatsApp and phone do not store corrections this way.

| Setting | What happens in subsequent Personal chat requests |
| --- | --- |
| General guidance | A recent note can be selected even on another topic. This is the default. |
| Only for matching topics | The current request must match words or references in the note. For example, include the project name in a project-specific rule. Synonyms, translations and ambiguous names can miss or misidentify a topic. |
| Paused | The note stays in the review list but is excluded from correction recall. You can resume it. |

The latest vote on that specific reply takes precedence. A new positive
vote retires the previous negative correction. A correction typed in the chat
stays when you rate a reply. Deleting the source chat
also excludes it from future correction recall. Pausing one note does not
remove similar notes on other replies, change the chat transcript or erase
the historical job review. A request already in progress may still have the
old context. If another tab changes a setting first, reload before saving again.

Personal considers the newest 96 eligible notes from the past 60 days.
The normal prompt includes up to six distinct notes. Up to two places favor
topic matches. The limit governs recall, not database retention. Votes are
separate from tool attempts in the statistics. This changes prompt context.
It does not train a model or confer authority to use a tool.

## Privacy and verification

Treat the notes as private chat content. Selected notes can reach the model
you configured. Avoid secrets. Known credential patterns are filtered before
writing new corrections and linked reviews, but arbitrary secrets can look
like ordinary text. Historical records are not rewritten. Owner authentication
protects the review routes. Isolated evaluations skip personal corrections.

The [database and HTTP tests](../../artifacts/api-server/bench/regression/personal-feedback.mjs)
use synthetic data and a disposable local PostgreSQL database. They cover
conflicting saves, matching, rating changes, isolation, credential filtering
and time limits. The [panel tests](../../artifacts/lukas-ui/src/components/reply-corrections.test.tsx)
cover the controls and failure states. These checks verify the selection and
storage rules. Whether a chosen model follows the guidance is a separate question.
