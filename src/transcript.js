const { AttachmentBuilder } = require('discord.js');

const MAX_MESSAGES = 5000;

function escape(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchAll(channel) {
  const all = [];
  let before;
  while (all.length < MAX_MESSAGES) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    if (batch.size === 0) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return all.reverse();
}

function renderMessage(m) {
  const time = new Date(m.createdTimestamp).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const parts = [];
  if (m.content) parts.push(`<div class="text">${escape(m.content)}</div>`);
  for (const e of m.embeds) {
    const lines = [e.title, e.description, ...e.fields.map((f) => `${f.name}: ${f.value}`)].filter(Boolean);
    if (lines.length) parts.push(`<div class="embed">${lines.map(escape).join('<br>')}</div>`);
  }
  for (const a of m.attachments.values()) {
    parts.push(`<div class="file"><a href="${escape(a.url)}">${escape(a.name)}</a></div>`);
  }
  if (!parts.length) parts.push('<div class="text muted">(no text)</div>');
  const bot = m.author.bot ? ' <span class="tag">BOT</span>' : '';
  return `<div class="msg"><div class="head"><b>${escape(m.author.tag)}</b>${bot} <span class="muted">${time}</span></div>${parts.join('')}</div>`;
}

async function buildTranscript(channel, ticket) {
  const messages = await fetchAll(channel);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(channel.name)} transcript</title>
<style>
body{margin:0;background:#1b1f3b;color:#e8e9f3;font:15px/1.5 system-ui,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:24px 16px}
h1{font-size:20px;color:#ffb547;margin:0 0 4px}
.meta{color:#b4b7d3;font-size:13px;margin-bottom:20px}
.msg{padding:10px 12px;border-bottom:1px solid #2c3260}
.text{white-space:pre-wrap;word-wrap:break-word}
.embed{border-left:3px solid #ffb547;padding:4px 10px;margin-top:4px;background:#232850;white-space:pre-wrap}
.file a{color:#4fd1c5}.muted{color:#8d91b8;font-size:12px}
.tag{background:#4fd1c5;color:#1b1f3b;font-size:10px;padding:1px 4px;border-radius:3px}
</style></head><body><div class="wrap">
<h1>${escape(channel.guild.name)} / ${escape(channel.name)}</h1>
<div class="meta">Opened by user ID ${escape(ticket.user_id)} &middot; ${messages.length} messages &middot; exported ${new Date().toISOString()}</div>
${messages.map(renderMessage).join('\n')}
</div></body></html>`;
  return {
    file: new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: `${channel.name}.html` }),
    count: messages.length,
  };
}

module.exports = { buildTranscript };
