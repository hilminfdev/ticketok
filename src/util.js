const { EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const { color } = require('./config');

const ephemeral = MessageFlags.Ephemeral;

function embed(description, title) {
  const e = new EmbedBuilder().setColor(color);
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  return e;
}

// Short private reply that works whether or not the interaction was already deferred.
async function reply(interaction, content) {
  const payload = typeof content === 'string' ? { content } : content;
  if (interaction.deferred || interaction.replied) return interaction.followUp({ ...payload, flags: ephemeral });
  return interaction.reply({ ...payload, flags: ephemeral });
}

function isStaff(member, config) {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return Boolean(config?.support_role_id && member.roles.cache.has(config.support_role_id));
}

function stars(rating) {
  return '★'.repeat(rating) + '☆'.repeat(5 - rating);
}

function ticketName(number) {
  return `ticket-${String(number).padStart(4, '0')}`;
}

// Lists the permissions the bot is missing in a channel, by readable name.
function missingPerms(channel, me, needed) {
  const perms = channel.permissionsFor(me);
  if (!perms) return needed.map(([, name]) => name);
  return needed.filter(([flag]) => !perms.has(flag)).map(([, name]) => name);
}

module.exports = { ephemeral, embed, reply, isStaff, stars, ticketName, missingPerms };
