const { Client, Events, GatewayIntentBits, ActivityType } = require('discord.js');
const config = require('./config');
const db = require('./db');
const backup = require('./backup');
const { publicCommands, ownerCommands } = require('./commands');
const { reply } = require('./util');
const admin = require('./handlers/admin');
const tickets = require('./handlers/tickets');
const vouches = require('./handlers/vouches');
const owner = require('./handlers/owner');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    // Needed to read ticket messages for transcripts. Turn it on in the Developer Portal.
    GatewayIntentBits.MessageContent,
  ],
});

const commandHandlers = {
  setup: admin.setup,
  settings: admin.settings,
  panel: admin.panel,
  help: admin.help,
  close: (i) => tickets.close(i, i.options.getString('reason')),
  claim: tickets.claim,
  add: (i) => tickets.addOrRemove(i, true),
  remove: (i) => tickets.addOrRemove(i, false),
  vouch: vouches.vouch,
  vouches: vouches.vouches,
  'vouch-top': vouches.top,
  'vouch-remove': vouches.remove,
  backup: owner.backupNow,
  restore: owner.restore,
};

const componentHandlers = {
  'ticket:create': tickets.openModal,
  'ticket:modal': tickets.create,
  'ticket:claim': tickets.claim,
  'ticket:close': tickets.askClose,
  'ticket:close-confirm': (i) => tickets.close(i, null),
  'ticket:close-cancel': tickets.cancelClose,
};

client.once(Events.ClientReady, async (c) => {
  console.log(`[bot] Logged in as ${c.user.tag} in ${c.guilds.cache.size} servers`);
  c.user.setActivity('/help', { type: ActivityType.Listening });

  await c.application.commands.set(publicCommands);
  console.log(`[bot] Registered ${publicCommands.length} global commands`);

  // Owner-only commands go to the server that holds the backup channel, so nobody else sees them.
  if (config.backupChannelId) {
    const channel = await c.channels.fetch(config.backupChannelId).catch(() => null);
    if (channel?.guild) {
      await channel.guild.commands.set(ownerCommands);
      console.log(`[bot] Registered owner commands in ${channel.guild.name}`);
    } else {
      console.warn('[bot] Could not find BACKUP_CHANNEL_ID, owner commands not registered.');
    }
  }
  if (!config.ownerId) console.warn('[bot] OWNER_ID not set: /backup and /restore will refuse everyone.');

  backup.scheduleDaily(c);
});

client.on(Events.InteractionCreate, async (interaction) => {
  let handler;
  if (interaction.isChatInputCommand()) handler = commandHandlers[interaction.commandName];
  else if (interaction.isButton() || interaction.isModalSubmit()) handler = componentHandlers[interaction.customId];
  if (!handler) return;

  if (!interaction.inGuild() && interaction.commandName !== 'help') {
    return reply(interaction, 'Use this inside a server.').catch(() => {});
  }

  try {
    await handler(interaction);
  } catch (err) {
    console.error(`[bot] Error in ${interaction.commandName ?? interaction.customId}:`, err);
    await reply(interaction, 'Something went wrong. Please try again in a moment.').catch(() => {});
  }
});

// If a ticket channel is deleted by hand, mark the ticket closed so the user can open a new one.
client.on(Events.ChannelDelete, async (channel) => {
  try {
    const ticket = await db.getTicketByChannel(channel.id);
    if (ticket?.status === 'open') await db.closeTicket(ticket.id, null);
  } catch (err) {
    console.error('[bot] channelDelete:', err.message);
  }
});

// When the bot is removed from a server, delete that server's data (see the privacy policy).
client.on(Events.GuildDelete, async (guild) => {
  if (!guild.available) return; // outage, not a removal
  try {
    await db.deleteGuildData(guild.id);
    console.log(`[bot] Removed from ${guild.id}, data deleted`);
  } catch (err) {
    console.error('[bot] guildDelete:', err.message);
  }
});

async function shutdown(signal) {
  console.log(`[bot] ${signal} received, shutting down`);
  await client.destroy();
  await db.pool.end().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => console.error('[bot] Unhandled rejection:', err));

(async () => {
  await db.init();
  console.log('[db] Ready');
  await client.login(config.token);
})().catch((err) => {
  console.error('[bot] Failed to start:', err);
  process.exit(1);
});
