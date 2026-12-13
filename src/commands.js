const {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType, InteractionContextType, ApplicationIntegrationType,
} = require('discord.js');

const guildOnly = [InteractionContextType.Guild];

const answerTypes = [
  { name: 'Short text', value: 'short' },
  { name: 'Long text', value: 'paragraph' },
  { name: 'Member (pick someone from the server)', value: 'user' },
  { name: 'Dropdown (pick from your options)', value: 'choice' },
];

// Options shared by /form add and /form edit.
function fieldOptions(s, { editing }) {
  return s
    .addStringOption((o) => o.setName('type').setDescription('How members answer').setRequired(!editing).addChoices(...answerTypes))
    .addBooleanOption((o) => o.setName('required').setDescription('Must be filled in (default: yes)'))
    .addStringOption((o) => o.setName('hint').setDescription(editing ? 'Small text under the question (- to remove)' : 'Small text under the question').setMaxLength(100))
    .addStringOption((o) => o.setName('options').setDescription('Dropdown only: options separated by commas, e.g. Buy, Sell, Trade').setMaxLength(1500))
    .addBooleanOption((o) => o.setName('add_to_ticket').setDescription('Member only: add the picked member to the ticket (default: yes)'))
    .addBooleanOption((o) => o.setName('show_in_vouch').setDescription('Show this answer on the vouch card (default: no)'));
}

