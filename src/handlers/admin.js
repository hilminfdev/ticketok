const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits: P } = require('discord.js');
const db = require('../db');
const form = require('../form');
const { embed, reply, missingPerms } = require('../util');

async function setup(interaction) {
  const category = interaction.options.getChannel('category', true);
  const role = interaction.options.getRole('support_role', true);
  const log = interaction.options.getChannel('log_channel', true);
  const vouch = interaction.options.getChannel('vouch_channel');
  const me = interaction.guild.members.me;

  const problems = [];
  const cat = missingPerms(category, me, [
    [P.ViewChannel, 'View Channel'], [P.ManageChannels, 'Manage Channels'], [P.ManageRoles, 'Manage Permissions'],
  ]);
  if (cat.length) problems.push(`**${category.name}** (category): ${cat.join(', ')}`);
  const logMissing = missingPerms(log, me, [
    [P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'], [P.AttachFiles, 'Attach Files'],
  ]);
  if (logMissing.length) problems.push(`${log} (log): ${logMissing.join(', ')}`);
  if (vouch) {
    const v = missingPerms(vouch, me, [[P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links']]);
    if (v.length) problems.push(`${vouch} (vouch): ${v.join(', ')}`);
  }
  if (role.managed || role.id === interaction.guild.id) {
    problems.push('The support role must be a normal role, not @everyone or a bot role.');
  }
  if (problems.length) {
    return reply(interaction, {
      embeds: [embed(`Fix these first, then run /setup again:\n\n${problems.map((p) => `- ${p}`).join('\n')}`, 'Setup not saved')],
    });
  }

  const config = await db.saveConfig(interaction.guildId, {
    categoryId: category.id,
    supportRoleId: role.id,
    logChannelId: log.id,
    vouchChannelId: vouch?.id ?? null,
  });

  return reply(interaction, {
    embeds: [embed(
      [
        `Category: **${category.name}**`,
        `Support role: ${role}`,
        `Log channel: ${log}`,
        `Vouch channel: ${config.vouch_channel_id ? `<#${config.vouch_channel_id}>` : 'not set'}`,
        '',
        'Next: run **/panel** in the channel where members should open tickets.',
        'Optional: change the questions with **/form**, and the vouch channel and card with **/vouch-settings**.',
      ].join('\n'),
      'Setup saved',
    )],
  });
}

async function settings(interaction) {
  let c = await db.getConfig(interaction.guildId);
  if (!c) return reply(interaction, 'Nothing set up yet. Run **/setup** first.');
  const requireClaim = interaction.options.getBoolean('require_claim');
  if (requireClaim !== null) c = await db.updateConfig(interaction.guildId, { require_claim: requireClaim });
  return reply(interaction, {
    embeds: [embed(
      [
        `Category: ${c.category_id ? `<#${c.category_id}>` : 'not set'}`,
        `Support role: ${c.support_role_id ? `<@&${c.support_role_id}>` : 'not set'}`,
        `Log channel: ${c.log_channel_id ? `<#${c.log_channel_id}>` : 'not set'}`,
        `Vouch channel: ${c.vouch_channel_id ? `<#${c.vouch_channel_id}>` : 'not set'} (see /vouch-settings)`,
        `Claim required before close: ${c.require_claim ? 'yes' : 'no'}`,
        `Ticket form: ${form.formOf(c).enabled ? `on, ${form.formOf(c).fields.length} question(s)` : 'off'} (see /form view)`,
        `Tickets created: ${c.ticket_counter}`,
      ].join('\n'),
      'Ticketok settings',
    )],
  });
}

async function panel(interaction) {
  const config = await db.getConfig(interaction.guildId);
  if (!config) return reply(interaction, 'Run **/setup** first.');

  const channel = interaction.options.getChannel('channel') ?? interaction.channel;
  const missing = missingPerms(channel, interaction.guild.members.me, [
    [P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'],
  ]);
  if (missing.length) return reply(interaction, `I am missing these permissions in ${channel}: ${missing.join(', ')}`);

  const title = interaction.options.getString('title') ?? 'Need help?';
  const description = interaction.options.getString('description')
    ?? 'Click the button below to open a private ticket with our support team.';
  const label = interaction.options.getString('button') ?? 'Create Ticket';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:create').setLabel(label).setStyle(ButtonStyle.Primary),
  );
  await channel.send({ embeds: [embed(description, title)], components: [row] });
  return reply(interaction, `Panel posted in ${channel}.`);
}

async function help(interaction) {
  return reply(interaction, {
    embeds: [embed(
      [
        '**Admins**',
        '`/setup` set the ticket category, support role, log channel and vouch channel',
        '`/panel` post the Create Ticket button',
        '`/settings` see the current setup, and make claiming required before close',
        '`/form` turn the ticket form on or off, add, edit or remove questions (text, member, dropdown)',
        '`/vouch-settings` vouch channel, card title and labels (for example Middleman), with a sample card',
        '`/vouch-remove` delete a vouch by ID',
        '',
        '**Inside a ticket**',
        '`/claim` take the ticket (support)',
        '`/add` `/remove` add or remove a user (support)',
        '`/close` close the ticket and save a transcript',
        '',
        '**Vouches**',
        'When a ticket closes, the person who opened it gets a DM to rate the staff member who handled it (1-5 and a short review). One vouch per ticket.',
        '`/vouches` see anyone\'s vouches',
        '`/vouch-top` most vouched members',
      ].join('\n'),
      'Ticketok help',
    )],
  });
}

module.exports = { setup, settings, panel, help };
