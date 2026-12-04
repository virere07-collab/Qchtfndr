# Chat Finder

Search your SillyTavern chats and jump straight to a message. It never edits messages.

## Chats tab
- List chats for one character, a group or everything, with date, message count, size and last message
- Sort, filter by text, or show only short, empty or error chats
- Pin and label chats, export them, delete one or many
- The open chat and pinned chats cannot be deleted. Deletion is permanent and always asks first.
- Pins and labels are lost if a chat file is renamed.

## Search features
- Keyword search (all words must appear) in this chat, one character or group, or all chats
- Filter by sender, date range, day, month, year and weekday
- Tap a result to open that chat and scroll to the message
- Jump to any message number, or to the first or last message
- Copy a found message

## Installation
Upload `manifest.json`, `index.js`, `search.js`, `chats.js` and `style.css` to the top level of a GitHub repository,
then use **Extensions → Install extension** with its URL.

## Notes
- Message numbers start at 0, matching the `#` shown in SillyTavern.
- Searching all chats reads every chat file and can be slow. Use **Stop** to cancel.
- Only the currently selected swipe of each message is searched.
- The newest 200 results are shown.
  
