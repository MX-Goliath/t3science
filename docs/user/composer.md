# Messages and context

## Attach files

Drag, paste or pick up to 100 files. Mobile also accepts shares from other apps. Uploads start immediately on the thread's machine. Wait for them to finish before sending or reloading.

- Images allow 10 MiB each and 80 MiB total. Other files allow 50 MiB each, up to 2 GiB on web and desktop for local or direct LAN/Tailscale connections. Provider limits still apply. Most agents get a video path. [Antigravity](./providers-antigravity.md#skills-and-attachments) can send video to Gemini.
- On local desktop, **Folder…** gives the agent a path without uploading.
- When answering an agent's **question**, choose **Attach files**, paste an image or tap the mobile attachment button. Only custom answers support files. The 100-file limit covers the entire set of answers. The agent gets saved paths.
- Messages allow 120,000 characters. Pastes of 32 KiB or more become files. `Cmd/Ctrl+Shift+V` pastes inline and **skips [secret detection](./secrets.md)**.

Open a file chip to preview. **Unlock** uses the password on your device. Save a copy before the host file moves or disappears. Right-click media or long-press on mobile for save options. Pause a video for **Copy video frame**.

In Science mode, right-click an attachment on web or desktop and choose **Pin attachment** to include it with every message in that chat. Editing the image keeps it pinned. Choose **Unpin attachment** to send it once more or remove it to stop including it immediately. On Android you can drag images from another app into the composer in split screen.

## Reference work

- Select reply or plan text and choose **Cite**. Select the quote to add a comment. Change live formatting in **Settings → Chat → Rich text composer**.
- Type `@` for a thread, project path or model. A mention leaves the workspace and model unchanged. Agents read referenced threads on demand. Dragging a thread from an unlinked environment attaches a transcript instead.
- On web and desktop, type `#` and a PR number or search term.

## Science controls

Enable **Settings → Science → Science** to turn on all Science composer controls,
the expanded queue, scheduled sends, pinned attachments and work panels available
on that client. This single switch is off by default. Turning it off restores the
standard interface and pauses scheduled messages. The setting is saved per client.

On web and desktop, Science shows live task progress above the composer. In the
standard interface, enable **Agent tasks** from **Thread details** to see the
latest task list, including after the turn ends.

In Science mode, open the model menu and select **∞** beside the reasoning
slider to turn on **Persistent** for a supported model. It can use your limit
faster. Select **∞** again to restore the previous effort, or pick a level
directly on the slider. Persistent applies to the current chat only. If you use
model presets, choose a model manually to access **∞**. In the standard interface, the
reasoning shortcuts cycle through Persistent and remember your selection.

Science shows background commands and subagents above the composer. The
standard interface shows them at the end of the conversation. Both highlight
work that needs your response. Select **Open** to visit a single subagent
or **Details** to see all background work.

On web and desktop, enable **Settings → Science → Legacy → Context window indicator (legacy)** for a context meter and quick access to compaction when supported.

## Send while the agent is working

Choose **Settings → Chat → Follow-up behavior → Queue** for the next turn or **Steer** to change the current one where supported. For the opposite action, press `Cmd/Ctrl+Enter` (add Shift if that's your send shortcut) or long-press Send on mobile.

Find queued messages below the conversation or above the mobile composer. **Edit** preserves your draft. **Remove** cancels. **Send now** steers immediately, except for slash commands that must wait. On web and desktop, `Option/Alt+Up` at the start of the draft edits the newest queued message.

In Science mode the queue sits above the composer. Drag a message by its handle or focus the handle and press the arrow keys to reorder it. If a queued skill needs its own turn, **Stop turn and send** interrupts the current turn. Cancel to leave the skill queued.

After a stop or restart, choose **Resume** in an empty composer to release paused messages. Mobile queues offline and resumes uploads on reconnect.

## Continue a text draft on another device

Connect your phone to each server once and allow it to load your projects. Away from the network, open a recent thread, start a draft in a project, or choose **No project**. Type and leave the composer as usual. When the app reconnects to that server, the draft appears on your other connected devices. Only **Send** starts or queues a task.

On Android, the app syncs text drafts and recent messages in the background over Wi-Fi for enabled, directly paired servers. If your computer is off, the phone tries again later. Android controls when background work runs and can delay it to save battery. Open the app to sync right away or after a force stop. On iOS, reopen the app if it was suspended.

Text drafts sync through the server with other clients that can operate that environment. Drafts with attachments or attached context stay on their original device. If two devices change the same text independently, the extra version appears as a separate draft in the project.

Mobile downloads a text preview for pinned threads and up to 20 recent threads per project. It includes up to 20 recent messages per thread. Long messages can be shortened. Files and tool calls are excluded from this preview. It reflects the last successful refresh.

## Prompt stash

On web and desktop, `Cmd/Ctrl+S` stashes a draft after uploads finish. Press it in an empty composer to restore. Uploaded files require the original environment and expire after 24 hours. Choose **Attach again** if needed. Use Up and Down in an empty composer to recall sent prompts.

## Edit an earlier prompt

Choose **Edit from here** on web or desktop. **Revert and keep changes** rewinds the conversation and preserves files. **Revert files too** restores the checkpoint, **discarding your own later edits**. It requires an unshared worktree. Rewind needs provider support and can't undo external actions.

## Commands and skills

Type `/` for commands or `$` for [skills](./tools.md). Use `:skill-name` to insert editable local instructions. Start provider commands at the beginning of a message.

- `/compact` reduces context where supported. `/clear` starts a new session with earlier messages still visible.
- `/fork` starts another thread through the last completed reply. Use [side chats](./thread-sidebar.md#side-chats) for a quick question.
- If a tool change hasn't applied, run **Restart agent session** from the command palette.

## Goals

With Codex, Claude, and OpenCode 2.2.5+, send `/goal <criteria>` (for example, `/goal all tests in packages/api pass`) so the agent keeps working across turns until the goal is met.

In Science mode, goal status appears above the composer.

- `/goal` shows the current goal; `/goal clear` removes it.
- Codex and OpenCode support `/goal pause` and `/goal resume` (stopping pauses the goal).
- On Claude, stopping ends the current turn but keeps the goal active for your next message.
- Sending a new goal or `/goal resume` while working interrupts the current turn unless queued; `/goal clear` and `/goal pause` interrupt only when the agent is actively working on the goal.

## Custom models and defaults

Choose a default in **Settings → Threads** on web or desktop. A project's available default takes priority over the environment's. Without either, T3 Code tries your last selection. Add unlisted models in the provider’s **Models** section under **Settings → Providers** except for Antigravity.

Use Tab or Right Arrow to accept a suggested prompt (space on mobile) or Escape to dismiss. Suggestions use your plan. Disable **Settings → Threads → Suggest next prompt** to stop requests.

## Science model presets

On web and desktop, in **Settings → Science**, enable Science and **Model presets**, then configure the six positions. Each preset saves a model, its provider, and its reasoning level where supported. Different positions can use different providers.

The model menu opens the preset bar by default. Choosing a model manually switches that chat to its usual model controls. Press Reset in the top-right corner of the menu to return to presets and restore the project’s default model and reasoning level. Other chats keep their own mode. Models must be available in the connected environment, and existing thread restrictions still apply.

## Schedule a message

Enable **Settings → Science → Science** on the client that will
send the message. It is off by default; disabling it pauses saved scheduled messages.

On web and desktop, right-click Send to schedule a message at a chosen time,
after the current agent finishes, or after another thread's agent finishes. Reset-time
scheduling uses the provider's reported allowance reset. Review or cancel the scheduled
message in the composer. Keep this client connected for a scheduled message to send.

On mobile, long-press Send in an existing thread and choose **Schedule send…**.
The message and its attachments stay on that phone. Keep T3 Science running and
connected; if you close it, the message sends after you reopen it. Tap the
scheduled message's time to send it now or cancel. Edit it with the pencil to
return it to the composer and choose a new time.

## Switch providers

When switching providers or resuming a fork without native history, repeat essential constraints and reattach files. The new session gets selected history, prioritizing the original request and recent turns. It can retrieve older messages. Attachments and reasoning traces don't transfer. Set `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` on the server to change the initial allowance (default 16,000 tokens, range 1,024–64,000).

## Response streaming

Choose **Settings → Threads → Advanced → Response streaming** to show text as it arrives,
show finished paragraphs and code blocks, or wait for the full response. The
setting also applies to reasoning text and can be overridden per project.
On mobile, find the same choices under **Settings → Threads**.

## Activity log

Expand a step to inspect commands and output or **Open diff**. Under **Settings → Chat → Tool calls in chat** (**Appearance** on mobile), hide successful calls or select **Zen** to hide intermediate messages too. Approvals, questions and errors remain visible.

On web and desktop, **Settings → Chat → Screen reader announcements** reads progress. **Screen reader window title** exposes thread and project names on shared screens.

## Read replies aloud

In **Settings → Voice → Read aloud**, choose a device voice, download a model on the environment or select a paid provider. Cloud voices send reply text through your environment to that provider. Check local model licenses before commercial use. Choose **Read aloud** beside a reply to start or stop, or select text → **Read from here**. For dictation see [Voice input](./voice-input.md).
