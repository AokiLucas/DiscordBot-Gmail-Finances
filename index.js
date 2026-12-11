require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} = require("discord.js");

const axios = require("axios");
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

const TAGS = [
  "Personal",
  "Sabrina",
  "Couple",
  "Bills",
  "Groceries",
  "Vending Machine",
  "Withdraw",
  "Others",
];

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const SCRIPT_URL = process.env.SCRIPT_URL;
const API_TOKEN = process.env.API_TOKEN || '';
const withToken = (url) => API_TOKEN ? `${url}&token=${encodeURIComponent(API_TOKEN)}` : url;

client.on("messageCreate", async (msg) => {
  if (msg.author.bot) return;
  if (msg.content !== "!sync") return;

  try {
    const res = await axios.get(withToken(`${SCRIPT_URL}?action=list`));

    console.log("RAW DATA:", res.data);

    let transactions = res.data;

    if (typeof transactions === "string") {
      transactions = JSON.parse(transactions);
    }

    if (!Array.isArray(transactions)) {
      return msg.reply("❌ Apps Script did not return a valid list");
    }

    if (!transactions.length) {
      return msg.reply("✅ No pending transactions");
    }

    for (const tx of transactions) {
      const rows = buildTransactionButtons(tx.id);

      await msg.channel.send({
        content:
          `🆕 Transaction\n` +
          `🆔 ${tx.id}\n` +
          `🏪 ${tx.name}\n` +
          `💴 ¥${tx.amount}\n` +
          `🕒 ${formatDateTime(tx.date)}\n` +
          `🏷️ ${tx.tag || "❌ Unknown"}\n` +
          `📌 Status: Pending`,
        components: rows,
      });

      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  } catch (err) {
    console.error(err);
    msg.reply("❌ Failed to fetch transactions");
  }
});

function buildTransactionButtons(id) {
  const mainRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`approve_${id}`)
      .setLabel("Approve")
      .setStyle(ButtonStyle.Success),

    new ButtonBuilder()
      .setCustomId(`reject_${id}`)
      .setLabel("Reject")
      .setStyle(ButtonStyle.Danger),
  );

  const tagButtons = TAGS.map((tag) =>
    new ButtonBuilder()
      .setCustomId(`tag_${tag}_${id}`)
      .setLabel(tag)
      .setStyle(ButtonStyle.Primary),
  );

  const tagRows = [];

  for (let i = 0; i < tagButtons.length; i += 5) {
    tagRows.push(
      new ActionRowBuilder().addComponents(tagButtons.slice(i, i + 5)),
    );
  }

  return [mainRow, ...tagRows];
}

client.on("interactionCreate", async (interaction) => {
  try {
    if (
      interaction.isButton() &&
      interaction.customId.startsWith("rejectunknown|")
    ) {
      await interaction.deferReply({
        flags: MessageFlags.Ephemeral,
      });

      const [, id] = interaction.customId.split("|");

      const url =
        `${SCRIPT_URL}?action=reject_unknown` + `&id=${encodeURIComponent(id)}`;

      const res = await axios.get(withToken(url));

      setTimeout(async () => {
        try {
          await interaction.message.delete();
        } catch {}
      }, 1000);

      await interaction.editReply({
        content: res.data,
      });

      return;
    }
    // 1. Unknown merchant "Teach Merchant" button
    if (interaction.isButton() && interaction.customId.startsWith("teach|")) {
      const [, id] = interaction.customId.split("|");

      const merchantLine = interaction.message.content
        .split("\n")
        .find((line) => line.startsWith("🏪"));

      const merchantName = merchantLine
        ? merchantLine.replace("🏪", "").replace(/\*\*/g, "").trim()
        : "";

      const modal = new ModalBuilder()
        .setCustomId(`merchantname|${id}`)
        .setTitle("Clean Merchant Name");

      const nameInput = new TextInputBuilder()
        .setCustomId("cleanName")
        .setLabel("Clean merchant name")
        .setStyle(TextInputStyle.Short)
        .setValue(cleanMerchantName(merchantName))
        .setRequired(true);

      modal.addComponents(new ActionRowBuilder().addComponents(nameInput));

      await interaction.showModal(modal);
      return;
    }

    // 2. Clean name modal submit
    if (
      interaction.isModalSubmit() &&
      interaction.customId.startsWith("merchantname|")
    ) {
      const [, id, encodedMerchantName] = interaction.customId.split("|");
      const cleanName = interaction.fields.getTextInputValue("cleanName");

      const tagMenu = new StringSelectMenuBuilder()
        .setCustomId(`merchanttag|${id}|${encodeURIComponent(cleanName)}`)
        .setPlaceholder("Select a tag")
        .addOptions(
          TAGS.map((tag) =>
            new StringSelectMenuOptionBuilder().setLabel(tag).setValue(tag),
          ),
        );

      await interaction.reply({
        content:
          `✅ Clean name saved:\n` +
          `> **${cleanName}**\n\n` +
          `Now choose the tag below:`,
        components: [new ActionRowBuilder().addComponents(tagMenu)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // 3. Tag dropdown selection
    // 3. Tag dropdown selection
    if (
      interaction.isStringSelectMenu() &&
      interaction.customId.startsWith("merchanttag|")
    ) {
      await interaction.deferUpdate();

      const [, id, encodedCleanName] = interaction.customId.split("|");
      const cleanName = decodeURIComponent(encodedCleanName);
      const tag = interaction.values[0];

      const url =
        `${SCRIPT_URL}?action=newmerchant` +
        `&id=${encodeURIComponent(id)}` +
        `&name=${encodeURIComponent(cleanName)}` +
        `&tag=${encodeURIComponent(tag)}`;

      await axios.get(withToken(url));

      // Update the ephemeral dropdown message
      await interaction.editReply({
        content:
          `✅ Merchant registered\n` +
          `🏪 **${cleanName}**\n` +
          `🏷️ **${tag}**`,
        components: [],
      });

      // Delete original public unknown merchant message
      try {
        const channel = await client.channels.fetch(UNKNOWN_CHANNEL_ID);
        const messages = await channel.messages.fetch({ limit: 20 });

        const originalMessage = messages.find((m) =>
          m.content.includes(`🆔 \`${id}\``),
        );

        if (originalMessage) {
          await originalMessage.delete();
        }
      } catch (err) {
        console.error(
          "Could not delete original unknown merchant message:",
          err,
        );
      }

      return;
    }

    // 4. Normal transaction buttons
    if (!interaction.isButton()) return;

    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const parts = interaction.customId.split("_");
    const action = parts[0];

    let id;
    let value;

    if (action === "tag") {
      value = parts.slice(1, -1).join(" ");
      id = parts[parts.length - 1];
    } else {
      id = parts[1];
    }

    let url = `${SCRIPT_URL}?action=${action}&id=${encodeURIComponent(id)}`;

    if (action === "tag") {
      url += `&value=${encodeURIComponent(value)}`;
    }

    const res = await axios.get(withToken(url));

    setTimeout(async () => {
      try {
        await interaction.message.delete();
      } catch {}
    }, 1000);

    await interaction.editReply({
      content: res.data,
    });
  } catch (err) {
    console.error(err);

    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: "❌ error processing interaction",
        });
      } else {
        await interaction.reply({
          content: "❌ error processing interaction",
          flags: MessageFlags.Ephemeral,
        });
      }
    } catch (replyErr) {
      console.error("Could not send error reply:", replyErr);
    }
  }
});

