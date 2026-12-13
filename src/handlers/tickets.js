const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits: P,
} = require('discord.js');
const db = require('../db');
const form = require('../form');
const { embed, reply, isStaff, ticketName, ephemeral } = require('../util');
const { buildTranscript } = require('../transcript');
const { requestVouch } = require('./vouches');

const USER_PERMS = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
const STAFF_PERMS = [...USER_PERMS, P.ManageMessages];
const BOT_PERMS = [...USER_PERMS, P.ManageChannels, P.ManageRoles];

function ticketButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:claim').setLabel('Claim').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('ticket:close').setLabel('Close').setStyle(ButtonStyle.Danger),
  );
}

// Button on the panel: check first, then show the form (or open the ticket if the form is off).
async function openModal(interaction) {
  const config = await db.getConfig(interaction.guildId);
  if (!config?.category_id) return reply(interaction, 'Tickets are not set up here yet. Ask an admin to run /setup.');

  const open = await db.getOpenTicketByUser(interaction.guildId, interaction.user.id);
  if (open) {
    const stillThere = open.channel_id && interaction.guild.channels.cache.has(open.channel_id);
    if (stillThere) return reply(interaction, `You already have an open ticket: <#${open.channel_id}>`);
    if (!open.channel_id && Date.now() - new Date(open.created_at).getTime() < 60_000) {
      return reply(interaction, 'Your ticket is being created, give it a moment.');
    }
    // The channel was deleted by hand or creation failed half-way: clear the stale row.
    if (open.channel_id) await db.closeTicket(open.id, null);
    else await db.deleteTicket(open.id);
  }

  // Form turned off (or emptied): open the ticket straight away.
  const f = form.formOf(config);
  if (!f.enabled || !f.fields.length) return create(interaction);
  return interaction.showModal(form.buildModal(config, 'ticket:modal'));
}

// Runs after the form is submitted, or straight from the button when the form is off.
async function create(interaction) {
  await interaction.deferReply({ flags: ephemeral });
  const guild = interaction.guild;
  const config = await db.getConfig(guild.id);
  if (!config?.category_id) return interaction.editReply('Tickets are not set up here yet.');

  const { answers, addUsers } = interaction.isModalSubmit()
    ? form.readAnswers(config, interaction.fields)
    : { answers: [], addUsers: [] };
  const extraUsers = [...new Set(addUsers)].filter((id) => id !== interaction.user.id && id !== guild.members.me.id);

  const ticket = await db.createTicket(guild.id, interaction.user.id, form.answersText(answers), answers.length ? answers : null);
  if (!ticket) {
    const open = await db.getOpenTicketByUser(guild.id, interaction.user.id);
    return interaction.editReply(open?.channel_id ? `You already have an open ticket: <#${open.channel_id}>` : 'You already have an open ticket.');
  }

  let channel;
  try {
    channel = await guild.channels.create({
      name: ticketName(ticket.number),
      type: ChannelType.GuildText,
      parent: config.category_id,
      topic: `Ticket #${ticket.number} by ${interaction.user.tag} (${interaction.user.id})`,
      permissionOverwrites: [
        { id: guild.id, deny: [P.ViewChannel] },
        { id: interaction.user.id, allow: USER_PERMS },
        ...extraUsers.map((id) => ({ id, allow: USER_PERMS })),
        { id: config.support_role_id, allow: STAFF_PERMS },
        { id: guild.members.me.id, allow: BOT_PERMS },
      ],
    });
  } catch (err) {
    await db.deleteTicket(ticket.id);
    console.error('[tickets] Could not create channel:', err.message);
    return interaction.editReply('I could not create the ticket channel. An admin should check my permissions on the ticket category.');
  }

  await db.setTicketChannel(ticket.id, channel.id);

  const welcome = embed('Thanks for reaching out. A member of the support team will reply soon.', `Ticket #${ticket.number}`);
  for (const a of answers.slice(0, 25)) {
    welcome.addFields({ name: a.label.slice(0, 256), value: (a.value ?? '-').slice(0, 1024) });
  }

  const pinged = [interaction.user.id, ...extraUsers];
  await channel.send({
    content: `${pinged.map((id) => `<@${id}>`).join(' ')} <@&${config.support_role_id}>`,
    embeds: [welcome],
    components: [ticketButtons()],
    allowedMentions: { users: pinged, roles: [config.support_role_id] },
  });

  return interaction.editReply(`Your ticket is open: ${channel}`);
}

// Shared lookup for commands and buttons that must run inside a ticket.
async function ticketContext(interaction) {
  const ticket = await db.getTicketByChannel(interaction.channelId);
  if (!ticket || ticket.status !== 'open') {
    await reply(interaction, 'This only works inside an open ticket.');
    return null;
  }
  const config = await db.getConfig(interaction.guildId);
  return { ticket, config, staff: isStaff(interaction.member, config) };
}

