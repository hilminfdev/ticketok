const config = require('../config');
const backup = require('../backup');
const { reply, ephemeral } = require('../util');

const MAX_BYTES = 20 * 1024 * 1024;

function isOwner(interaction) {
  return config.ownerId && interaction.user.id === config.ownerId;
}

async function backupNow(interaction) {
  if (!isOwner(interaction)) return reply(interaction, 'Only the bot owner can do this.');
  await interaction.deferReply({ flags: ephemeral });
  const counts = await backup.runBackup(interaction.client, `manual by ${interaction.user.username}`);
  return interaction.editReply(counts ? `Backup sent. ${counts}` : 'Backup failed: I could not DM you. Check the logs on Railway.');
}

async function restore(interaction) {
  if (!isOwner(interaction)) return reply(interaction, 'Only the bot owner can do this.');
  if (!interaction.options.getBoolean('confirm', true)) return reply(interaction, 'Nothing changed. Set confirm to True to restore.');

  const file = interaction.options.getAttachment('file', true);
  if (file.size > MAX_BYTES) return reply(interaction, 'That file is too big to be a Ticketok backup.');

  await interaction.deferReply({ flags: ephemeral });

  // Take a safety backup of the current data before replacing it.
  await backup.runBackup(interaction.client, 'before restore').catch(() => null);

  const res = await fetch(file.url);
  if (!res.ok) return interaction.editReply(`Could not download the file (HTTP ${res.status}).`);
  let data;
  try {
    data = backup.unpack(Buffer.from(await res.arrayBuffer()));
  } catch (err) {
    return interaction.editReply(`Could not read the file: ${err.message}`);
  }

  const counts = await backup.importData(data);
  const summary = Object.entries(counts).map(([t, n]) => `${t}: ${n}`).join(', ');
  console.log(`[backup] Restored from ${file.name} (${summary})`);
  return interaction.editReply(`Restored from backup made ${data.created_at}. ${summary}`);
}

module.exports = { backupNow, restore };