function formatDateTime(dateValue) {
  const date = new Date(dateValue);

  return date.toLocaleString("en-GB", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function syncPendingTransactions(channel) {
  try {
    await clearOldBotMessages(channel);
    const res = await axios.get(withToken(`${SCRIPT_URL}?action=list`));

    let transactions = res.data;

    if (typeof transactions === "string") {
      transactions = JSON.parse(transactions);
    }

    if (!Array.isArray(transactions) || transactions.length === 0) {
      return;
    }

    for (const tx of transactions) {
      const rows = buildTransactionButtons(tx.id);

      await channel.send({
        content:
          `🆕 Transaction\n` +
          `🆔 ${tx.id}\n` +
          `🏪 ${tx.name}\n` +
          `💴 ¥${tx.amount}\n` +
          `🕒 ${formatDateTime(tx.date)}\n` +
          `🏷️ ${tx.tag || "❌ Unknown"}`,
        components: rows,
      });

      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  } catch (err) {
    console.error("Auto sync failed:", err);
  }
}

const debitCardChannel = process.env.DEBIT_CARD_CHANNEL_ID;

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);

  const channel = await client.channels.fetch(debitCardChannel);

  // run once when bot starts
  await syncPendingTransactions(channel);

  // then run every 10 minutes
  setInterval(() => {
    syncPendingTransactions(channel);
  }, SYNC_INTERVAL_MS);
});

function buildUnknownMerchantButtons(id) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`teach|${id}`)
      .setLabel("Teach Merchant")
      .setStyle(ButtonStyle.Primary),

    new ButtonBuilder()
      .setCustomId(`rejectunknown|${id}`)
      .setLabel("Reject")
      .setStyle(ButtonStyle.Danger),
  );
}

async function syncUnknownMerchants(channel) {
  try {
    await clearOldBotMessages(channel);
    const res = await axios.get(withToken(`${SCRIPT_URL}?action=unknown_list`));
    let data = res.data;

    if (typeof data === "string") {
      data = JSON.parse(data);
    }

    if (!Array.isArray(data) || data.length === 0) return;

    for (const u of data) {
      await channel.send({
        content:
          `🚨 **Unknown Merchant**\n\n` +
          `🆔 \`${u.id}\`\n` +
          `🏪 **${u.name}**\n\n`,
        components: [buildUnknownMerchantButtons(u.id)],
      });

      await new Promise((r) => setTimeout(r, 800));
    }
  } catch (err) {
    console.error("Unknown sync failed:", err);
  }
}

const UNKNOWN_CHANNEL_ID = process.env.UNKNOWN_CHANNEL_ID;

function cleanMerchantName(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

client.once("clientReady", async () => {
  const unknownChannel = await client.channels.fetch(UNKNOWN_CHANNEL_ID);

  await syncUnknownMerchants(unknownChannel);

  setInterval(() => {
    syncUnknownMerchants(unknownChannel);
  }, SYNC_INTERVAL_MS);
});

async function clearOldBotMessages(channel, limit = 50) {
  try {
    const messages = await channel.messages.fetch({ limit });

    const botMessages = messages.filter((m) => m.author.id === client.user.id);

    for (const msg of botMessages.values()) {
      await msg.delete().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  } catch (err) {
    console.error("Could not clear old bot messages:", err);
  }
}

client.login(process.env.BOT_TOKEN);