// Commands available in every server.
const publicCommands = [
  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Set up tickets for this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(guildOnly)
    .addChannelOption((o) =>
      o.setName('category').setDescription('Category where ticket channels are created')
        .addChannelTypes(ChannelType.GuildCategory).setRequired(true))
    .addRoleOption((o) =>
      o.setName('support_role').setDescription('Role that can see and handle tickets').setRequired(true))
    .addChannelOption((o) =>
      o.setName('log_channel').setDescription('Channel for ticket logs and transcripts')
        .addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addChannelOption((o) =>
      o.setName('vouch_channel').setDescription('Channel where vouches are posted (optional)')
        .addChannelTypes(ChannelType.GuildText)),

  new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Show the current settings, or change ticket options')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(guildOnly)
    .addBooleanOption((o) =>
      o.setName('require_claim').setDescription('Staff must claim a ticket before closing it (the opener can still cancel)')),

  new SlashCommandBuilder()
    .setName('panel')
    .setDescription('Post the "Create Ticket" panel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(guildOnly)
    .addChannelOption((o) =>
      o.setName('channel').setDescription('Where to post the panel (default: this channel)')
        .addChannelTypes(ChannelType.GuildText))
    .addStringOption((o) => o.setName('title').setDescription('Panel title').setMaxLength(100))
    .addStringOption((o) => o.setName('description').setDescription('Panel text').setMaxLength(1000))
    .addStringOption((o) => o.setName('button').setDescription('Button label').setMaxLength(40)),

  new SlashCommandBuilder()
    .setName('form')
    .setDescription('Change the form members fill in when opening a ticket')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(guildOnly)
    .addSubcommand((s) => s.setName('view').setDescription('Show the current form'))
    .addSubcommand((s) => s.setName('toggle').setDescription('Turn the form on or off')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Off = tickets open straight away, no questions').setRequired(true)))
    .addSubcommand((s) => s.setName('title').setDescription('Change the form title')
      .addStringOption((o) => o.setName('text').setDescription('New title').setRequired(true).setMaxLength(45)))
    .addSubcommand((s) => fieldOptions(s.setName('add').setDescription('Add a question to the form (max 5)')
      .addStringOption((o) => o.setName('label').setDescription('The question').setRequired(true).setMaxLength(45)), { editing: false }))
    .addSubcommand((s) => fieldOptions(s.setName('edit').setDescription('Change a question. Only the options you fill in change.')
      .addIntegerOption((o) => o.setName('number').setDescription('Question number from /form view').setRequired(true).setMinValue(1).setMaxValue(5))
      .addStringOption((o) => o.setName('label').setDescription('New question text').setMaxLength(45)), { editing: true }))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove a question')
      .addIntegerOption((o) => o.setName('number').setDescription('Question number from /form view').setRequired(true).setMinValue(1).setMaxValue(5)))
    .addSubcommand((s) => s.setName('reset').setDescription('Go back to the default form')),

  new SlashCommandBuilder()
    .setName('vouch-settings')
    .setDescription('Vouch channel and card wording. Run with no options to see a sample card.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(guildOnly)
    .addChannelOption((o) =>
      o.setName('channel').setDescription('Where vouches are posted').addChannelTypes(ChannelType.GuildText))
    .addStringOption((o) => o.setName('staff_label').setDescription('Label for the person who claimed the ticket, e.g. Middleman (- to reset)').setMaxLength(40))
    .addStringOption((o) => o.setName('customer_label').setDescription('Label for the person who gave the vouch, e.g. Buyer (- to reset)').setMaxLength(40))
    .addStringOption((o) => o.setName('title').setDescription('Card title, e.g. Middleman Vouch (- to reset)').setMaxLength(60))
    .addBooleanOption((o) => o.setName('off').setDescription('Turn vouches off')),

  new SlashCommandBuilder()
    .setName('close')
    .setDescription('Close this ticket')
    .setContexts(guildOnly)
    .addStringOption((o) => o.setName('reason').setDescription('Why the ticket is closed').setMaxLength(300)),

  new SlashCommandBuilder()
    .setName('claim')
    .setDescription('Claim this ticket (support only)')
    .setContexts(guildOnly),

  new SlashCommandBuilder()
    .setName('add')
    .setDescription('Add someone to this ticket (support only)')
    .setContexts(guildOnly)
    .addUserOption((o) => o.setName('user').setDescription('User to add').setRequired(true)),

  new SlashCommandBuilder()
    .setName('remove')
    .setDescription('Remove someone from this ticket (support only)')
    .setContexts(guildOnly)
    .addUserOption((o) => o.setName('user').setDescription('User to remove').setRequired(true)),

  new SlashCommandBuilder()
    .setName('vouches')
    .setDescription("See someone's vouches")
    .setContexts(guildOnly)
    .addUserOption((o) => o.setName('user').setDescription('Leave empty to see yourself')),

  new SlashCommandBuilder()
    .setName('vouch-top')
    .setDescription('Most vouched members in this server')
    .setContexts(guildOnly),

  new SlashCommandBuilder()
    .setName('vouch-remove')
    .setDescription('Delete a vouch by its ID')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(guildOnly)
    .addIntegerOption((o) => o.setName('id').setDescription('Vouch ID (shown under each vouch)').setRequired(true).setMinValue(1)),

  new SlashCommandBuilder()
    .setName('help')
    .setDescription('How to use Ticketok'),
];

// Owner-only commands. They only appear in DMs with the bot, and refuse anyone except OWNER_ID.
const dmOnly = [InteractionContextType.BotDM];
const ownerCommands = [
  new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Bot owner only: send a database backup to your DMs now')
    .setContexts(dmOnly)
    .setIntegrationTypes([ApplicationIntegrationType.GuildInstall]),

  new SlashCommandBuilder()
    .setName('restore')
    .setDescription('Bot owner only: restore the database from a backup file')
    .setContexts(dmOnly)
    .setIntegrationTypes([ApplicationIntegrationType.GuildInstall])
    .addAttachmentOption((o) => o.setName('file').setDescription('A ticketok-backup .json.gz file').setRequired(true))
    .addBooleanOption((o) =>
      o.setName('confirm').setDescription('Set to True. This replaces ALL current data.').setRequired(true)),
];

module.exports = {
  publicCommands: publicCommands.map((c) => c.toJSON()),
  ownerCommands: ownerCommands.map((c) => c.toJSON()),
};
