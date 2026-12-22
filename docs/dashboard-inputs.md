# Dashboard: reliable navigation and input

The Hero input previously passed text to `/chat`, but did not create a call. The chat immediately removed the handover text from the cache, although on mobile devices the call list was still open without an input field.

Now send opens a new call and passes the unchanged text to its message endpoint once, and the transfer is retained until memory confirmation from the message stream; HTTP headers alone are not enough for this. Unconfirmed delivery will not be repeated blindly after reloading, and the attachment entry will open a new call as a draft and not send the text yet. Drafts are saved per conversation and on the homepage; the last selected chat is reopened when you return.

A rejected attempt to send receives text and attachment selection. Removal of an attachment is only carried over in the interface after server confirmation. Obsolete attachment requests can no longer overwrite the new view after a call change. Changes of conversation during Senden/Upload are blocked. errors when creating a chat are displayed.

The navigation menu immediately removes its dialog including Fokus-/Klicksperre when it is closed, and the selection of the area that is already open closes the menu. The mobile browser test checks repeated opening and closing, page switching and subsequent usability. A perfect diagnosis of each reported trailer or all Safari versions is not claimed.

## Questions

The `frage_betreiber` internal tool provides a structured question for exactly the associated private conversation. The card appears inside the conversation and is offered in every dashboard chat. It holds one to three questions, one after the other, with two to four answers each, an optional explanation, a recommendation, several answers where that makes sense, always an own answer and "Lukas decides". The answer goes to the same chat as the next user message. It only contains the selected/entered answers in their original order; the original question text remains assistant context; the original task remains available for tool selection and model routing. Inputs are retained after an error or a reload; the same question does not open again after a confirmed answer; passwords and keys are not requested on this card. Telephone questions remain oral; background work continues to use messages.

Lukas is instructed to use the tool in the event of missing necessary information and reload it specifically when needed. There is no uncertain heuristic that interprets any text with a question mark as an input window.

## Test tests

- Testing the actual React chat site under StrictMode: Hero handover, one-time Anlegen/Senden, creation error, attachment entry, separate drafts, failed sending without automatic double delivery and response to a structured query.
- Question component: tapping, own and combined answers, going back, error retention and call assignment.
- Backend: question scheme, limited selection, rejection of access data, private call retention and telephone fallback.
- Real mobile Chromium browser in CI with built interface and local API fixtures. Testing Hero, Menu, Page Switch, Designs, Query and HTTP errors without paid model calls.
- Existing API, UI, approval, telephony and integration checks remain part of the approval.