async function claim(interaction) {
  const ctx = await ticketContext(interaction);
  if (!ctx) return;
  if (!ctx.staff) return reply(interaction, 'Only the support team can claim tickets.');
  if (ctx.ticket.claimed_by) return reply(interaction, `Already claimed by <@${ctx.ticket.claimed_by}>.`);

  const claimed = await db.claimTicket(ctx.ticket.id, interaction.user.id);
  if (!claimed) return reply(interaction, 'Someone else just claimed it.');
  return interaction.reply({ embeds: [embed(`${interaction.user} is handling this ticket.`)] });
}

async function addOrRemove(interaction, add) {
  const ctx = await ticketContext(interaction);
  if (!ctx) return;
  if (!ctx.staff) return reply(interaction, 'Only the support team can do that.');

  const user = interaction.options.getUser('user', true);
  if (user.bot) return reply(interaction, 'Bots cannot be added or removed this way.');
  if (!add && user.id === ctx.ticket.user_id) return reply(interaction, 'You cannot remove the person who opened the ticket.');

  if (add) {
    await interaction.channel.permissionOverwrites.edit(user.id, {
      ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true,
    });
    return interaction.reply({ embeds: [embed(`${user} was added to the ticket by ${interaction.user}.`)] });
  }
  await interaction.channel.permissionOverwrites.delete(user.id);
  return interaction.reply({ embeds: [embed(`${user} was removed from the ticket by ${interaction.user}.`)] });
}

// Close button: ask to confirm. /close: close straight away.
// When a server requires claiming, staff must claim before closing. The opener can still cancel their own ticket.
function claimBlocksClose(ctx, interaction) {
  return Boolean(ctx.config?.require_claim && !ctx.ticket.claimed_by && interaction.user.id !== ctx.ticket.user_id);
}

async function askClose(interaction) {
  const ctx = await ticketContext(interaction);
  if (!ctx) return;
  if (!ctx.staff && interaction.user.id !== ctx.ticket.user_id) return reply(interaction, 'You cannot close this ticket.');
  if (claimBlocksClose(ctx, interaction)) return reply(interaction, 'Claim this ticket first, then close it.');

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:close-confirm').setLabel('Close ticket').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ticket:close-cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
  );
  return interaction.reply({ content: 'Close this ticket? A transcript will be saved.', components: [row], flags: ephemeral });
}

async function close(interaction, reason) {
  const ctx = await ticketContext(interaction);
  if (!ctx) return;
  const { ticket, config } = ctx;
  if (!ctx.staff && interaction.user.id !== ticket.user_id) return reply(interaction, 'You cannot close this ticket.');
  if (claimBlocksClose(ctx, interaction)) return reply(interaction, 'Claim this ticket first, then close it.');

  const closed = await db.closeTicket(ticket.id, interaction.user.id);
  if (!closed) return reply(interaction, 'This ticket is already being closed.');

  const channel = interaction.channel;
  const notice = { embeds: [embed(`Ticket closed by ${interaction.user}. This channel will be deleted in a few seconds.`)] };
  if (interaction.isButton()) {
    await interaction.update({ content: 'Closing...', components: [] });
    await channel.send(notice);
  } else {
    await interaction.reply(notice);
  }

  let transcript = null;
  try {
    transcript = await buildTranscript(channel, ticket);
  } catch (err) {
    console.error('[tickets] Transcript failed:', err.message);
  }

  // Ask the opener to rate the staff member who handled the ticket (by DM).
  const vouchStatus = await requestVouch(interaction.guild, closed, config).catch(() => 'dm-closed');
  const vouchNote = { sent: 'Sent to the opener by DM', 'dm-closed': 'Could not DM the opener', skipped: 'Not sent' }[vouchStatus];

  const log = config?.log_channel_id ? await interaction.guild.channels.fetch(config.log_channel_id).catch(() => null) : null;
  if (log) {
    const summary = embed(null, `Ticket #${ticket.number} closed`).addFields(
      { name: 'Opened by', value: `<@${ticket.user_id}>`, inline: true },
      { name: 'Closed by', value: `${interaction.user}`, inline: true },
      { name: 'Claimed by', value: closed.claimed_by ? `<@${closed.claimed_by}>` : 'Nobody', inline: true },
      { name: 'Form answers', value: (ticket.reason || '-').slice(0, 1000) },
      { name: 'Reason closed', value: (reason || '-').slice(0, 1000) },
      { name: 'Vouch request', value: vouchNote },
    ).setTimestamp();
    if (transcript) summary.setFooter({ text: `${transcript.count} messages in transcript` });
    await log.send({ embeds: [summary], files: transcript ? [transcript.file] : [] }).catch((err) =>
      console.error('[tickets] Could not post to log channel:', err.message));
  }

  setTimeout(() => channel.delete(`Ticket #${ticket.number} closed`).catch(() => {}), 5000);
}

async function cancelClose(interaction) {
  return interaction.update({ content: 'Cancelled.', components: [] });
}

module.exports = { openModal, create, claim, addOrRemove, askClose, close, cancelClose };
