# Ticketok

A simple Discord ticket and vouch bot. One bot, many servers: every server keeps its own settings.

## Features

- Ticket panel with a button and a form you can change per server with `/form`: turn it off, rename it, and add up to 5 questions (short text, long text, pick a member, or a dropdown). A picked member can be added to the ticket automatically.
- Private ticket channels (ticket creator + support role only)
- Claim, add/remove users, close with confirmation
- HTML transcript posted to the log channel on close
- One open ticket per user
- Vouches only from real tickets: when a ticket closes, the person who opened it gets a DM to rate the staff member who handled it (1-5 plus a short review, one vouch per ticket, within 7 days)
- Daily database backup sent to the owner by DM, kept for 30 days, with `/restore`
- Server data is deleted when the bot is removed

## Commands

| Command | Who | What |
|---|---|---|
| `/setup` | Manage Server | Ticket category, support role, log channel, vouch channel |
| `/panel` | Manage Server | Post the Create Ticket panel (title, text and button are optional) |
| `/settings` | Manage Server | Show the current setup. `require_claim:True` makes staff claim before closing |
| `/form view` `toggle` `title` `add` `edit` `remove` `reset` | Manage Server | Change the ticket form, with a Preview button. `edit` changes only the options you fill in |
| `/vouch-settings` | Manage Server | Vouch channel, card title and labels (e.g. Middleman / Buyer), `off:True` to turn vouches off. No options = sample card |
| `/claim` `/add` `/remove` | Support role | Inside a ticket |
| `/close` | Ticket creator or support | Close and save a transcript |
| `/vouches` `/vouch-top` | Everyone | See vouches |
| `/vouch-remove` | Manage Server | Delete a vouch by ID |
| `/backup` `/restore` | Bot owner only | Used in DMs with the bot; refuse everyone except `OWNER_ID` |
| `/help` | Everyone | Command list |

## 1. Discord Developer Portal

**Bot** page:
- Reset Token and copy it (you need it in step 3)
- Public Bot: on
- Requires OAuth2 Code Grant: off
- Message Content Intent: **on** (needed for transcripts). Presence and Server Members: off

**Invite link** (bot + slash commands, with the permissions the bot needs):

```
https://discord.com/oauth2/authorize?client_id=1581310898444968061&permissions=268553232&integration_type=0&scope=bot+applications.commands
```

Permissions: View Channels, Send Messages, Embed Links, Attach Files, Read Message History, Manage Channels, Manage Roles.

## 2. Your user ID

Turn on Developer Mode in Discord (Settings > Advanced), then right-click your name > Copy User ID. This is `OWNER_ID`. Backups are sent to your DMs, so keep "Allow DMs from server members" on in at least one server you share with the bot.

## 3. Railway

1. Push this folder to GitHub.
2. Railway > New Project > Deploy from GitHub repo > pick the repo.
3. In the project: Create > Database > PostgreSQL.
4. Open the bot service > Variables and add:

| Variable | Value |
|---|---|
| `DISCORD_TOKEN` | your bot token |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `OWNER_ID` | your user ID (optional, turns on backups) |

5. Deploy. The logs should show `Logged in as Ticketok#...`. Tables are created automatically.

Keep the Postgres service private (no TCP Proxy / public networking). The bot reaches it over Railway's private network.

Every push to `main` redeploys the bot automatically.

## 4. In each server

1. `/setup` and pick the category, support role, log channel, and (optional) vouch channel.
2. `/panel` in the channel where members should open tickets.
3. Optional: `/form` to change the questions, `/vouch-settings` for the vouch channel and card, `/settings require_claim:True` if staff must claim before closing.

Example for a middleman server:

```
/form title text:Midman request
/form add label:Who are you trading with? type:Member hint:They will be added to the ticket
/form add label:Type type:Dropdown options:Buy, Sell, Trade
/form add label:Item and price type:Short text show_in_vouch:True
/form edit number:3 hint:Example: 1000 Robux for 150k
/vouch-settings channel:#vouches title:Middleman Vouch staff_label:Middleman customer_label:Buyer
/settings require_claim:True
```

The vouch card then shows `Middleman: @whoever-claimed`, `Buyer: @opener`, the rating, the review, and every form answer marked `show_in_vouch`.

`/setup` checks the bot's permissions and tells you exactly what is missing.

Vouches need a vouch channel (`/setup` or `/vouch-settings`). The vouch goes to whoever claimed the ticket. If claiming is not required and nobody claimed it, it goes to the staff member who closed it. If the opener closes their own unclaimed ticket, no vouch is requested.

## Backups

- A `.json.gz` backup of the whole database (every server) is sent to your DMs every day at `BACKUP_HOUR_UTC` (default 20:00 UTC = 03:00 WIB).
- Backups older than `BACKUP_RETENTION_DAYS` (default 30) are deleted from the DM automatically.
- In your DM with the bot, `/backup` sends one right away.
- `/restore file:<backup> confirm:True` (in the DM) replaces all data with that backup. A safety backup of the current data is sent first.

You can also download any backup file from the DM and keep it somewhere else.

## Run locally (optional)

Needs Node.js 20+ and a Postgres database.

```
npm install
copy .env.example .env   (then fill it in)
npm run dev
```

Do not run the local copy and the Railway copy with the same token at the same time.
