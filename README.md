# Ticketok

A simple Discord ticket and vouch bot. One bot, many servers: every server keeps its own settings.

## Features

- Ticket panel with a button and a short reason form
- Private ticket channels (ticket creator + support role only)
- Claim, add/remove users, close with confirmation
- HTML transcript posted to the log channel on close
- One open ticket per user
- Vouches with a 1-5 rating, vouch channel, stats and leaderboard
- Daily database backup to a private channel, kept for 30 days, with `/restore`
- Server data is deleted when the bot is removed

## Commands

| Command | Who | What |
|---|---|---|
| `/setup` | Manage Server | Ticket category, support role, log channel, vouch channel |
| `/panel` | Manage Server | Post the Create Ticket panel (title, text and button are optional) |
| `/settings` | Manage Server | Show the current setup |
| `/claim` `/add` `/remove` | Support role | Inside a ticket |
| `/close` | Ticket creator or support | Close and save a transcript |
| `/vouch` | Everyone | Vouch for someone (once per person every 24 hours) |
| `/vouches` `/vouch-top` | Everyone | See vouches |
| `/vouch-remove` | Manage Server | Delete a vouch by ID |
| `/backup` `/restore` | Bot owner only | Only appear in the server that holds the backup channel |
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

## 2. Your backup channel

In your own server, make a private text channel (for example `#ticketok-backups`) that only you and the bot can see. Turn on Developer Mode in Discord (Settings > Advanced), then right-click:
- the channel > Copy Channel ID (this is `BACKUP_CHANNEL_ID`)
- your name > Copy User ID (this is `OWNER_ID`)

## 3. Railway

1. Push this folder to GitHub.
2. Railway > New Project > Deploy from GitHub repo > pick the repo.
3. In the project: Create > Database > PostgreSQL.
4. Open the bot service > Variables and add:

| Variable | Value |
|---|---|
| `DISCORD_TOKEN` | your bot token |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `OWNER_ID` | your user ID |
| `BACKUP_CHANNEL_ID` | your backup channel ID |

5. Deploy. The logs should show `Logged in as Ticketok#...`. Tables are created automatically.

Keep the Postgres service private (no TCP Proxy / public networking). The bot reaches it over Railway's private network.

Every push to `main` redeploys the bot automatically.

## 4. In each server

1. `/setup` and pick the category, support role, log channel, and (optional) vouch channel.
2. `/panel` in the channel where members should open tickets.

`/setup` checks the bot's permissions and tells you exactly what is missing.

## Backups

- A `.json.gz` backup is posted to the backup channel every day at `BACKUP_HOUR_UTC` (default 20:00 UTC = 03:00 WIB).
- Backups older than `BACKUP_RETENTION_DAYS` (default 30) are deleted automatically.
- `/backup` makes one right away.
- `/restore file:<backup> confirm:True` replaces all data with that backup. A safety backup of the current data is posted first.

You can also download any backup file from the channel and keep it somewhere else.

## Run locally (optional)

Needs Node.js 20+ and a Postgres database.

```
npm install
copy .env.example .env   (then fill it in)
npm run dev
```

Do not run the local copy and the Railway copy with the same token at the same time.
